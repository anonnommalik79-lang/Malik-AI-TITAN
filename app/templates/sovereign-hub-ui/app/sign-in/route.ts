import { getSignInUrl } from "@workos-inc/authkit-nextjs"
import { redirect } from "next/navigation"
import { isWorkOSConfigured } from "@/lib/auth/server"
import { getPublicUrl, getWorkOSRedirectUri } from "@/lib/public-origin"
import { shortsPath } from "@/lib/youtube/contracts"
import { selectSignInProvider } from "@/lib/auth/entry-target"
import { canonicalSignInRedirect } from "@/lib/auth/canonical-sign-in"

export const dynamic = "force-dynamic"

// Only user-facing pages with their own access checks can be resumed here.
// Never turn a returnTo parameter into a general redirect or API action.
const resumePages = new Set(["/taxi", "/taxi/native", "/business/dashboard", "/founder/history"])

export const GET = async (request: Request) => {
  if (!isWorkOSConfigured()) redirect(getPublicUrl("/auth?error=workos_not_configured"))

  const requestUrl = new URL(request.url)

  // PKCE verifier cookies are host-bound. If somebody opens an old Render URL,
  // www alias or another host, move them to the canonical Malik AI domain
  // BEFORE creating the WorkOS sign-in state so the callback receives the
  // exact same verifier cookie.
  const canonical = canonicalSignInRedirect(request)
  if (canonical) redirect(canonical)

  const requested = requestUrl.searchParams.get("returnTo") || ""
  const returnTo = resumePages.has(requested) ? requested : requested.startsWith("/shorts") ? shortsPath(requested) : "/dashboard"

  const authorizationUrl = await getSignInUrl({
    returnTo,
    redirectUri: getWorkOSRedirectUri(),
  })
  redirect(selectSignInProvider(authorizationUrl, requestUrl.searchParams.get("provider")))
}
