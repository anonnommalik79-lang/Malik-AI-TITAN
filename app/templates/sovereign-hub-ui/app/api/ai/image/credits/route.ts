import { getImageCreditStatus } from "@/lib/media/limits"
import { resolveMediaUser } from "@/lib/media/request"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const user = await resolveMediaUser(request)
  let status: Awaited<ReturnType<typeof getImageCreditStatus>>
  try {
    status = await getImageCreditStatus({ userId: user.userId, plan: user.plan })
  } catch {
    // The usage database is unreachable: say so instead of crashing with 500.
    // Clients keep their last known credits; generation keeps its own checks.
    return Response.json({ ok: false, error: "USAGE_STORAGE_UNAVAILABLE", message: "Счётчик кредитов временно недоступен." }, {
      status: 503,
      headers: { "Cache-Control": "no-store, max-age=0", "Retry-After": "30" },
    })
  }

  return Response.json({
    ok: true,
    remaining: status.remaining,
    daily: status.daily,
    used: status.used,
    costs: status.costs,
    max4kPerDay: status.max4kPerDay,
    used4k: status.used4k,
    remaining4k: status.remaining4k,
    resetAt: status.resetAt,
    plan: status.plan,
  }, {
    headers: {
      "Cache-Control": "no-store, max-age=0",
    },
  })
}
