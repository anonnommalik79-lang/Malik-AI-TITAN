import "server-only"

import type { CodeArtifactBundle } from "./code-engine/artifacts"

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import { sharedPrivateS3Client } from "./shared-private-s3-client"
import { normalizeExecutionTrace, type ExecutionTrace } from "@/lib/ai/chat-execution"
import { MAX_CHAT_RESULT_CHARS } from "@/lib/ai/chat-stream-contract"
import { privateJsonStoreConfigured, readPrivateJsonVersioned, writePrivateJsonConditional } from "./private-json-store"

export type BackgroundChatTurn = {
  turnId: string
  /** Optional only for records written before owner isolation was introduced. */
  ownerId?: string
  status: "pending" | "complete" | "failed"
  content?: string
  error?: string
  provider?: string
  model?: string
  createdAt: string
  completedAt?: string
  expiresAt: string
  execution?: ExecutionTrace
  responseMetadata?: Record<string, unknown>
  codeArtifact?: CodeArtifactBundle
  updatedAt?: string
  leaseExpiresAt?: string
  durability?: "private-durable" | "runtime-memory"
}

type StoredEnvelope = {
  v: 1
  iv: string
  tag: string
  data: string
}

type GlobalWithBackgroundTurns = typeof globalThis & {
  __malikBackgroundChatTurnsV1?: Map<string, BackgroundChatTurn>
  __malikBackgroundChatTurnsSweepAt?: number
  __malikLiveWebsiteClaims?: Map<string, number>
}

const TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_RESULT_CHARS = MAX_CHAT_RESULT_CHARS
// Free Render must not retain seven days of multi-megabyte completed answers
// in process RAM. Durable R2/S3 is required for history beyond this cache.
const MAX_FINISHED_CACHE_BYTES = 32 * 1024 * 1024
const MAX_FINISHED_CACHE_TURNS = 128
const MAX_ACTIVE_TURNS = 16
const LEASE_MS = 90_000

export class BackgroundStorageError extends Error {
  constructor(readonly beforeClaim = false) { super("BACKGROUND_STORAGE_UNAVAILABLE"); this.name = "BackgroundStorageError" }
}

function privateSecret() {
  return first(process.env.BACKGROUND_CHAT_SECRET, process.env.WORKOS_COOKIE_PASSWORD, process.env.FOUNDER_HISTORY_SECRET)
}

function durableStore() {
  // Reuse the same encrypted private state backend as history and projects.
  // Do not silently fall back to RAM when a configured database is down.
  if (!privateJsonStoreConfigured()) return false
  if (privateSecret().length < 32) throw new BackgroundStorageError()
  return true
}

function finishedCacheBytes(turn: BackgroundChatTurn) {
  // V8 strings may consume up to two bytes per code unit; include a small
  // metadata allowance without serializing each large answer repeatedly.
  const sourceChars = turn.codeArtifact?.files.reduce((total, file) => total + file.source.length, 0) ?? 0
  return ((turn.content?.length || 0) + (turn.error?.length || 0) + sourceChars) * 2 + 8192
}

function pruneFinishedTurnCache(store: Map<string, BackgroundChatTurn>, protectedId = "") {
  let count = 0
  let bytes = 0
  for (const turn of store.values()) {
    if (turn.status === "pending") continue
    count += 1
    bytes += finishedCacheBytes(turn)
  }
  if (count <= MAX_FINISHED_CACHE_TURNS && bytes <= MAX_FINISHED_CACHE_BYTES) return
  // Insertion order tracks recency. Keep the newest completed answer plus
  // in-progress turns; old terminal responses are recoverable from cloud when configured.
  for (const [id, turn] of store) {
    if (count <= MAX_FINISHED_CACHE_TURNS && bytes <= MAX_FINISHED_CACHE_BYTES) break
    if (id === protectedId || turn.status === "pending") continue
    store.delete(id)
    count -= 1
    bytes -= finishedCacheBytes(turn)
  }
}

function first(...values: Array<string | undefined>) {
  return values.map((value) => String(value || "").trim()).find(Boolean) || ""
}

