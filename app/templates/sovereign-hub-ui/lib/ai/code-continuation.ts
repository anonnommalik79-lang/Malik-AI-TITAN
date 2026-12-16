import { openCodeFence } from "./answer-completion"
import { codeFenceStart } from "./code-fences"
import { createContinuationFilter, type ContinuationFilter } from "./continuation-overlap"

/** Promote only real output syntax, not the topic word "game" in prose. */
export function answerContainsCode(text: string): boolean {
  return /(?:^|\n) {0,3}(?:`{3,}|~{3,})(?:html|css|javascript|js|typescript|ts|tsx|jsx|python|py|java|cpp|csharp|rust|go|sql|bash|sh)(?=\s|$)/iu.test(text)
    || /(?:^|\n)\s*(?:<!doctype\s+html|<html(?:\s|>)|function\s+[\w$]+\s*\(|def\s+\w+\s*\()/iu.test(text)
}

/** Remove a model's redundant opening wrapper BEFORE overlap detection. Do not
 * strip the final closing fence or trim whitespace from a partial code token. */
export function createCodeContinuationFilter(previous: string, emit: (chunk: string) => void, options: { window?: number } = {}): ContinuationFilter {
  const fence = openCodeFence(previous)
  const overlap = createContinuationFilter(previous, emit, options)
  let prefix = "", decided = !fence, wrapperDropped = 0
  const drain = (final: boolean) => {
    if (decided) return
    const candidate = /^(\s{0,80})(`{3,}|~{3,})([A-Za-z0-9_+-]{1,30})(?:[ \t]+[^`\r\n]{0,80})?[ \t]*\r?\n/.exec(prefix)
    if (candidate && fence && candidate[2][0] === fence.marker[0] && (!fence.language || candidate[3].toLowerCase() === fence.language)) {
      wrapperDropped = candidate[0].length
      decided = true
      overlap.push(prefix.slice(candidate[0].length))
      prefix = ""
      return
    }
    // A wrapper is at most ~120 bytes. Other content, including a bare final
    // closing fence, is passed unchanged when its prefix is decided.
    if (final || prefix.length > 128 || /\n/.test(prefix.trimStart()) || !/^[\s`~A-Za-z0-9_+-]*$/.test(prefix)) {
      decided = true
      overlap.push(prefix)
      prefix = ""
    }
  }
  return {
    push(chunk) {
      if (decided) { overlap.push(chunk); return }
      prefix += chunk
      drain(false)
    },
    end() { drain(true); overlap.end() },
    get dropped() { return wrapperDropped + overlap.dropped },
  }
}


/** A provider must prove the seam before any bytes from a new code generation
 * are appended. Keep the checkpoint short enough to replay even on small lanes. */
export function codeContinuationCheckpoint(content: string) {
  const tail = content.slice(-160).replace(/^[\uDC00-\uDFFF]/u, "")
  const breaks = [...tail.matchAll(/\r\n|\r|\n/gu)]
  const boundary = breaks.at(-3)
  const recent = boundary ? tail.slice(boundary.index! + boundary[0].length) : tail
  return recent.trim() ? recent : tail
}

/** Match from the first byte. Permit only a different encoding of the same
 * line breaks; never normalize code, indentation or the returned suffix. */
function checkpointEnd(draft: string, checkpoint: string, offset = 0): number | null {
  if (!checkpoint.endsWith("\r") && draft.startsWith(checkpoint, offset)) return offset + checkpoint.length
  const eol = (ch: string) => ch === "\n" || ch === "\r"
  for (let i = 0; i < checkpoint.length;) {
    const expected = checkpoint[i++]
    const actual = draft[offset++]
    if (eol(expected) && eol(actual)) {
      if (expected === "\r" && checkpoint[i] === "\n") i++
      if (actual === "\r" && draft[offset] === "\n") offset++
    } else if (expected !== actual) return null
  }
  return offset
}

export function checkedCodeContinuation(previous: string, draft: string): string | null {
  const checkpoint = codeContinuationCheckpoint(previous)
  if (!checkpoint.trim()) return null
  let end = checkpointEnd(draft, checkpoint)
  if (end === null) {
    // Some providers fence even a fragment of an open code block. Accept
    // exactly one matching wrapper, and only when the entire checkpoint
    // immediately follows it. An unanchored rewrite or suffix remains invalid.
    const existing = openCodeFence(previous)
    if (!existing?.language) return null
    const line = /^(?:[ \t]*(?:\r\n|\n|\r)){0,2}([^\r\n]+)(?:\r\n|\n|\r)/u.exec(draft.slice(0, 256))
    const wrapper = line && codeFenceStart(line[1])
    if (!line || wrapper?.marker !== existing.marker || wrapper.info.split(/\s/u, 1)[0].toLowerCase() !== existing.language) return null
    end = checkpointEnd(draft, checkpoint, line[0].length)
  }
  const suffix = end === null ? "" : draft.slice(end)
  return suffix.trim() ? suffix : null
}
