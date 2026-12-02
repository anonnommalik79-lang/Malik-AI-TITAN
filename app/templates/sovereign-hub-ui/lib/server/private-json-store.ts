import "server-only"

import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import { sharedPrivateS3Client } from "./shared-private-s3-client"
import { durablePostgresConfigured, readPostgresPrivateJson, writePostgresPrivateJson, deletePostgresPrivateJson } from "./durable-postgres"

const MAX_PRIVATE_JSON_BYTES = 8 * 1024 * 1024

function first(...values: Array<string | undefined>) {
  return values.map((value) => String(value || "").trim()).find(Boolean) || ""
}

function config() {
  const bucket = first(
    process.env.PRIVATE_STATE_BUCKET,
    process.env.MEDIA_STORAGE_BUCKET,
    process.env.R2_BUCKET,
    process.env.CLOUDFLARE_R2_BUCKET,
    process.env.S3_BUCKET,
    process.env.STORAGE_BUCKET,
  )
  const accessKeyId = first(
    process.env.PRIVATE_STATE_ACCESS_KEY_ID,
    process.env.MEDIA_STORAGE_ACCESS_KEY_ID,
    process.env.AWS_ACCESS_KEY_ID,
  )
  const secretAccessKey = first(
    process.env.PRIVATE_STATE_SECRET_ACCESS_KEY,
    process.env.MEDIA_STORAGE_SECRET_ACCESS_KEY,
    process.env.AWS_SECRET_ACCESS_KEY,
  )

  if (!bucket || !accessKeyId || !secretAccessKey) return null

  return {
    bucket,
    accessKeyId,
    secretAccessKey,
    sessionToken: first(
      process.env.PRIVATE_STATE_SESSION_TOKEN,
      process.env.MEDIA_STORAGE_SESSION_TOKEN,
      process.env.AWS_SESSION_TOKEN,
    ) || undefined,
    region: first(
      process.env.PRIVATE_STATE_REGION,
      process.env.MEDIA_STORAGE_REGION,
      process.env.AWS_REGION,
    ) || "auto",
    endpoint: first(process.env.PRIVATE_STATE_ENDPOINT, process.env.MEDIA_STORAGE_ENDPOINT) || undefined,
  }
}

function normalizeKey(value: string) {
  const key = String(value || "").trim().replace(/^\/+/, "")
  if (!key || key.includes("..") || key.includes("\\") || !/^[a-zA-Z0-9/_=.:-]+$/.test(key)) {
    throw new Error("INVALID_PRIVATE_STATE_KEY")
  }
  return key
}

function storage() {
  const cfg = config()
  if (!cfg) return null
  return {
    cfg,
    client: sharedPrivateS3Client(cfg),
  }
}

/** Release rejected object responses without reading the object into memory. */
async function discardBody(body: unknown) {
  if (!body || typeof body !== "object") return
  const stream = body as { destroy?: () => void; cancel?: () => Promise<void> }
  try {
    if (typeof stream.destroy === "function") stream.destroy()
    else if (typeof stream.cancel === "function") await stream.cancel()
  } catch { /* Preserve the authoritative object validation error. */ }
}

function missingObject(error: { name?: string; Code?: string; code?: string; $metadata?: { httpStatusCode?: number } }) {
  const code = String(error?.Code || error?.code || error?.name || "")
  if (code === "NoSuchKey" || code === "NotFound") return true
  // A recognized service error, such as NoSuchBucket, is not a new account.
  return Number(error?.$metadata?.httpStatusCode) === 404 && ["", "Error", "404"].includes(code)
}

async function bodyToBuffer(body: any) {
  if (!body) return Buffer.alloc(0)
  // Prefer the streaming interface so an absent or incorrect ContentLength
  // cannot force an unbounded allocation. Byte-array-only adapters are checked
  // immediately after conversion.
  if (typeof body[Symbol.asyncIterator] !== "function" && typeof body.transformToByteArray === "function") {
    const bytes = await body.transformToByteArray()
    if (bytes.byteLength > MAX_PRIVATE_JSON_BYTES) throw new Error("PRIVATE_STATE_TOO_LARGE")
    return Buffer.from(bytes)
  }
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of body) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.length
    if (total > MAX_PRIVATE_JSON_BYTES) throw new Error("PRIVATE_STATE_TOO_LARGE")
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