export function normalizeBackgroundTurnId(value: unknown) {
  const id = String(value || "").trim()
  return /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id) ? id : ""
}

function memoryStore() {
  const globalStore = globalThis as GlobalWithBackgroundTurns
  if (!globalStore.__malikBackgroundChatTurnsV1) globalStore.__malikBackgroundChatTurnsV1 = new Map()
  const store = globalStore.__malikBackgroundChatTurnsV1
  const now = Date.now()
  // Lazy and bounded-frequency expiration: completed turns may contain up to
  // 1.5 MB of text, so keeping seven-day-old records forever can exhaust
  // free Render memory. Never prune active or unexpired work.
  if (now >= (globalStore.__malikBackgroundChatTurnsSweepAt || 0)) {
    for (const [id, turn] of store) {
      const expires = Date.parse(turn.expiresAt)
      if (!Number.isFinite(expires) || expires <= now) store.delete(id)
    }
    pruneFinishedTurnCache(store)
    globalStore.__malikBackgroundChatTurnsSweepAt = now + 60_000
  }
  return store
}

function storageConfig() {
  const bucket = first(
    process.env.BACKGROUND_CHAT_BUCKET,
    process.env.MEDIA_STORAGE_BUCKET,
    process.env.R2_BUCKET,
    process.env.CLOUDFLARE_R2_BUCKET,
    process.env.S3_BUCKET,
    process.env.STORAGE_BUCKET,
  )
  const accessKeyId = first(process.env.BACKGROUND_CHAT_ACCESS_KEY_ID, process.env.MEDIA_STORAGE_ACCESS_KEY_ID, process.env.AWS_ACCESS_KEY_ID)
  const secretAccessKey = first(process.env.BACKGROUND_CHAT_SECRET_ACCESS_KEY, process.env.MEDIA_STORAGE_SECRET_ACCESS_KEY, process.env.AWS_SECRET_ACCESS_KEY)
  const encryptionSecret = first(process.env.BACKGROUND_CHAT_SECRET, process.env.WORKOS_COOKIE_PASSWORD, process.env.FOUNDER_HISTORY_SECRET)
  if (!bucket || !accessKeyId || !secretAccessKey || !encryptionSecret) return null
  return {
    bucket,
    accessKeyId,
    secretAccessKey,
    encryptionSecret,
    sessionToken: first(process.env.BACKGROUND_CHAT_SESSION_TOKEN, process.env.MEDIA_STORAGE_SESSION_TOKEN, process.env.AWS_SESSION_TOKEN) || undefined,
    region: first(process.env.BACKGROUND_CHAT_REGION, process.env.MEDIA_STORAGE_REGION, process.env.AWS_REGION) || "auto",
    endpoint: first(process.env.BACKGROUND_CHAT_ENDPOINT, process.env.MEDIA_STORAGE_ENDPOINT) || undefined,
  }
}

function storageClient() {
  const cfg = storageConfig()
  if (!cfg) return null
  return {
    cfg,
    s3: sharedPrivateS3Client(cfg),
  }
}

function objectKey(turnId: string) {
  const digest = createHash("sha256").update(turnId).digest("hex")
  return `background-chat/v1/${digest.slice(0, 2)}/${digest}.json`
}

function encryptionKey(secret: string) {
  return createHash("sha256").update(secret).digest()
}

function encryptTurn(turn: BackgroundChatTurn, secret: string): StoredEnvelope {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(secret), iv)
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(turn), "utf8"), cipher.final()])
  return {
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: encrypted.toString("base64"),
  }
}

function decryptTurn(raw: string, secret: string): BackgroundChatTurn | null {
  try {
    const envelope = JSON.parse(raw) as StoredEnvelope
    if (envelope?.v !== 1 || !envelope.iv || !envelope.tag || !envelope.data) return null
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(secret), Buffer.from(envelope.iv, "base64"))
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"))
    const clear = Buffer.concat([
      decipher.update(Buffer.from(envelope.data, "base64")),
      decipher.final(),
    ]).toString("utf8")
    return JSON.parse(clear) as BackgroundChatTurn
  } catch {
    return null
  }
}

