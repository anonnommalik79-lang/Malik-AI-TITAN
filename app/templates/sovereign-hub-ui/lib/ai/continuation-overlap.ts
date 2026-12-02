/** Continuations may replay a suffix or restart a long answer. Match exact
 * text at the seam only; never globally deduplicate intentional repetitions.
 * Keep ambiguous shorter matches pending until longer candidates are resolved.
 */

// The answer transport already has a finite result limit. Match within that
// bound, including a restart from the beginning of a long previous answer.
const MAX_REPLAY_WINDOW = 1_500_000
const MAX_CANDIDATES = 128
const MIN_DIVERGENT_REPLAY = 96

/** Exact longest suffix/prefix match in linear time (KMP). */
export function trimSuffixPrefix(previous: string, next: string) {
  const length = Math.min(previous.length, next.length, MAX_REPLAY_WINDOW)
  if (length < 12) return next
  const pattern = next.slice(0, length)
  const prefix = new Uint32Array(length)
  for (let i = 1, j = 0; i < length; i++) {
    while (j && pattern[i] !== pattern[j]) j = prefix[j - 1]
    if (pattern[i] === pattern[j]) j++
    prefix[i] = j
  }
  let matched = 0
  for (let i = previous.length - length; i < previous.length; i++) {
    while (matched && (matched === length || previous[i] !== pattern[matched])) matched = prefix[matched - 1]
    if (previous[i] === pattern[matched]) matched++
  }
  return matched >= 12 ? next.slice(matched) : next
}

export type ContinuationFilter = {
  push: (chunk: string) => void
  end: () => void
  readonly dropped: number
}

export function createContinuationFilter(
  previous: string,
  emit: (chunk: string) => void,
  options: { window?: number; probe?: number } = {},
): ContinuationFilter {
  const bound = (value: number | undefined, fallback: number, min: number, max: number) =>
    Number.isFinite(value) ? Math.max(min, Math.min(max, Math.floor(value!))) : fallback
  const windowSize = bound(options.window, MAX_REPLAY_WINDOW, 256, MAX_REPLAY_WINDOW)
  const probe = bound(options.probe, 24, 12, 256)
  const tail = String(previous || "").slice(-windowSize)
  let pending = ""
  let decided = false
  let dropped = 0
  let candidates: number[] | null = null
  let compared = 0
  let nextProbe = probe
  let divergentReplay = 0
  let rejecting = false

  const release = (output: string, repeated: number) => {
    decided = true
    dropped += repeated
    pending = ""
    candidates = null
    if (output) emit(output)
  }
  const rejectReplay = () => {
    rejecting = true
    release("", pending.length)
  }
  const releaseAtSeam = () => {
    const trimmed = trimSuffixPrefix(tail, pending)
    const matched = pending.length - trimmed.length
    // A long interior replay that rewrites what came next is a new draft,
    // not a continuation. A full match through the seam still wins.
    if (divergentReplay >= MIN_DIVERGENT_REPLAY && divergentReplay > matched) {
      rejectReplay()
    } else {
      release(trimmed, matched)
    }
  }

  const evaluate = (final: boolean) => {
    if (decided) return
    if (!tail) { release(pending, 0); return }
    if (candidates === null) {
      if (pending.length < nextProbe && !final) return
      // A short code line or punctuation alone is not enough to prove a replay.
      if (pending.length < probe || pending.slice(0, probe).trim().length < 8) {
        releaseAtSeam()
        return
      }
      const prefix = pending.slice(0, nextProbe)
      const matches: number[] = []
      for (let at = tail.indexOf(prefix); at >= 0; at = tail.indexOf(prefix, at + 1)) {
        if (at + prefix.length < tail.length) matches.push(at)
        if (matches.length > MAX_CANDIDATES) break
      }
      if (matches.length > MAX_CANDIDATES) {
        // Grow the bounded search independently of upstream chunk boundaries.
        if (prefix.length === pending.length && final) { rejectReplay(); return }
        nextProbe = Math.min(tail.length + 1, nextProbe * 2)
        evaluate(final)
        return
      }
      candidates = matches
      compared = prefix.length
    }
    // Only compare new characters, but record the length matched before a
    // mismatch, even if the provider delivered the entire answer at once.
    if (pending.length > compared) {
      const length = pending.length
      candidates = candidates.filter(at => {
        const end = Math.min(length, tail.length - at)
        let i = compared
        while (i < end && pending[i] === tail[at + i]) i++
        if (i < end) divergentReplay = Math.max(divergentReplay, i)
        return i === length && i < tail.length - at
      })
      compared = length
    }
    if (!candidates.length) { releaseAtSeam(); return }
    // An entire continuation that only repeated an interior portion made no
    // progress. The engine retains its incomplete status and can try another lane.
    if (final) rejectReplay()
  }

  return {
    push(chunk: string) {
      if (!chunk) return
      if (rejecting) { dropped += chunk.length; return }
      if (decided) { emit(chunk); return }
      pending += chunk
      evaluate(false)
    },
    end() {
      if (!decided) evaluate(true)
    },
    get dropped() { return dropped },
  }
}

/** A fence line that opens a block: ``` or ~~~ with a language. A bare ``` may be a closing fence and is kept. */
const OPENING_FENCE = /^[ \t]*(?:```|~~~)[ \t]*[\w.+#-]+[^\n`]*\n/u
/** A short lead-in a model writes before re-opening its code («Продолжение кода:», "Here is the rest:"). */
const LEAD_IN = /^[ \t]*(?:[*_#>]+[ \t]*)?[^\n`]{0,120}?(?:продолж|дальше|остав|остальн|оконч|continu|rest\b|remaining|here\b|жалғас)[^\n`]{0,80}\n+/iu

/**
 * A code answer that stopped inside a code block is continued *inside* that
 * block. Models often start the continuation with a new «```html» anyway,
 * sometimes after a line like «Продолжение:». In Markdown that line is not a
 * fence (a closing fence has no language) — it lands in the code as text and
 * the block can never be closed: every later fence flips the count, and the
 * engine keeps asking for more until it runs out of attempts. That happened to
 * a game in the chat. The re-opening line (and its lead-in) is dropped here,
 * before the overlap filter sees the text.
 */
export function createReopenedFenceFilter(insideOpenBlock: boolean, emit: (chunk: string) => void) {
  let pending = ""
  let decided = !insideOpenBlock
  let dropped = 0
  const decide = (final: boolean) => {
    if (decided) return
    const start = pending.replace(/^\s+/u, "")
    const lead = LEAD_IN.exec(start)
    const afterLead = lead ? start.slice(lead[0].length) : start
    const fence = OPENING_FENCE.exec(afterLead)
    if (fence) {
      decided = true
      const rest = afterLead.slice(fence[0].length)
      dropped += pending.length - rest.length
      pending = ""
      if (rest) emit(rest)
      return
    }
    // Enough has arrived to know there is no re-opened fence in the first lines.
    const settled = /\n[^\n]*\n/u.test(afterLead) || afterLead.length > 260 || (!lead && /\S/u.test(afterLead) && !/^[ \t]*(?:`{1,3}|~{1,3})?[ \t]*[\w.+#-]*$/u.test(afterLead.split("\n")[0]))
    if (settled || final) {
      decided = true
      const out = pending
      pending = ""
      if (out) emit(out)
    }
  }
  return {
    push(chunk: string) {
      if (!chunk) return
      if (decided) { emit(chunk); return }
      pending += chunk
      decide(false)
    },
    end() {
      if (!decided) decide(true)
    },
    get dropped() { return dropped },
  }
}