/** Object-store SDK calls can resolve at headers; keep the same deadline
 * active during streaming, including byte-array adapters. */
function readBodyWithSignal(body: unknown, signal: AbortSignal) {
  return new Promise<Buffer>((resolve, reject) => {
    const abort = () => {
      void discardBody(body)
      reject(signal.reason)
    }
    if (signal.aborted) { abort(); return }
    signal.addEventListener("abort", abort, { once: true })
    void bodyToBuffer(body).then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", abort)
    })
  })
}

export function privateJsonStoreConfigured() {
  return durablePostgresConfigured() || Boolean(config())
}

export async function readPrivateJson<T>(keyValue: string, options?: { throwOnReadError?: boolean }): Promise<T | null> {
  if (durablePostgresConfigured()) {
    try { return (await readPrivateJsonVersioned<T>(keyValue)).value }
    catch (error) {
      if (options?.throwOnReadError) throw error
      console.warn("[MALIK_PRIVATE_STATE] database read failed")
      return null
    }
  }
  const target = storage()
  if (!target) return null
  const key = normalizeKey(keyValue)

  try {
    const signal = AbortSignal.timeout(5000)
    const result = await target.client.send(new GetObjectCommand({
      Bucket: target.cfg.bucket,
      Key: key,
    }), { abortSignal: signal })

    if (typeof result.ContentLength === "number" && result.ContentLength > MAX_PRIVATE_JSON_BYTES) {
      await discardBody(result.Body)
      throw new Error("PRIVATE_STATE_TOO_LARGE")
    }

    const buffer = await readBodyWithSignal(result.Body, signal)
    if (!buffer.length) throw new Error("INVALID_PRIVATE_STATE")
    return JSON.parse(buffer.toString("utf8")) as T
  } catch (error: any) {
    if (missingObject(error)) return null
    // Account history must distinguish cloud downtime from a missing object.
    // Otherwise an empty GET may cause another device to overwrite its history.
    if (options?.throwOnReadError) throw error
    console.warn("[MALIK_PRIVATE_STATE] read failed", key, error instanceof Error ? error.message : String(error))
    return null
  }
}

export async function writePrivateJson(keyValue: string, value: unknown) {
  if (durablePostgresConfigured()) {
    const key = normalizeKey(keyValue)
    try { return (await writePostgresPrivateJson(key, value)).stored }
    catch { console.warn("[MALIK_PRIVATE_STATE] database write unconfirmed"); return false }
  }
  const target = storage()
  if (!target) return false
  const key = normalizeKey(keyValue)
  const body = Buffer.from(JSON.stringify(value), "utf8")
  if (!body.length || body.length > MAX_PRIVATE_JSON_BYTES) throw new Error("PRIVATE_STATE_TOO_LARGE")

  try {
    await target.client.send(new PutObjectCommand({
      Bucket: target.cfg.bucket,
      Key: key,
      Body: body,
      ContentType: "application/json; charset=utf-8",
      CacheControl: "private, no-store",
      Metadata: { kind: "malik-private-state" },
    }), { abortSignal: AbortSignal.timeout(5000) })
    return true
  } catch (error) {
    console.warn("[MALIK_PRIVATE_STATE] write failed", key, error instanceof Error ? error.message : String(error))
    return false
  }
}

export async function deletePrivateJson(keyValue: string) {
  if (durablePostgresConfigured()) {
    const key = normalizeKey(keyValue)
    try { return await deletePostgresPrivateJson(key) }
    catch { console.warn("[MALIK_PRIVATE_STATE] database deletion unconfirmed"); return false }
  }
  const target = storage()
  if (!target) return false
  const key = normalizeKey(keyValue)

  try {
    await target.client.send(new DeleteObjectCommand({
      Bucket: target.cfg.bucket,
      Key: key,
    }), { abortSignal: AbortSignal.timeout(5000) })
    return true
  } catch (error) {
    console.warn("[MALIK_PRIVATE_STATE] delete failed", key, error instanceof Error ? error.message : String(error))
    return false
  }
}