async function bodyToString(body: any) {
  if (!body) return ""
  if (typeof body.transformToString === "function") return body.transformToString("utf-8")
  const chunks: Buffer[] = []
  for await (const chunk of body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  return Buffer.concat(chunks).toString("utf8")
}

async function writeCloud(turn: BackgroundChatTurn) {
  const storage = storageClient()
  if (!storage) return false
  try {
    const envelope = encryptTurn(turn, storage.cfg.encryptionSecret)
    await storage.s3.send(new PutObjectCommand({
      Bucket: storage.cfg.bucket,
      Key: objectKey(turn.turnId),
      Body: Buffer.from(JSON.stringify(envelope)),
      ContentType: "application/json; charset=utf-8",
      CacheControl: "no-store",
      Metadata: { kind: "background-chat", version: "1" },
    }), { abortSignal: AbortSignal.timeout(2500) })
    return true
  } catch {
    return false
  }
}

async function readCloud(turnId: string) {
  const storage = storageClient()
  if (!storage) return null
  try {
    const result = await storage.s3.send(new GetObjectCommand({
      Bucket: storage.cfg.bucket,
      Key: objectKey(turnId),
    }), { abortSignal: AbortSignal.timeout(2500) })
    return decryptTurn(await bodyToString(result.Body), storage.cfg.encryptionSecret)
  } catch (error: any) {
    if (["NoSuchKey", "NotFound"].includes(String(error?.name)) || error?.$metadata?.httpStatusCode === 404) return null
    throw new BackgroundStorageError()
  }
}

/** Reconcile a proposed write against the latest durable or local state.
 * A stale observer is not entitled to expire a renewed lease. Checkpoints
 * are monotone prefixes; only a confirmed final response may replace text.
 */
function reconcileTurn(existing: BackgroundChatTurn | null | undefined, incoming: BackgroundChatTurn, expireBefore?: number): BackgroundChatTurn {
  if (!existing) return incoming
  if (existing.ownerId !== incoming.ownerId) throw new BackgroundStorageError()
  if (existing.status !== "pending") return existing
  if (expireBefore !== undefined && Date.parse(existing.leaseExpiresAt || "") >= expireBefore) return existing
  if (incoming.status === "complete") return incoming
  const oldText = existing.content || ""
  const nextText = incoming.content || ""
  if (incoming.status === "pending" && oldText && nextText && !oldText.startsWith(nextText) && !nextText.startsWith(oldText)) {
    throw new BackgroundStorageError()
  }
  // A heartbeat/failure can have read an older prefix before a checkpoint won.
  const content = nextText.startsWith(oldText) ? incoming.content : existing.content
  if (incoming.status === "failed") return { ...incoming, content }
  const latestLease = Date.parse(existing.leaseExpiresAt || "") > Date.parse(incoming.leaseExpiresAt || "") ? existing.leaseExpiresAt : incoming.leaseExpiresAt
  const stale = Date.parse(existing.updatedAt || "") > Date.parse(incoming.updatedAt || "")
  return { ...incoming, content, leaseExpiresAt: latestLease, updatedAt: stale ? existing.updatedAt : incoming.updatedAt, execution: stale ? existing.execution ?? incoming.execution : incoming.execution ?? existing.execution }
}

async function save(turn: BackgroundChatTurn, expireBefore?: number) {
  if (durableStore()) {
    // CAS prevents a late failure/checkpoint from replacing a completed result,
    // and makes cancellation visible to another process without duplicate work.
    let stored = false
    for (let attempt = 0; attempt < 3; attempt++) {
      let row
      try { row = await readPrivateJsonVersioned<StoredEnvelope>(objectKey(turn.turnId)) }
      catch { throw new BackgroundStorageError() }
      const existing = row.value ? decryptTurn(JSON.stringify(row.value), privateSecret()) : null
      if (row.value && !existing) throw new BackgroundStorageError()
      const candidate = reconcileTurn(existing, turn, expireBefore)
      if (candidate === existing) return cacheTurn(existing)
      const result = await writePrivateJsonConditional(objectKey(turn.turnId), encryptTurn(candidate, privateSecret()), row.etag)
      if (result.stored) { turn = candidate; stored = true; break }
      if (!result.conflict) throw new BackgroundStorageError()
    }
    if (!stored) throw new BackgroundStorageError()
  } else {
    const current = memoryStore().get(turn.turnId)
    turn = reconcileTurn(current, turn, expireBefore)
    if (turn === current && current.status !== "pending") return current
    if (storageConfig() && !await writeCloud(turn)) throw new BackgroundStorageError()
    // Legacy cloud writes are not CAS-backed; do not regress a newer local terminal state.
    const latest = memoryStore().get(turn.turnId)
    turn = reconcileTurn(latest, turn, expireBefore)
  }
  return cacheTurn(turn)
}

function cacheTurn(turn: BackgroundChatTurn) {
  const memory = memoryStore()
  // Refresh recency on final writes; never evict the response being saved.
  memory.delete(turn.turnId)
  memory.set(turn.turnId, turn)
  pruneFinishedTurnCache(memory, turn.turnId)
  return turn
}

/** Bounded, process-local replay guard for unsaved live previews only. */
function liveWebsiteClaims() {
  const runtime = globalThis as GlobalWithBackgroundTurns
  const claims = runtime.__malikLiveWebsiteClaims ??= new Map()
  const now = Date.now()
  for (const [id, until] of claims) if (until <= now) claims.delete(id)
  return claims
}
export function claimLocalWebsiteTurn(turnId: string) {
  const id = normalizeBackgroundTurnId(turnId)
  const claims = liveWebsiteClaims()
  if (!id || claims.has(id) || memoryStore().has(id) || claims.size >= 1024) return false
  claims.set(id, Date.now() + 30 * 60_000)
  return true
}

export async function startBackgroundChatTurn(turnId: string, ownerId: string) {
  const normalized = normalizeBackgroundTurnId(turnId)
  if (!normalized || !ownerId?.trim() || ownerId.length > 320) return null
  // A caller-chosen ID must never overwrite another account's saved answer.
  if (liveWebsiteClaims().has(normalized)) return null
  try { if (await readBackgroundChatTurn(normalized)) return null }
  catch (error) {
    if (error instanceof BackgroundStorageError) throw new BackgroundStorageError(true)
    throw error
  }
  const now = Date.now()
  const turn: BackgroundChatTurn = {
    turnId: normalized,
    ownerId,
    status: "pending",
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + TTL_MS).toISOString(),
    updatedAt: new Date(now).toISOString(),
    leaseExpiresAt: new Date(now + LEASE_MS).toISOString(),
    durability: durableStore() || storageConfig() ? "private-durable" : "runtime-memory",
  }
  // Claim synchronously before the first cloud write, including concurrent POSTs.
  if (memoryStore().has(normalized)) return null
  if ([...memoryStore().values()].filter(turn => turn.status === "pending").length >= MAX_ACTIVE_TURNS) throw new Error("BACKGROUND_CAPACITY_EXCEEDED")
  if (durableStore()) {
    const claim = await writePrivateJsonConditional(objectKey(normalized), encryptTurn(turn, privateSecret()), null)
    if (claim.conflict) return null
    if (!claim.stored) throw new BackgroundStorageError()
    return cacheTurn(turn)
  }
  memoryStore().set(normalized, turn)
  try { return await save(turn) }
  catch (error) { if (memoryStore().get(normalized) === turn) memoryStore().delete(normalized); throw error }
}

