import { mediaAssetExtension } from "./asset-store"
import { isExplicitImageEditRequest } from "../ai/image-intent"
import { readJsonBodyLimited, RequestSafetyError } from "../server/request-safety"
import { imageAttachments, prepareImageEditSource } from "./image-edit-source"
import { maxImagePromptLength } from "./config"
import { createMalikImageDisplayPreview } from "./image-display-preview"
import { withMalikImageProcessingSlot } from "./image-processing-capacity"
import {
  canUseMalikImageModel,
  getMalikImageModel,
  isMalikImageModelId,
  MALIK_IMAGE_MODEL_COOKIE,
  type MalikImageModelId,
} from "./image-models"
import {
  getMalikImageQualityProfile,
  readImageQualityCookie,
  resolveMalikImageQuality,
} from "./image-quality-presets"
import { postProcessGeneratedImage } from "./image-postprocess"
import { DEFAULT_MALIK_IMAGE_EFFECT, resolveMalikImageEffect } from "./image-effects"
import { enhanceImagePrompt } from "./image-prompt-enhancer"
import { buildVisualPrompt } from "./visual-prompt"
import { resolveRequestedQuality } from "./image-resolution-intent"
import { routeImageGeneration } from "./image-router"
import { runFlashMedia } from "../server/malik-flash-media"
import { FlashBrowserError } from "../server/malik-flash-browser-bridge"
import { flashGoogleIntent, flashImageOperation } from "../ai/malik-flash-intent"
import { usesMalikFlashBrowser } from "../ai/malik-models"
import {
  checkImageCreditLimit,
  normalizeImageCreditSize,
  recordImageCreditUsage,
} from "./limits"
import { agnesImageConfigured, generateWithAgnesImage } from "./providers/agnes-image"
import { pollinationsDirectUrl } from "./providers/pollinations"
import { resolveMediaUser } from "./request"
import type { ImageAspectRatio, ImageGenerateResult, ImageMode } from "./types"

const ASPECTS = new Set<ImageAspectRatio>(["1:1", "16:9", "9:16", "4:5", "4:3"])
const MODES = new Set<ImageMode>(["cinematic", "realistic", "product", "design"])
const IMAGE_COMMAND = /^\s*\/(?:image|img|photo|foto|фото|картинка)(?![\p{L}\p{N}_])\s*:?\s*/iu
const IMAGE_GENERATION_LOCK_TTL_MS = 5 * 60 * 1000
const MASTER_FRAGMENT = "#malik-master="

type ActiveImageGeneration = { token: string; startedAt: number }
type MalikImageGlobal = typeof globalThis & {
  __malikActiveImageGenerations?: Map<string, ActiveImageGeneration>
}

function imageGenerationLocks() {
  const scope = globalThis as MalikImageGlobal
  if (!scope.__malikActiveImageGenerations) scope.__malikActiveImageGenerations = new Map()
  return scope.__malikActiveImageGenerations
}

function acquireImageGenerationLock(userId: string) {
  const locks = imageGenerationLocks()
  const now = Date.now()
  const existing = locks.get(userId)
  if (existing && now - existing.startedAt < IMAGE_GENERATION_LOCK_TTL_MS) return null
  if (existing) locks.delete(userId)

  const token = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${now}-${Math.random().toString(36).slice(2)}`
  locks.set(userId, { token, startedAt: now })
  return token
}

function releaseImageGenerationLock(userId: string, token: string) {
  const locks = imageGenerationLocks()
  const current = locks.get(userId)
  if (current?.token === token) locks.delete(userId)
}

function normalizeImagePrompt(value: unknown): string {
  return String(value || "").replace(IMAGE_COMMAND, "").trim()
}

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie") || ""
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const match = header.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]+)`, "i"))
  if (!match) return ""
  try { return decodeURIComponent(match[1]) } catch { return "" }
}

function requestedImageModel(request: Request, body: any): MalikImageModelId | undefined {
  const candidates = [body?.imageModelId, body?.imageModel, cookieValue(request, MALIK_IMAGE_MODEL_COOKIE)]
  return candidates.find(isMalikImageModelId)
}

