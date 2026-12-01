import { callMalikMcpTool, listMalikMcpServers, listMalikMcpTools } from "@/lib/server/mcp-runtime"
import { resolveRequestEntitlement } from "@/lib/server/request-entitlement"
import { readJsonBodyLimited, RequestSafetyError } from "@/lib/server/request-safety"
import { takeSharedRequestFrequency } from "@/lib/server/request-frequency"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 120

type Body = {
  serverId?: string
  action?: "tools/list" | "tools/call"
  toolName?: string
  arguments?: Record<string, unknown>
  confirm?: boolean
}

export async function GET(request: Request) {
  const entitlement = await resolveRequestEntitlement(request)
  if (!entitlement.authenticated) {
    return Response.json({ ok: false, error: "AUTH_REQUIRED" }, { status: 401, headers: { "cache-control": "private, no-store" } })
  }
  // These servers use deployment-wide credentials, not per-user OAuth grants.
  if (entitlement.plan !== "owner") return Response.json({ ok: false, error: "MCP_OWNER_REQUIRED" }, { status: 403, headers: { "cache-control": "private, no-store" } })
  return Response.json({
    ok: true,
    protocol: "MCP streamable HTTP",
    servers: listMalikMcpServers(),
  }, { headers: { "cache-control": "no-store" } })
}

export async function POST(request: Request) {
  const entitlement = await resolveRequestEntitlement(request)
  if (!entitlement.authenticated) {
    return Response.json({ ok: false, error: "AUTH_REQUIRED" }, { status: 401, headers: { "cache-control": "private, no-store" } })
  }
  // These servers use deployment-wide credentials, not per-user OAuth grants.
  if (entitlement.plan !== "owner") return Response.json({ ok: false, error: "MCP_OWNER_REQUIRED" }, { status: 403, headers: { "cache-control": "private, no-store" } })

  if (!await takeSharedRequestFrequency("mcp", entitlement.userId, 20)) return Response.json({ ok: false, error: "MCP_RATE_LIMIT" }, { status: 429, headers: { "cache-control": "private, no-store", "retry-after": "60" } })
  let body: Body
  try { body = await readJsonBodyLimited<Body>(request, 64 * 1024) }
  catch (error) { return Response.json({ ok: false, error: error instanceof RequestSafetyError ? error.code : "INVALID_JSON" }, { status: error instanceof RequestSafetyError ? error.status : 400 }) }
  if (!body || typeof body !== "object" || Array.isArray(body) || (body.arguments !== undefined && (!body.arguments || typeof body.arguments !== "object" || Array.isArray(body.arguments)))) {
    return Response.json({ ok: false, error: "INVALID_MCP_ARGUMENTS" }, { status: 400 })
  }
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(110_000)])
  const serverId = String(body.serverId || "").trim()
  const action = body.action || "tools/list"
  if (!serverId) return Response.json({ ok: false, error: "MCP_SERVER_REQUIRED" }, { status: 400 })

  try {
    if (action === "tools/list") {
      return Response.json({ ok: true, ...(await listMalikMcpTools(serverId, signal)) }, {
        headers: { "cache-control": "no-store" },
      })
    }

    if (action === "tools/call") {
      if (body.confirm !== true) {
        return Response.json({
          ok: false,
          error: "CONFIRMATION_REQUIRED",
          message: "MCP tool execution requires explicit confirmation.",
        }, { status: 409 })
      }
      const toolName = String(body.toolName || "").trim()
      if (!toolName) return Response.json({ ok: false, error: "MCP_TOOL_REQUIRED" }, { status: 400 })
      return Response.json({
        ok: true,
        ...(await callMalikMcpTool(serverId, toolName, body.arguments || {}, signal)),
      }, { headers: { "cache-control": "no-store" } })
    }

    return Response.json({ ok: false, error: "INVALID_MCP_ACTION" }, { status: 400 })
  } catch {
    return Response.json({
      ok: false,
      error: signal.aborted ? "MCP_CANCELLED_OR_TIMEOUT" : "MCP_RUNTIME_ERROR",
      message: "The MCP operation could not be confirmed.",
    }, { status: 502, headers: { "cache-control": "no-store" } })
  }
}