export async function completeBackgroundChatTurn(turnId: string, input: {
  content: string
  provider?: string
  model?: string
  execution?: ExecutionTrace
  responseMetadata?: Record<string, unknown>
  codeArtifact?: CodeArtifactBundle
}) {
  const normalized = normalizeBackgroundTurnId(turnId)
  if (!normalized) return null
  const current = await readBackgroundChatTurn(normalized)
  if (!current) return null
  if (current.status !== "pending") return current
  if (input.content.length > MAX_RESULT_CHARS) throw new Error("BACKGROUND_RESULT_TOO_LARGE")
  const now = Date.now()
  return save({
    ...current,
    turnId: normalized,
    ownerId: current.ownerId,
    status: "complete",
    content: String(input.content || "").slice(0, MAX_RESULT_CHARS),
    provider: String(input.provider || "").slice(0, 160) || undefined,
    model: String(input.model || "").slice(0, 200) || undefined,
    execution: normalizeExecutionTrace(input.execution, true),
    responseMetadata: input.responseMetadata,
    codeArtifact: input.codeArtifact,
    createdAt: current?.createdAt || new Date(now).toISOString(),
    completedAt: new Date(now).toISOString(),
    expiresAt: current?.expiresAt || new Date(now + TTL_MS).toISOString(),
  })
}

