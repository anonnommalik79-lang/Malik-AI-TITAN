import "server-only"
import { createHash } from "node:crypto"
import { codeFences } from "@/lib/ai/code-fences"
import { isIgnoredPath, isSecretPath, safeProjectPath } from "@/lib/work/code/files"
import { codeLanguage } from "./languages"

export type CodeArtifact = { path: string; language: string; source: string; sha256: string }
export type CodeArtifactBundle = { version: 1; files: CodeArtifact[] }
const sha256 = (source: string) => createHash("sha256").update(source).digest("hex")
const MAX_FILES = 24
const MAX_FILE_CHARS = 96_000
const MAX_TOTAL_CHARS = 280_000

export function extractCodeArtifacts(markdown: string) {
  const files: CodeArtifact[] = []
  const seen = new Set<string>()
  let limited = false
  let total = 0
  for (const block of codeFences(markdown)) {
    if (!block.closed || !block.source.trim()) continue
    const pathHint = /(?:^|\s)(?:filename|file|path)=(?:"([^"]+)"|'([^']+)'|([^\s]+))/iu.exec(block.info)
    const hint = pathHint?.[1] || pathHint?.[2] || pathHint?.[3] || ""
    const declared = block.info.split(/\s/u, 1)[0]
    const language = codeLanguage(hint.split(".").at(-1) || "") || codeLanguage(declared)
    if (!language) continue
    const path = hint ? safeProjectPath(hint) : `file-${files.length + 1}.${language.extension}`
    const pathKey = path?.normalize("NFC").toLowerCase() || ""
    if (!path || path.includes(":") || isSecretPath(path) || isIgnoredPath(path) || seen.has(pathKey)
      || files.length >= MAX_FILES || block.source.length > MAX_FILE_CHARS || total + block.source.length > MAX_TOTAL_CHARS) {
      limited = true
      continue
    }
    seen.add(pathKey)
    total += block.source.length
    files.push({ path, language: language.id, source: block.source, sha256: sha256(block.source) })
  }
  return { files, limited }
}


/** Detached bytes are admitted only if the final wire text matches the
 * server's per-file checks. No second model or persistence pass rewrites it. */
export function verifiedCodeArtifact(content: string, value: unknown): CodeArtifactBundle | undefined {
  const receipt = value as { version?: unknown; limited?: unknown; files?: Array<Partial<CodeArtifact>> } | null
  if (receipt?.version !== 1 || receipt.limited || !Array.isArray(receipt.files) || !receipt.files.length) return
  const { files, limited } = extractCodeArtifacts(content)
  if (limited || files.length !== receipt.files.length) return
  if (files.some((file, index) => {
    const expected = receipt.files![index]
    return !expected || file.path !== expected.path || file.language !== expected.language || file.sha256 !== expected.sha256
  })) return
  return { version: 1, files }
}

export function matchesCodeArtifact(artifact: CodeArtifactBundle) {
  return artifact.version === 1 && artifact.files.length > 0
    && artifact.files.every(file => sha256(file.source) === file.sha256)
}
