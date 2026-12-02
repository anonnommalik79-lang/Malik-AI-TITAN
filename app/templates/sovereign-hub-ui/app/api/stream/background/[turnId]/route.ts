import { normalizeBackgroundTurnId, readBackgroundChatTurn, failBackgroundChatTurn } from "@/lib/server/background-chat-turns"
import { resolveRequestEntitlement } from "@/lib/server/request-entitlement"
import { z } from "zod"
import { takeRequestFrequency } from "@/lib/server/request-frequency"
import { stopRunningTurn } from "@/lib/server/turn-cancellation"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type RouteContext = { params: Promise<{ turnId: string }> }

export async function GET(request: Request, context: RouteContext) {
  const { turnId: rawTurnId } = await context.params
  const parsed = z.string().uuid().safeParse(rawTurnId)
  const turnId = parsed.success ? normalizeBackgroundTurnId(parsed.data) : ""
  if (!turnId) {
    return Response.json({ ok: false, error: "INVALID_BACKGROUND_TURN_ID" }, {
      status: 400,
      headers: { "cache-control": "no-store" },
    })
  }

  const entitlement = await resolveRequestEntitlement(request)
  if (!entitlement.authenticated) return Response.json({ ok: false, error: "SIGN_IN_REQUIRED" }, { status: 401, headers: { "cache-control": "private, no-store" } })
  if (!takeRequestFrequency("background-read", entitlement.userId, 120)) return Response.json({ ok: false, error: "Слишком много запросов. Попробуйте через минуту." }, { status: 429, headers: { "cache-control": "private, no-store", "retry-after": "60" } })
  let turn
  try { turn = await readBackgroundChatTurn(turnId) }
  catch { return Response.json({ ok: false, error: "BACKGROUND_STORAGE_UNAVAILABLE" }, { status: 503, headers: { "cache-control": "private, no-store", "retry-after": "5" } }) }
  // Fail closed: historical records without an owner must never be exposed
  // to whoever knows or obtains their UUID, even before their TTL expires.
  if (!turn || !turn.ownerId || !entitlement.authenticated || turn.ownerId !== entitlement.userId) {
    return Response.json({ ok: false, error: "BACKGROUND_TURN_NOT_FOUND" }, {
      status: 404,
      headers: { "cache-control": "private, no-store" },
    })
  }

  if (new URL(request.url).searchParams.get("download") === "code") {
    const { codeArtifact } = turn
    const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" }
    if (!codeArtifact || turn.status !== "complete") return Response.json({ ok: false, error: "CODE_ARTIFACT_NOT_FOUND" }, { status: 404, headers })
    const { matchesCodeArtifact } = await import("@/lib/server/code-engine/artifacts")
    if (!matchesCodeArtifact(codeArtifact)) return Response.json({ ok: false, error: "CODE_ARTIFACT_HASH_MISMATCH" }, { status: 409, headers })
    const { buildZip } = await import("@/lib/work/documents/zip")
    const body = Buffer.from(buildZip(codeArtifact.files.map(file => ({ name: file.path, data: file.source }))))
    return new Response(body, { headers: { ...headers, "content-type": "application/zip", "content-disposition": 'attachment; filename="malik-ai-code.zip"' } })
  }

  return Response.json({
    ok: true,
    turn: {
      ...turn.responseMetadata,
      codeArtifactUrl: turn.codeArtifact ? `/api/stream/background/${turnId}?download=code` : undefined,
      status: turn.status,
      // Failed jobs may carry partial text, but never a false success status.
      content: turn.status === "complete" || turn.status === "failed" ? turn.content || "" : undefined,
      error: turn.status === "failed" ? turn.error || "Background chat failed" : undefined,
      provider: turn.provider,
      model: turn.model,
      execution: turn.execution,
      completedAt: turn.completedAt,
      expiresAt: turn.expiresAt,
      durability: turn.durability,
    },
  }, {
    headers: { "cache-control": "private, no-store" },
  })
}

/**
 * The owner's «Стоп»: aborts the generation still running for this turn and
 * keeps what was written. Another account's turn is reported as not found.
 */
export async function DELETE(request: Request, context: RouteContext) {
  const { turnId: rawTurnId } = await context.params
  const parsed = z.string().uuid().safeParse(rawTurnId)
  const turnId = parsed.success ? normalizeBackgroundTurnId(parsed.data) : ""
  if (!turnId) {
    return Response.json({ ok: false, error: "INVALID_BACKGROUND_TURN_ID" }, { status: 400, headers: { "cache-control": "no-store" } })
  }
  const entitlement = await resolveRequestEntitlement(request)
  if (!entitlement.authenticated) return Response.json({ ok: false, error: "SIGN_IN_REQUIRED" }, { status: 401, headers: { "cache-control": "private, no-store" } })
  if (!takeRequestFrequency("background-stop", entitlement.userId, 60)) {
    return Response.json({ ok: false, error: "Слишком много запросов. Попробуйте через минуту." }, { status: 429, headers: { "cache-control": "private, no-store", "retry-after": "60" } })
  }
  let current
  try { current = await readBackgroundChatTurn(turnId) }
  catch { return Response.json({ ok: false, error: "BACKGROUND_STORAGE_UNAVAILABLE" }, { status: 503, headers: { "cache-control": "private, no-store" } }) }
  if (!current?.ownerId || current.ownerId !== entitlement.userId) return Response.json({ ok: false, error: "BACKGROUND_TURN_NOT_FOUND" }, { status: 404, headers: { "cache-control": "private, no-store" } })
  const result = stopRunningTurn(turnId, entitlement.userId)
  if (result === "forbidden") {
    return Response.json({ ok: false, error: "BACKGROUND_TURN_NOT_FOUND" }, { status: 404, headers: { "cache-control": "private, no-store" } })
  }
  // The local persistence reader owns finalization and already has the latest
  // visible prefix. Marking failure here would race it and lose that text.
  // A different instance has no local controller; persist the stop request so
  // the running instance can observe it on its next heartbeat.
  if (result !== "stopped") {
    try { await failBackgroundChatTurn(turnId, "Остановлено пользователем.") }
    catch { return Response.json({ ok: false, error: "BACKGROUND_STORAGE_UNAVAILABLE", stopped: false }, { status: 503, headers: { "cache-control": "private, no-store" } }) }
  }
  return Response.json({ ok: true, stopped: current.status === "pending" }, { headers: { "cache-control": "private, no-store" } })
}
