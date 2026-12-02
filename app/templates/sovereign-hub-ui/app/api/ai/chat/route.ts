import { runChatCodeEngine } from "@/lib/server/code-engine/chat"
import { asJson, extractPrompt, malikGodAnswer } from "@/lib/malik-god-router"
import { DEFAULT_MALIK_MODEL_ID, hasMalikProAccess, MALIK_FLASH_BROWSER_ENABLED, selectsMalikFlash } from "@/lib/ai/malik-models"
import { flashGoogleIntent, isFlashCodingRequest } from "@/lib/ai/malik-flash-intent"
import { withFounderRequestAudit } from "@/lib/server/founder-request-audit"
import { parsePluginCommandFromBody } from "@/lib/server/plugin-runtime"
import { runPluginModelAnswer } from "@/lib/server/plugin-model-answer"
import {
  MalikModelRouteError,
  malikModelErrorPayload,
  resolveStrictMalikSelection,
} from "@/lib/server/malik-model-router"
import { resolveRequestEntitlement } from "@/lib/server/request-entitlement"
import { addressChatResponse, withVerifiedComicChatContext } from "@/lib/server/account-addressing"
import { malikIdentityAnswer, withVerifiedOwnerChatContext } from "@/lib/server/malik-owner-context"
import { getDailyTextTokenQuota } from "@/lib/server/daily-text-token-quota"
import { reserveWorkQuota, refundWorkQuota, WorkQuotaError, type WorkQuotaReceipt } from "@/lib/server/work-quota"

import { withCompute } from "@/lib/malik-compute/runtime"
import { chatComputeOperation } from "@/lib/malik-compute/policies"
import { skillChatRequest } from "@/lib/skills/chat-intent"
import { SkillError } from "@/lib/skills/types"
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const POST = withFounderRequestAudit(withCompute(addressedHandlePOST, async (request) => { const body = await request.clone().json().catch(() => ({})); return parsePluginCommandFromBody(body) ? "plugin" : chatComputeOperation(request) }), "chat")

async function addressedHandlePOST(request: Request) {
  const requestBody = await request.clone().json().catch(() => ({}))
  // Directed Google requests go to the same handler as streaming Flash turns.
  if (selectsMalikFlash(requestBody)) {
    const prompt = extractPrompt(requestBody)
    if (MALIK_FLASH_BROWSER_ENABLED || (flashGoogleIntent(prompt) && !isFlashCodingRequest(prompt) &&
      !skillChatRequest(requestBody) && !parsePluginCommandFromBody(requestBody))) {
      const { handleFlashJsonChat } = await import("../../stream/route-impl")
      return handleFlashJsonChat(request)
    }
  }
  const response = await handlePOST(request)
  return addressChatResponse(response, await resolveRequestEntitlement(request), requestBody)
}