/** Retrieve content and object revision in the same R2 operation. */
export async function readPrivateJsonVersioned<T>(keyValue: string): Promise<{value: T|null; etag: string|null}> {
  const postgres = durablePostgresConfigured()
  if (postgres) {
    const current = await readPostgresPrivateJson<T>(normalizeKey(keyValue))
    if (current.etag || !config()) return current
    // Preserve an existing S3 history when first connecting PostgreSQL. The next
    // conditional insert migrates it without treating S3's ETag as a SQL revision.
  }
  const target = storage()
  if (!target) throw new Error("PRIVATE_STATE_NOT_CONFIGURED")
  const key = normalizeKey(keyValue)
  try {
    const signal = AbortSignal.timeout(5000)
    const result = await target.client.send(new GetObjectCommand({
      Bucket: target.cfg.bucket, Key: key,
    }), { abortSignal: signal })
    if (typeof result.ContentLength === "number" && result.ContentLength > MAX_PRIVATE_JSON_BYTES) {
      await discardBody(result.Body)
      throw new Error("PRIVATE_STATE_TOO_LARGE")
    }
    const etag = typeof result.ETag === "string" && result.ETag ? result.ETag : null
    if (!etag) {
      await discardBody(result.Body)
      throw new Error("PRIVATE_STATE_NO_ETAG")
    }
    const buffer = await readBodyWithSignal(result.Body, signal)
    if (!buffer.length || buffer.length > MAX_PRIVATE_JSON_BYTES) throw new Error("INVALID_PRIVATE_STATE")
    return { value: JSON.parse(buffer.toString("utf8")) as T, etag: postgres ? null : etag }
  } catch (error: any) {
    if (missingObject(error)) {
      return { value: null, etag: null }
    }
    throw error
  }
}

/** R2 and modern S3 evaluate If-Match/If-None-Match atomically.
 * The condition is attached at build-time, before SigV4 signing.
 */
export async function writePrivateJsonConditional(
  keyValue: string, value: unknown, previousEtag: string|null
): Promise<{stored:boolean; conflict:boolean}> {
  if (durablePostgresConfigured()) {
    const key = normalizeKey(keyValue)
    try { return await writePostgresPrivateJson(key, value, previousEtag) }
    catch (error) {
      // The account synchronization API translates this into 413. Retrying
      // an oversized snapshot as if the database were offline cannot work.
      if (error instanceof Error && error.message === "PRIVATE_STATE_TOO_LARGE") throw error
      console.warn("[MALIK_PRIVATE_STATE] database conditional write unconfirmed")
      return { stored: false, conflict: false }
    }
  }
  const target=storage()
  if (!target) return {stored:false,conflict:false}
  const key=normalizeKey(keyValue)
  const body=Buffer.from(JSON.stringify(value),"utf8")
  if (!body.length || body.length>MAX_PRIVATE_JSON_BYTES) throw new Error("PRIVATE_STATE_TOO_LARGE")
  const command=new PutObjectCommand({
    Bucket:target.cfg.bucket,Key:key,Body:body,
    ContentType:"application/json; charset=utf-8",
    CacheControl:"private, no-store",
    Metadata:{kind:"malik-private-state"},
  })
  command.middlewareStack.add(
    (next) => (args) => {
      const request=args.request as { headers?:Record<string,string> }
      if (!request || !request.headers) throw new Error("PRIVATE_STATE_UNSAFE_CONDITIONAL_WRITE")
      request.headers[previousEtag ? "if-match" : "if-none-match"] = previousEtag || "*"
      return next(args)
    },
    { step:"build",name:"malikPrivateStateConditionalPut" },
  )
  try {
    await target.client.send(command, { abortSignal: AbortSignal.timeout(5000) })
    return {stored:true,conflict:false}
  } catch(error:any) {
    const code=String(error?.name || error?.Code || error?.code || "")
    const status=Number(error?.$metadata?.httpStatusCode)
    if (status===412 || status===409 || code==="PreconditionFailed" || code==="ConditionalRequestConflict") {
      return {stored:false,conflict:true}
    }
    console.warn("[MALIK_PRIVATE_STATE] conditional write failed",key,error instanceof Error?error.message:String(error))
    return {stored:false,conflict:false}
  }
}
