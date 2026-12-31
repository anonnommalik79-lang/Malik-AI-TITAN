import { isWorkOSConfigured } from "@/lib/auth/server"
import { directOAuthProviders } from "@/lib/auth/entry-target"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET() {
  const configured = isWorkOSConfigured()

  return Response.json({
    ok: true,
    provider: "workos",
    configured,
    callback: "/callback",
    providerCheck: "local-configuration-only",
    oauthProviders: directOAuthProviders.map(({ id, name }) => ({
      id, name, enabled: configured, configured,
    })),
  }, { headers: { "Cache-Control": "no-store" } })
}
