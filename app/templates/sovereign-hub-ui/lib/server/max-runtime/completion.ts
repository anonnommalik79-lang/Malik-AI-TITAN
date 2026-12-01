// Deterministic continuation checks; no network or state.
import { missingBriefItems, briefMissingMarker } from "@/lib/ai/brief-quality"

export function truncatedFinish(reason?: string) {
  return /^(?:length|max_tokens|MAX_TOKENS)$/.test(String(reason || ""))
}

export function structuredAnswerNeedsMore(prompt: string, content: string) {
  const request = String(prompt || "")
  const answer = String(content || "").trim()
  if (!request || !answer) return false
  if (missingBriefItems(request,answer).length > 0 || briefMissingMarker(request,answer)) return true

  // An unfinished Markdown/code fence is always a strong sign that the visible
  // answer ended before the deliverable did, even when the provider said "stop".
  if ((answer.match(/```/g) || []).length % 2 === 1) return true

  const numbered = [...request.matchAll(/^\s*(\d{1,2})[.)]\s+\S.*$/gmu)]
    .map((match) => Number(match[1]))
    .filter((value) => Number.isFinite(value))
  const uniqueNumbers = [...new Set(numbered)]
  const requiresEverySection = /(выполни\s+вс[её]|сделай\s+вс[её]|не\s+пропускай|кажд(?:ый|ую|ое|ого)|all\s+(?:items|steps|requirements|sections)|do\s+not\s+skip|complete\s+every)/iu.test(request)
  if (requiresEverySection && uniqueNumbers.length >= 4) {
    const last = Math.max(...uniqueNumbers)
    const seen = uniqueNumbers.filter((value) =>
      new RegExp(`(?:^|\\n)\\s*(?:#{1,6}\\s*)?(?:\\*\\*)?${value}[.)]\\s`, "mu").test(answer),
    )
    const hasLast = new RegExp(`(?:^|\\n)\\s*(?:#{1,6}\\s*)?(?:\\*\\*)?${last}[.)]\\s`, "mu").test(answer)
    const missing = uniqueNumbers.filter((value) => !seen.includes(value))
    if (seen.length >= 2 && (missing.length > 0 || !hasLast)) return true
  }

  // Preserve an explicitly required final marker such as TEST COMPLETE.
  const marker = request.match(
    /(?:в\s+(?:самом\s+)?конце\s+(?:выведи|напиши)|(?:finish|end)\s+with)\s*:?\s*\n+\s*([^\n]{2,120})/iu,
  )?.[1]?.trim()
  if (marker && !answer.includes(marker)) return true

  return false
}

/** The continuation must not repeat the end of what was already written. */
export function trimOverlap(previous: string, next: string) {
  const limit = Math.min(240, previous.length, next.length)
  for (let size = limit; size >= 12; size -= 1) {
    if (previous.endsWith(next.slice(0, size))) return next.slice(size)
  }
  return next
}

