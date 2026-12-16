import { resolveRequestEntitlement } from "@/lib/server/request-entitlement"
import { durablePostgresConfigured, writePostgresPrivateJson } from "@/lib/server/durable-postgres"
import { canUseMalikModel } from "@/lib/ai/malik-models"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const json = (show: boolean, status = 200) => Response.json({ show }, {
  status, headers: { "Cache-Control": "private, no-store" },
})

export async function POST(request: Request) {
  if (request.headers.get("x-malik-launch") !== "1") return json(false, 403)
  if (process.env.MALIK_TURBO_LAUNCH_ENABLED !== "1") return json(false)
  try {
    const entitlement = await resolveRequestEntitlement(request)
    if (!entitlement.authenticated) return json(false, 401)
    if (!canUseMalikModel("malik-turbo", entitlement.plan)) return json(false)
    if (!durablePostgresConfigured()) return json(false, 503)
    // Atomic insert: only one device can claim the same launch.
    const result = await writePostgresPrivateJson(
      "launch:malikllm-turbo-v1:" + entitlement.userId,
      { claimedAt: new Date().toISOString() },
      null,
    )
    return json(result.stored)
  } catch {
    return json(false, 503)
  }
}
