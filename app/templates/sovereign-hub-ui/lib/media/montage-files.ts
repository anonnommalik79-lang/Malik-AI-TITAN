/** Upload limits and file-signature checks for Malik Montage (no trust in names or MIME headers). */
export const MONTAGE_LIMITS = {
  files: 12,
  imageBytes: 15_000_000,
  videoBytes: 60_000_000,
  totalBytes: Number(process.env.MALIK_MONTAGE_MAX_UPLOAD_MB || 64) * 1_000_000,
  maxSeconds: 90,
}

export type SniffedFile = { kind: "image" | "video"; mime: string; ext: string }

export function sniffMontageFile(bytes: Uint8Array): SniffedFile | null {
  if (bytes.length < 16) return null
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { kind: "image", mime: "image/jpeg", ext: "jpg" }
  if (bytes[0] === 0x89 && ascii(1, 4) === "PNG") return { kind: "image", mime: "image/png", ext: "png" }
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { kind: "image", mime: "image/webp", ext: "webp" }
  if (ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12)
    if (/^(?:heic|heix|hevc|mif1|msf1|avif)$/u.test(brand)) return null // stills the renderer cannot decode
    return { kind: "video", mime: brand === "qt  " ? "video/quicktime" : "video/mp4", ext: brand === "qt  " ? "mov" : "mp4" }
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return { kind: "video", mime: "video/webm", ext: "webm" }
  return null
}
