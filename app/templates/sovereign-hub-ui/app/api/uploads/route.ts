import { uploadLimits, validateUploadFile } from "@/lib/uploads/validate-file"
import { readJsonBodyLimited, RequestSafetyError } from "@/lib/server/request-safety"
import { incrementPersistedUsage } from "@/lib/server/usage-persistence"
import { persistUploadMetadata, isStorageConfigured } from "@/lib/uploads/storage"
import { resolveRequestEntitlement } from "@/lib/server/request-entitlement"
import { checkUsageLimit } from "@/lib/limits/rate-limit"

export const runtime = "nodejs"

export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ ok: false, error: "Forbidden" }, { status: 403 })
  }
  const entitlement = await resolveRequestEntitlement(request)
  const maxBytes = uploadLimits.maxBatchMb * 1024 * 1024
  let body: { files?: unknown[]; file?: unknown }
  try {
    // Base64 expansion plus bounded JSON metadata.
    body = await readJsonBodyLimited(request, 4 * Math.ceil(maxBytes / 3) + 65536)
  } catch (error) {
    if (!(error instanceof RequestSafetyError)) throw error
    return Response.json({ ok: false, error: error.message, code: error.code }, { status: error.status })
  }
  const files = Array.isArray(body?.files) ? body.files : body?.file ? [body.file] : []
  if (!files.length || files.length > uploadLimits.maxFiles) {
    return Response.json({ ok: false, error: "Invalid file count.", code: "INVALID_FILE_COUNT" }, { status: 400 })
  }

  // Validate the entire batch before performing any storage writes.
  const validated = []
  let total = 0
  for (const entry of files) {
    const file = entry && typeof entry === "object" ? entry as Record<string, unknown> : {}
    const result = validateUploadFile({
      name: String(file.name || "file"),
      mime: String(file.mime || file.type || "application/octet-stream"),
      size: Number(file.size ?? 0),
      base64: typeof file.base64 === "string" ? file.base64 : undefined,
      text: typeof file.text === "string" ? file.text : undefined,
    })
    if (!result.ok) return Response.json({ ok: false, error: result.error, code: result.code }, { status: 400 })
    total += result.file.size
    if (total > maxBytes) return Response.json({ ok: false, error: "Batch too large.", code: "BATCH_TOO_LARGE" }, { status: 413 })
    validated.push(result.file)
  }

  const limit = await checkUsageLimit({
    userId: entitlement.userId,
    plan: entitlement.plan,
    task: "file_analysis",
    uploadCount: files.length,
  })
  if (!limit.ok) {
    return Response.json({ ok: false, error: limit.error, resetAt: limit.resetAt, plan: limit.plan }, { status: 429 })
  }

  const results = []
  for (const file of validated) {
    results.push(await persistUploadMetadata(entitlement.userId, file))
  }
  const stored = results.filter(result => result.stored).length
  if (stored && !limit.bypass) await incrementPersistedUsage(entitlement.userId, "upload", stored)

  return Response.json({
    ok: true,
    storageConfigured: isStorageConfigured(),
    files: results,
  }, { headers: { "Cache-Control": "private, no-store" } })
}

export async function GET() {
  return Response.json({
    ok: true,
    storageConfigured: isStorageConfigured(),
    ...uploadLimits,
  })
}
