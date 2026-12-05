import { createReadStream } from "node:fs"
import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import { Readable } from "node:stream"
import { isValidMediaAssetId, mediaAssetDirectory } from "@/lib/media/asset-store"
import { resolveMediaUser } from "@/lib/media/request"
import { renderBandwidthBlocked, renderResponseFitsBudget } from "@/lib/server/render-bandwidth"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type RouteContext = { params: Promise<{ id: string }> }
type AssetInfo = { file: string; mime: string; bytes: number; ownerUserId?: string }

async function resolveId(context: RouteContext) {
  const params = await Promise.resolve(context?.params)
  return String(params?.id || "")
}

function missing() {
  return Response.json(
    { ok: false, error: "MEDIA_ASSET_NOT_FOUND", publicError: "Файл результата больше недоступен. Повторите генерацию." },
    { status: 404, headers: { "Cache-Control": "no-store" } },
  )
}

function safeMime(value: unknown) {
  const mime = String(value || "").split(";")[0].trim().toLowerCase()
  return /^(?:application\/x-subrip|text\/(?:vtt|x-ssa))$/.test(mime) || /^image\/(?:jpeg|jpg|png|webp|gif|avif|svg\+xml)$/.test(mime) || /^video\/(?:mp4|webm)$/.test(mime)
    ? mime
    : "image/jpeg"
}

/**
 * Read only tiny metadata here. The old route called readFileSync for the whole
 * generated master even for HEAD requests, so opening a chat with several 8K
 * images could block the Node event loop on tens of megabytes of disk I/O.
 */
async function assetInfo(id: string): Promise<AssetInfo | null> {
  if (!isValidMediaAssetId(id)) return null
  try {
    const directory = mediaAssetDirectory()
    const file = path.join(directory, `${id}.bin`)
    const metadataFile = path.join(directory, `${id}.json`)
    // Generated assets exist only at runtime and must not enter the build trace.
    const fileStat = await stat(/* turbopackIgnore: true */ file)
    if (!fileStat.isFile() || fileStat.size <= 0) return null

    let mime = "image/jpeg"
    let ownerUserId: string | undefined
    try {
      const metadata = JSON.parse(await readFile(/* turbopackIgnore: true */ metadataFile, "utf8"))
      mime = safeMime(metadata?.mime)
      ownerUserId = typeof metadata?.ownerUserId === "string" ? metadata.ownerUserId : undefined
    } catch {
      return null // Missing ownership metadata must fail closed.
    }

    return { file, mime, bytes: fileStat.size, ownerUserId }
  } catch {
    return null
  }
}

/**
 * Serves one generated image/video from the durable asset store.
 *
 * The id is minted server-side and the bytes never change, so this can be cached
 * forever. The body is streamed from disk instead of copied into one giant
 * Buffer first, keeping refreshes responsive even when the master is 8K/16K.
 */
async function canReadAsset(request: Request, asset: AssetInfo) {
  if (!asset.ownerUserId) return true
  const user = await resolveMediaUser(request).catch(() => null)
  return Boolean(user?.authenticated && user.userId === asset.ownerUserId)
}

export async function GET(request: Request, context: RouteContext) {
  const id = await resolveId(context)
  const asset = await assetInfo(id)
  if (!asset || !(await canReadAsset(request, asset))) return missing()
  let start = 0, end = asset.bytes - 1
  const range = asset.mime.startsWith("video/") ? request.headers.get("range") : null
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */"+asset.bytes } })
    if (!match[1]) start = Math.max(0, asset.bytes - Number(match[2]))
    else { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])) }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= asset.bytes) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */"+asset.bytes } })
  }
  const bytes = end - start + 1
  if (!renderResponseFitsBudget(bytes)) return renderBandwidthBlocked("media-asset", bytes)
  const body = Readable.toWeb(createReadStream(/* turbopackIgnore: true */ asset.file, { start, end })) as ReadableStream<Uint8Array>
  return new Response(body, {
    status: range ? 206 : 200,
    headers: {
      "Content-Type": asset.mime,
      "Content-Length": String(bytes),
      "Cache-Control": asset.ownerUserId ? "private, no-store" : "public, max-age=31536000, immutable",
      ...(asset.mime.startsWith("video/") ? { "Accept-Ranges": "bytes" } : {}),
      ...(range ? { "Content-Range": `bytes ${start}-${end}/${asset.bytes}` } : {}),
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    },
  })
}

export async function HEAD(request: Request, context: RouteContext) {
  const id = await resolveId(context)
  const asset = await assetInfo(id)
  if (!asset || !(await canReadAsset(request, asset))) return new Response(null, { status: 404 })

  return new Response(null, {
    status: 200,
    headers: {
      "Content-Type": asset.mime,
      "Content-Length": String(asset.bytes),
      "Cache-Control": asset.ownerUserId ? "private, no-store" : "public, max-age=31536000, immutable",
      ...(asset.mime.startsWith("video/") ? { "Accept-Ranges": "bytes" } : {}),
      "X-Content-Type-Options": "nosniff",
    },
  })
}