function optionalNumber(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function canEmbedMasterReference(value: string) {
  const src = String(value || "")
  return Boolean(src && src.length < 2048 && !/^(?:data|blob):/i.test(src))
}

function displayImageReference(previewUrl: string | undefined, masterUrl: string) {
  if (!previewUrl || previewUrl === masterUrl || !canEmbedMasterReference(masterUrl)) return masterUrl
  return `${previewUrl}${MASTER_FRAGMENT}${encodeURIComponent(masterUrl)}`
}

function transientImageFailure(value: unknown) {
  const message = String(value || "")
  return /\b(?:408|425|429|500|502|503|504|520|521|522|523|524)\b|rate limit|quota|busy|overload|temporar|timeout|fetch failed|network|socket|econnreset|eai_again|upstream|IMAGE_EDIT_PROVIDER_UNAVAILABLE|unavailable/i.test(message)
}

function ephemeralDirectImageDeliveryEnabled() {
  return /^(?:1|true|yes|on)$/i.test(String(process.env.MALIK_IMAGE_EPHEMERAL_DIRECT || "").trim())
}

export async function handleMalikPhotoGenerationRequest(request: Request) {
  let body: any
  try {
    body = await readJsonBodyLimited(request, 32 * 1024 * 1024)
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestSafetyError("Некорректный запрос.")
  } catch (error) {
    return Response.json({ ok: false, status: "failed", error: error instanceof RequestSafetyError ? error.code : "INVALID_JSON",
      publicError: "Не удалось прочитать запрос. Попробуйте прикрепить фото ещё раз — Malik AI автоматически оптимизирует большие изображения." }, { status: error instanceof RequestSafetyError ? error.status : 400 })
  }
  const rawPrompt = normalizeImagePrompt(body?.prompt || body?.message)
  const editing = body.operation === "edit" || imageAttachments(body).length > 0 || isExplicitImageEditRequest(rawPrompt)
  const defaultGeneratedEffect = resolveMalikImageEffect(process.env.MALIK_IMAGE_DEFAULT_EFFECT, DEFAULT_MALIK_IMAGE_EFFECT)
  const effect = resolveMalikImageEffect(body?.effect ?? body?.imageEffect, editing ? "off" : defaultGeneratedEffect)
  const aspectRatio = ASPECTS.has(body?.aspectRatio) ? body.aspectRatio : "1:1"
  const requestedMode = String(body?.mode || body?.style || "").toLowerCase()
  const mode: ImageMode = MODES.has(requestedMode as ImageMode) ? requestedMode as ImageMode : "cinematic"
  const rawImageSize = String(body?.imageSize || body?.resolution || body?.size || "").trim().toUpperCase()
  const hasExplicitImageSize = rawImageSize === "1K" || rawImageSize === "2K" || rawImageSize === "4K"
  const imageSize = normalizeImageCreditSize(rawImageSize)
  const sizeQuality = imageSize === "4K" ? "ultra4k" : imageSize === "2K" ? "quality" : "balanced"

  const requested = editing ? { prompt: rawPrompt, quality: resolveMalikImageQuality(body?.quality || readImageQualityCookie(request)), fromPrompt: false } : resolveRequestedQuality(
    rawPrompt,
    resolveMalikImageQuality(body?.quality || (hasExplicitImageSize ? sizeQuality : readImageQualityCookie(request))),
  )
  const prompt = requested.prompt
  const quality = requested.quality

  if (!prompt) return Response.json({ ok: false, status: "failed", error: "Prompt is required" }, { status: 400 })
  if (prompt.length > maxImagePromptLength()) {
    return Response.json({ ok: false, status: "failed", error: "PROMPT_TOO_LONG", publicError: `Описание изображения превышает лимит (${maxImagePromptLength()} символов). Для кода, учебных заданий и длинного текста используйте чат.`, maxPromptChars: maxImagePromptLength() }, { status: 400 })
  }

  const user = await resolveMediaUser(request, body)
  // Without the Google integration a Flash chat draws with the native MALIKII
  // photo engines and reports the engine that actually made the picture.
  const flashRequested = usesMalikFlashBrowser(body?.chatModelId)
  if (body.chatModelId === "malik-flash" && !flashRequested && flashGoogleIntent(rawPrompt) === "ai-mode") {
    return Response.json({ ok: false, status: "failed", error: "FLASH_GOOGLE_AI_MODE_UNAVAILABLE",
      publicError: "Google AI Mode через браузер сейчас недоступен в MalikLLM Flash." }, { status: 503 })
  }
  const flashEditing = flashRequested && (editing || flashImageOperation(rawPrompt, Boolean(body.flashSourceId)) === "edit")
  let editSource
  if (editing && !flashRequested) {
    try {
      editSource = await withMalikImageProcessingSlot(() => prepareImageEditSource({ ...body, aspectRatio }))
    } catch (error) {
      return Response.json({ ok: false, status: "failed", error: error instanceof RequestSafetyError ? error.code : "IMAGE_EDIT_INVALID",
        publicError: error instanceof RequestSafetyError ? error.message : "Не удалось прочитать исходное фото." },
      { status: error instanceof RequestSafetyError ? error.status : 400 })
    }
  }
  const requestedModelId = flashRequested ? undefined : requestedImageModel(request, body)
  if (requestedModelId && !canUseMalikImageModel(requestedModelId, user.plan)) {
    const lockedModel = getMalikImageModel(requestedModelId)
    return Response.json({
      ok: false,
      status: "failed",
      error: "IMAGE_MODEL_REQUIRES_PLUS",
      publicError: `${lockedModel.label} доступна в MalikAI Plus.`,
      modelId: requestedModelId,
      modelLabel: lockedModel.label,
      quality,
    }, { status: 403 })
  }

  // Read and consume the balance under the same per-account lock. Otherwise
  // a delayed read can outlive another render and reuse its last credit.
  const generationLock = acquireImageGenerationLock(user.userId)
  if (!generationLock) {
    return Response.json({
      ok: false,
      status: "failed",
      error: "IMAGE_GENERATION_ALREADY_RUNNING",
      publicError: "Дождитесь завершения текущей генерации фото. Второй запрос не перебьёт первый.",
      modelId: requestedModelId,
      quality,
    }, { status: 409 })
  }

  try {
    let credit: Awaited<ReturnType<typeof checkImageCreditLimit>>
    try {
      credit = await checkImageCreditLimit({ userId: user.userId, plan: user.plan, size: imageSize })
    } catch (error) {
      const code = String((error as { code?: unknown })?.code || "")
      console.warn("[MALIK_IMAGE_CREDITS] read failed", /^[A-Z0-9_]{1,80}$/u.test(code) ? code : "UNKNOWN")
      // A storage outage is not a zero balance. Never call a provider without
      // a verified allowance, or ask clients to automatically replay this POST.
      return Response.json({
        ok: false,
        status: "failed",
        error: "USAGE_STORAGE_UNAVAILABLE",
        publicError: "Не удалось проверить фото-кредиты. Генерация не началась, кредиты не списаны. Попробуйте позже.",
        retryable: false,
      }, { status: 503, headers: { "Cache-Control": "private, no-store", "Retry-After": "30" } })
    }
    if (!credit.ok) {
      return Response.json({
        ok: false,
        status: "failed",
        error: credit.code,
        publicError: credit.error,
        resetAt: credit.resetAt,
        remainingDailyImages: credit.remaining,
        remainingImageCredits: credit.remaining,
        dailyImageCredits: credit.daily,
        imageCreditCost: credit.cost,
        imageSize,
        remaining4k: credit.remaining4k,
        modelId: requestedModelId,
        modelLabel: requestedModelId ? getMalikImageModel(requestedModelId).label : "MalikImage Auto",
        quality,
      }, { status: 429 })
    }

    const recordUsage = async () => {
      try {
        await recordImageCreditUsage(user.userId, imageSize)
        return null
      } catch (error) {
        const code = String((error as { code?: unknown })?.code || "")
        console.warn("[MALIK_IMAGE_CREDITS] usage write unconfirmed", /^[A-Z0-9_]{1,80}$/u.test(code) ? code : "UNKNOWN")
        // Owner usage is informational, not a charge or a quota reservation.
        // Do not replay an ambiguous write or discard an already generated image.
        if (credit.plan === "owner") return null
        // A lost acknowledgement may mean the write already committed. Never
        // repeat it, release unaccounted media, or promise a refund.
        return Response.json({
          ok: false,
          status: "failed",
          error: "IMAGE_CREDIT_WRITE_UNCONFIRMED",
          publicError: "Не удалось подтвердить списание фото-кредитов. Проверьте баланс, прежде чем повторять запрос.",
          retryable: false,
        }, { status: 503, headers: { "Cache-Control": "private, no-store" } })
      }
    }

    let result: ImageGenerateResult | undefined
    const directDelivery = !flashRequested && !editing && ephemeralDirectImageDeliveryEnabled()

    if (flashRequested) {
      try {
        const image = await runFlashMedia({ body, account: user, question: rawPrompt, editing: flashEditing, signal: request.signal })
        const creditFailure = await recordUsage()
        if (creditFailure) return creditFailure
        const remaining = credit.plan === "owner" ? credit.remaining : Math.max(0, credit.remaining - credit.cost)
        return Response.json({
          ...image, remainingDailyImages: remaining, remainingImageCredits: remaining, dailyImageCredits: credit.daily, imageCreditCost: credit.cost,
          remaining4k: credit.plan !== "owner" && imageSize === "4K" ? Math.max(0, credit.remaining4k - 1) : credit.remaining4k,
          imageSize, resetAt: credit.resetAt, plan: credit.plan,
        }, { headers: { "Cache-Control": "private, no-store" } })
      } catch (error) {
        const failure = error instanceof FlashBrowserError ? error :
          new FlashBrowserError("FLASH_IMAGE_UNAVAILABLE", "Не удалось получить готовое изображение Google AI Mode.")
        return Response.json({
          ok: false,
          status: "failed",
          error: failure.code,
          publicError: failure.message,
          retryable: failure.status >= 500 || failure.status === 429,
        }, { status: failure.status, headers: { "Cache-Control": "no-store" } })
      }
    }

    if (!result && !editing && agnesImageConfigured()) {
      try {
        // Agnes used to receive the raw chat sentence (for example
        // "сгенерируй фото ..."). Image models can treat that instruction as
        // visible copy and literally paint the request into the picture.
        // Compile the request through the same visual pipeline as every other
        // provider: only the scene description reaches Agnes; UI/debug text
        // stays outside the image prompt and text artifacts go to negativePrompt.
        const visual = await buildVisualPrompt(
          prompt,
          mode,
          typeof body?.understood === "string" ? body.understood : undefined,
        )
        const agnesPrompt = enhanceImagePrompt(visual.prompt || prompt, {
          mode,
          quality,
          detailBoost: typeof body?.detailBoost === "boolean" ? body.detailBoost : undefined,
        })

        const agnes = await generateWithAgnesImage({
          prompt: agnesPrompt,
          negativePrompt: visual.negativePrompt,
          size: imageSize,
          aspectRatio,
        })
        result = {
          ok: true,
          provider: "agnes",
          imageUrl: agnes.imageUrl,
          providerModel: agnes.providerModel,
          remainingDailyImages: credit.remaining,
          quality,
          understood: visual.understood,
          enhancedPrompt: agnesPrompt,
          negativePrompt: visual.negativePrompt,
          routeReason: "agnes-primary-clean-visual-prompt",
          generationSource: "agnes-image-2.1-flash",
          generationTier: "quality",
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error || "AGNES_UNAVAILABLE")
        console.warn("[image] Agnes primary unavailable; continuing with Malik fallback.", reason.slice(0, 220))
      }
    }

    if (!result && directDelivery) {
      try {
        const visual = await buildVisualPrompt(
          prompt,
          mode,
          typeof body?.understood === "string" ? body.understood : undefined,
        )
        const directPrompt = enhanceImagePrompt(visual.prompt || prompt, {
          mode,
          quality,
          detailBoost: typeof body?.detailBoost === "boolean" ? body.detailBoost : undefined,
        })
        result = {
          ok: true,
          provider: "pollinations",
          imageUrl: pollinationsDirectUrl({
            prompt: directPrompt,
            negativePrompt: visual.negativePrompt,
            aspectRatio,
            variant: optionalNumber(body?.variant),
          }),
          remainingDailyImages: credit.remaining,
          quality,
          understood: visual.understood,
          enhancedPrompt: directPrompt,
          negativePrompt: visual.negativePrompt,
          routeReason: "provider-direct-fallback",
          generationSource: "pollinations-direct",
          generationTier: "standard-fallback",
        }
      } catch (error) {
        console.warn("[image] direct fallback URL could not be prepared.", error)
      }
    }

    if (!result) {
      result = await routeImageGeneration({
        prompt,
        editSource,
        understood: typeof body?.understood === "string" ? body.understood : undefined,
        aspectRatio,
        mode,
        modelId: requestedModelId,
        quality,
        steps: optionalNumber(body?.steps),
        guidance: optionalNumber(body?.guidance ?? body?.cfg),
        seed: optionalNumber(body?.seed),
        detailBoost: typeof body?.detailBoost === "boolean" ? body.detailBoost : undefined,
        artifactCleanup: typeof body?.artifactCleanup === "boolean" ? body.artifactCleanup : undefined,
        preserveFaces: typeof body?.preserveFaces === "boolean" ? body.preserveFaces : undefined,
        userId: user.userId,
        plan: user.plan,
      })
    }

    if (!result.ok) {
      const transient = transientImageFailure(result.error)
      console.warn("[image] all generation pools failed", {
        transient,
        provider: result.provider,
        modelId: result.modelId || requestedModelId,
        detail: String(result.error || "IMAGE_GENERATION_FAILED").slice(0, 700),
      })
      return Response.json({
        ok: false,
        status: "failed",
        error: transient ? "IMAGE_PROVIDERS_BUSY" : "IMAGE_GENERATION_FAILED",
        publicError: transient
          ? editing
            ? "Редактирование временно недоступно: провайдер не вернул готовое фото. Malik AI попробует ещё раз; исходное изображение не потеряно."
            : "Сервисы генерации временно перегружены. Malik AI переключился по резервным пулам; запрос можно повторить."
          : editing
            ? "Не удалось отредактировать исходное фото. Оригинал сохранён — проверьте настройки модели и повторите запрос."
            : "Не удалось сгенерировать изображение. Попробуйте ещё раз.",
        retryable: transient,
        retryAfterMs: transient ? 1800 : undefined,
        modelId: result.modelId || requestedModelId,
        modelLabel: result.modelId ? getMalikImageModel(result.modelId).label : "MalikImage Auto",
        quality,
        remainingDailyImages: credit.remaining,
        resetAt: credit.resetAt,
      }, {
        status: transient ? 503 : 502,
        headers: transient ? { "Retry-After": "2", "Cache-Control": "no-store" } : { "Cache-Control": "no-store" },
      })
    }

    // Even when the provider supports zero-copy direct delivery, a raw CDN
    // URL cannot contain the Malik AI icon. Brand the original-size pixels
    // through the existing capacity-limited Sharp path (no model re-run).
    // Direct deliveries use native size to avoid expensive 8K upscaling on
    // the small Render instance; normal high-quality jobs are unchanged.
    // Always derive the visible preview from the FINAL delivery bytes. The same
    // Sharp pass contains Malik Aura (when enabled) and the Malik AI logo +
    // wordmark. Previously effect=off used the raw provider preview, which made
    // the watermark disappear in chat even though the processed master had it.
    const delivered = await withMalikImageProcessingSlot(() =>
      postProcessGeneratedImage({ imageUrl: result.imageUrl, quality: directDelivery ? "draft" : quality, effect: directDelivery ? "off" : effect }),
    )

    let displayPreview = delivered.buffer?.length
      ? await withMalikImageProcessingSlot(() =>
          createMalikImageDisplayPreview({
            buffer: delivered.buffer,
            width: delivered.width,
            height: delivered.height,
          }),
        )
      : null

    // Keep generation usable on a host where Sharp is temporarily unavailable.
    // In that exceptional case we fall back to the provider frame.
    if (!displayPreview) {
      displayPreview = await createMalikImageDisplayPreview({ sourceUrl: result.imageUrl })
    }

    const creditFailure = await recordUsage()
    if (creditFailure) return creditFailure
    const remaining = credit.plan === "owner"
      ? credit.remaining
      : Math.max(0, credit.remaining - credit.cost)
    const remaining4k = credit.plan === "owner"
      ? credit.remaining4k
      : imageSize === "4K"
        ? Math.max(0, credit.remaining4k - 1)
        : credit.remaining4k

    let storageUrl: string | undefined
    let previewStorageUrl: string | undefined
    let cloudStorageConfigured = false
    let persistenceError: string | undefined

    if (delivered.buffer?.length) {
      const { isCloudStorageConfigured, uploadMediaAsset } = await import("@/lib/storage/cloud-upload")
      cloudStorageConfigured = isCloudStorageConfigured()
      const mime = delivered.mime || "image/webp"

      if (cloudStorageConfigured) {
        const [uploaded, previewUploaded] = await Promise.all([
          uploadMediaAsset({
            userId: user.userId,
            fileName: `generated-${Date.now()}.${mediaAssetExtension(mime)}`,
            mime,
            buffer: delivered.buffer,
            kind: "image",
          }),
          displayPreview?.buffer.length
            ? uploadMediaAsset({
                userId: user.userId,
                fileName: `generated-preview-${Date.now()}.webp`,
                mime: displayPreview.mime,
                buffer: displayPreview.buffer,
                kind: "image",
              })
            : Promise.resolve(null),
        ])

        if (uploaded.stored) storageUrl = uploaded.publicUrl
        else persistenceError = uploaded.reason || "Cloud media upload failed."
        if (previewUploaded?.stored) previewStorageUrl = previewUploaded.publicUrl
      } else {
        persistenceError = "Cloud media storage is not configured."
      }
    }

    // Never persist generated account media on Render's local filesystem.
    // Render disks are ephemeral and are the wrong ownership boundary for chat
    // history. Durable account media belongs in object storage under
    // users/<account-hash>/..., while the browser only receives short URLs.
    const imageUrl = storageUrl || delivered.imageUrl
    const previewUrl = previewStorageUrl

    // No cloud bucket? Send the lightweight BRANDED derivative as the one-response
    // browser seed. This makes logo + "Malik AI" visible in every photo result
    // even while durable object storage is unavailable.
    const browserCacheImageUrl =
      !storageUrl &&
      displayPreview?.buffer?.length &&
      displayPreview.buffer.length <= 8 * 1024 * 1024
        ? `data:${displayPreview.mime};base64,${displayPreview.buffer.toString("base64")}`
        : undefined

    const displayUrl = storageUrl
      ? displayImageReference(previewUrl, imageUrl)
      : (browserCacheImageUrl || imageUrl)
    const publicMasterUrl = storageUrl || browserCacheImageUrl || imageUrl

    const resolvedModelId = result.modelId || requestedModelId
    const resolvedImageModel = resolvedModelId ? getMalikImageModel(resolvedModelId) : undefined
    const durable = Boolean(storageUrl)

    return Response.json({
      ok: true,
      status: "ready",
      kind: "photo",
      operation: editing ? "edit" : "generate",
      provider: result.provider,
      engine: resolvedImageModel?.label || "MalikImage Auto",
      modelId: resolvedModelId,
      modelLabel: resolvedImageModel?.label || "MalikImage Auto",
      providerModel: result.providerModel || resolvedImageModel?.providerModel,
      // Internal generation provenance. Flash is the selected CHAT surface;
      // never claim it (or MAX) produced pixels when an image API did.
      generatorProvider: result.provider,
      generatorModel: result.providerModel || result.generationSource || resolvedImageModel?.providerModel || undefined,
      imageUrl,
      masterUrl: publicMasterUrl,
      url: displayUrl,
      mediaUrl: displayUrl,
      previewUrl,
      thumbnailUrl: previewUrl,
      browserCacheImageUrl,
      previewWidth: displayPreview?.width,
      previewHeight: displayPreview?.height,
      understood: result.understood,
      originalPrompt: prompt,
      enhancedPrompt: result.enhancedPrompt,
      negativePrompt: result.negativePrompt,
      quality,
      steps: result.steps,
      guidance: result.guidance,
      width: delivered.width,
      height: delivered.height,
      sourceWidth: delivered.sourceWidth,
      sourceHeight: delivered.sourceHeight,
      deliveryResolution: delivered.deliveryResolution,
      requestedResolution: getMalikImageQualityProfile(quality).deliveryResolution,
      qualityFromPrompt: requested.fromPrompt,
      deliveryMs: delivered.elapsedMs,
      postProcessed: delivered.postProcessed,
      upscaleApplied: delivered.upscaleApplied,
      processor: delivered.processor,
      effectId: delivered.effectId,
      effectLabel: delivered.effectLabel,
      effectApplied: delivered.effectApplied,
      routeReason: result.routeReason,
      storageUrl,
      durable,
      cloudStorageConfigured,
      persistenceError,
      remainingDailyImages: remaining,
      remainingImageCredits: remaining,
      dailyImageCredits: credit.daily,
      imageCreditCost: credit.cost,
      imageSize,
      remaining4k,
      resetAt: credit.resetAt,
      plan: credit.plan,
    })
  } finally {
    releaseImageGenerationLock(user.userId, generationLock)
  }
}