async function handlePOST(request: Request) {
  const body = await request.json().catch(() => ({}))

  const pluginCommand = parsePluginCommandFromBody(body)
  let workReceipt: WorkQuotaReceipt | null = null
  let workUserId = ""

  try {
    const selection = await resolveStrictMalikSelection(request, body)
    const entitlement = selection?.entitlement ?? await resolveRequestEntitlement(request)
    const ownerMode = entitlement.plan === "owner"
    if (body?.workspaceMode === "work") {
      const quotaAdmission = await reserveWorkQuota(entitlement)
      if (!quotaAdmission.ok) return Response.json({ ok: false, error: quotaAdmission.code, message: quotaAdmission.message, quota: quotaAdmission.quota }, { status: quotaAdmission.status, headers: { "cache-control": "private, no-store" } })
      workReceipt = quotaAdmission.receipt
      workUserId = entitlement.userId
    }
    const textQuota = getDailyTextTokenQuota(entitlement.userId, entitlement.plan)
    const requestedMaxTokens = Number(body?.maxTokens)
    const maxOutputTokens = textQuota.unlimited
      ? (Number.isFinite(requestedMaxTokens) && requestedMaxTokens > 0 ? Math.floor(requestedMaxTokens) : undefined)
      : Math.min(
          Number.isFinite(requestedMaxTokens) && requestedMaxTokens > 0 ? Math.floor(requestedMaxTokens) : Number.MAX_SAFE_INTEGER,
          Math.max(1, Math.floor(textQuota.remaining ?? 0)),
        )

    // Founder/company identity is deterministic. Providers never get a chance
    // to invent a developer team or another company for MALIK AI.
    const identity = malikIdentityAnswer(body, ownerMode, selection?.modelId)
    if (identity) {
      return Response.json({
        ok: true,
        content: identity,
        provider: "malik-identity-core",
        model: "verified-brand-profile",
        selectedModelId: selection?.modelId || DEFAULT_MALIK_MODEL_ID,
        usedWeb: false,
        sources: [],
        attempts: [],
      }, {
        headers: {
          "cache-control": "no-store",
          "x-malik-router": "verified-founder-identity",
        },
      })
    }

    // Only a server-verified owner session receives this context. Client body
    // fields such as email/username can never grant founder mode.
    const quotaBoundBody = maxOutputTokens
      ? { ...body, maxTokens: maxOutputTokens, maxTokensCap: textQuota.unlimited ? undefined : Math.max(1, Math.floor(textQuota.remaining ?? 0)) }
      : body
    const routedBody = withVerifiedComicChatContext(ownerMode ? withVerifiedOwnerChatContext(quotaBoundBody) : quotaBoundBody, entitlement)
    if (skillChatRequest(routedBody)) {
      const { runSkillChat } = await import("@/lib/skills/chat")
      const result = await runSkillChat({ body: routedBody, owner: entitlement, modelId: selection?.modelId || DEFAULT_MALIK_MODEL_ID, maxTokens: maxOutputTokens, signal: request.signal })
      return Response.json({ ok: result?.skillRun.status !== "failed" && result?.skillRun.status !== "cancelled", ...result }, { headers: { "cache-control": "private, no-store" } })
    }
    if (pluginCommand) {
      const result = await runPluginModelAnswer(pluginCommand, routedBody, {
        modelId: selection?.modelId || DEFAULT_MALIK_MODEL_ID,
        allowCatalog: Boolean(selection && hasMalikProAccess(selection.entitlement.plan)),
      })
      if (!result.modelUsed) {
        return Response.json({ ...result.answer, ok: result.live }, {
          headers: { "cache-control": "no-store", "x-malik-router": "plugin-runtime-v1", "x-malik-plugin": result.plugin.pluginId },
        })
      }
      return Response.json({ ...asJson(result.answer), pluginId: result.plugin.pluginId, pluginName: result.plugin.pluginName, connected: true }, {
        headers: { "cache-control": "no-store", "x-malik-router": "plugin-model-context-v1", "x-malik-plugin": result.plugin.pluginId },
      })
    }

    const answer = await runChatCodeEngine({
      prompt: extractPrompt(routedBody),
      body: routedBody, signal: request.signal, maxTokens: maxOutputTokens, authenticated: entitlement.authenticated,
      fromSource: content => ({
        content, provider: "malik-code-input", model: "provided-source", selectedModelId: selection?.modelId || DEFAULT_MALIK_MODEL_ID,
        usedWeb: false, sources: [], attempts: [],
      }),
      generate: () => malikGodAnswer(routedBody, {
        modelId: selection?.modelId || DEFAULT_MALIK_MODEL_ID,
        allowCatalog: Boolean(selection && hasMalikProAccess(selection.entitlement.plan)),
      }, undefined, undefined, undefined, undefined, request.signal),
    })
    const payload = { ...asJson(answer), codeVerification: answer.codeVerification }

    return Response.json(payload, {
      headers: {
        "cache-control": "no-store",
        "x-malik-router": selection ? "strict-model-selection" : "malik-max-router",
      },
    })
  } catch (error) {
    if (workReceipt) await refundWorkQuota(workUserId, workReceipt).catch((reason) => console.error("[MALIK_WORK_QUOTA_REFUND]", reason))
    if (error instanceof SkillError) return Response.json({ ok: false, error: error.code, retryable: error.retryable }, { status: error.status, headers: { "cache-control": "private, no-store" } })
    if (error instanceof WorkQuotaError) return Response.json({ ok: false, error: error.code, message: error.message }, { status: error.status, headers: { "cache-control": "private, no-store" } })
    const payload = malikModelErrorPayload(error)
    const status = error instanceof MalikModelRouteError ? error.status : 503
    return Response.json(payload, { status, headers: { "cache-control": "no-store" } })
  }
}

export async function GET() {
  return Response.json({ ok: true, route: "/api/ai/chat", router: "MalikLLM MAX + strict model selection + plugins", defaultModel: DEFAULT_MALIK_MODEL_ID })
}
