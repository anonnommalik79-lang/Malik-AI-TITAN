import { MALIK_MODES } from "./config"
import { getSafeEnvSnapshot } from "./env"
import { providerStatus } from "./providers"

export function getSafeAIStatus() {
  const env = getSafeEnvSnapshot()
  const configured = providerStatus().filter((item) => item.configured)
  const providers = configured.map((item) => ({ id: item.provider, status: item.message, models: item.models }))

  return {
    ok: true,
    ...env,
    // Static adapter configuration only. Never spend a model call for a status page.
    modelsConfigured: configured.some((item) => item.supports.includes("chat") || item.supports.includes("general")),
    modes: MALIK_MODES,
    providers,
    stage: "release-candidate",
    product: "MALIK AI Sovereign Hub",
  }
}