export async function failBackgroundChatTurn(turnId: string, error: unknown, execution?: ExecutionTrace, partialContent?: string) {
  const normalized = normalizeBackgroundTurnId(turnId)
  if (!normalized) return null
  const current = await readBackgroundChatTurn(normalized)
  if (!current) return null
  if (current.status !== "pending") return current
  const now = Date.now()
  return save({
    ...current,
    turnId: normalized,
    ownerId: current.ownerId,
    status: "failed",
    // Preserve a truncated stream for the user without ever marking it complete.
    content: String(partialContent || current.content || "").slice(0, MAX_RESULT_CHARS) || undefined,
    error: (error instanceof Error ? error.message : String(error || "Background chat failed")).slice(0, 4000),
    execution: normalizeExecutionTrace(execution, true),
    createdAt: current?.createdAt || new Date(now).toISOString(),
    completedAt: new Date(now).toISOString(),
    expiresAt: current?.expiresAt || new Date(now + TTL_MS).toISOString(),
  })
}

export async function readBackgroundChatTurn(turnId: string) {
  const normalized = normalizeBackgroundTurnId(turnId)
  if (!normalized) return null
  const memory = memoryStore().get(normalized)
  let turn = memory
  // Pending state must see a remote cancellation; terminal cache is immutable.
  if ((!memory || memory.status === "pending") && durableStore()) {
    let row
    try { row = await readPrivateJsonVersioned<StoredEnvelope>(objectKey(normalized)) }
    catch { throw new BackgroundStorageError() }
    const saved = row.value ? decryptTurn(JSON.stringify(row.value), privateSecret()) : null
    if (row.value && !saved) throw new BackgroundStorageError()
    turn = saved || memory || await readCloud(normalized) || undefined
  } else if (!memory) turn = await readCloud(normalized) || undefined
  if (!turn) return null
  if (!Number.isFinite(Date.parse(turn.expiresAt)) || Date.parse(turn.expiresAt) <= Date.now()) {
    memoryStore().delete(normalized)
    return null
  }
  if (!memory) {
    const cache = memoryStore()
    cache.set(normalized, turn)
    // Cloud rehydration can bring back hundreds of large answers between
    // expiration sweeps. Enforce the byte/count cap on reads as well as writes.
    pruneFinishedTurnCache(cache, normalized)
  }
  const observedAt = Date.now()
  if (turn.status === "pending" && turn.leaseExpiresAt && Date.parse(turn.leaseExpiresAt) < observedAt) {
    return save({ ...turn, status: "failed", completedAt: new Date(observedAt).toISOString(), error: "Исполнение прервано. Сохранён частичный результат; повторный запуск автоматически не выполнялся." }, observedAt)
  }
  return turn
}

/** Throttled by the stream consumer, not by every token. Progress is not success. */
export async function checkpointBackgroundChatTurn(turnId: string, input: { content?: string; execution?: ExecutionTrace }) {
  const current = await readBackgroundChatTurn(turnId)
  if (!current || current.status !== "pending") return current
  return save({ ...current, content: input.content === undefined ? current.content : input.content.slice(0, MAX_RESULT_CHARS), execution: input.execution ? normalizeExecutionTrace(input.execution) : current.execution, updatedAt: new Date().toISOString(), leaseExpiresAt: new Date(Date.now() + LEASE_MS).toISOString() })
}
