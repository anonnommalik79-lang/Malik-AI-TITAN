/** Shared wire contract for the existing chat stream, history and audit.
 * No provider calls, persistent state or execution of model-generated code.
 */
export const MAX_CHAT_RESULT_CHARS = 1_500_000
// JSON may encode a single UTF-16 code unit as six characters. Bound a
// malformed/unterminated frame without rejecting a valid maximum-size answer.
export const MAX_CHAT_SSE_FRAME_CHARS = MAX_CHAT_RESULT_CHARS * 6 + 64 * 1024

/**
 * The reason the explicit Stop aborts a chat request with. A fetch aborted
 * with a reason errors its body with that very value, so every layer between
 * the network and the chat can tell the person's Stop from a dropped line.
 */
export const CHAT_STOPPED_BY_USER = "Malik AI stopped by user"

export function isChatStoppedByUser(error: unknown) {
  return error === CHAT_STOPPED_BY_USER || (error instanceof Error && error.message === CHAT_STOPPED_BY_USER)
}

export type ChatSseEvent = { type: string; payload: Record<string, unknown> }

export function parseChatSseFrame(frame: string): ChatSseEvent | null {
  if (frame.length > MAX_CHAT_SSE_FRAME_CHARS) throw new Error("Chat stream frame exceeds the safe size limit")
  let event = ""
  const data: string[] = []
  for (const line of frame.split(/\r?\n/)) {
    const separator = line.indexOf(":")
    const field = separator < 0 ? line : line.slice(0, separator)
    const raw = separator < 0 ? "" : line.slice(separator + 1)
    const value = raw.startsWith(" ") ? raw.slice(1) : raw
    if (field === "event") event = value
    else if (field === "data") data.push(value)
  }
  if (!data.length) return null
  let payload: unknown
  try { payload = JSON.parse(data.join("\n")) } catch { return null }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const fields = payload as Record<string, unknown>
  const type = typeof fields.type === "string" && fields.type ? fields.type : event || "message"
  return { type, payload: fields }
}

/** Explicit modes avoid mistaking a repeated delta for a cumulative snapshot.
 * Older streams retain their existing cumulative/delta compatibility.
 */
export function mergeChatStreamText(previous: string, next: string, mode?: unknown): string {
  let content: string
  if (mode === "delta") content = previous + next
  else if (mode === "snapshot") {
    if (previous && !next.startsWith(previous)) {
      if (previous.startsWith(next)) return previous // older snapshot, never shrink
      throw new Error("Chat stream snapshot does not match received text")
    }
    content = next
  } else content = next.startsWith(previous) ? next : previous + next
  if (content.length > MAX_CHAT_RESULT_CHARS) throw new Error("Chat answer exceeds the safe size limit; received text was retained")
  return content
}

export function chatCompletionError(payload: Record<string, unknown>): string {
  if (payload.ok !== false && payload.success !== false) return ""
  const detail = payload.error && typeof payload.error === "object"
    ? (payload.error as Record<string, unknown>).message : payload.error
  return String(payload.message || detail || "Stream reported an unsuccessful answer").slice(0, 4000)
}

/** Incremental SSE framing. CR, LF and CRLF are legal, even across byte reads.
 * UTF-8 is decoded once; a malformed/truncated code point fails closed.
 */
export class ChatSseDecoder {
  private decoder = new TextDecoder("utf-8", { fatal: true })
  private pending = ""
  private trailingNewline = false
  private cr = false

  private append(chunk: string, delimiterMayFollow = false) {
    // One trailing newline can still become half a frame delimiter.
    const bound = MAX_CHAT_SSE_FRAME_CHARS + Number(delimiterMayFollow && chunk.endsWith("\n"))
    if (this.pending.length + chunk.length > bound) {
      throw new Error("Chat stream frame exceeds the safe size limit")
    }
    this.pending += chunk
  }

  private frameText(text: string): string | undefined {
    if (!text) return
    if (this.trailingNewline && text === "\n") {
      const frame = this.pending.slice(0, -1)
      this.pending = ""
      this.trailingNewline = false
      return frame
    }
    this.append(text, true)
    this.trailingNewline = text.endsWith("\n")
  }

  /**
   * Read complete frames before decoding any later, possibly broken line.
   * TCP may coalesce independent events into one read: a bad tail must
   * not discard a valid answer prefix merely because both bytes arrived
   * in the same packet. Invalid UTF-8 still stops the stream immediately.
   */
  *frames(bytes?: Uint8Array, done = false): Generator<string> {
    if (bytes?.length) {
      let start = 0
      for (let end = 0; end < bytes.length; end++) {
        const ending = bytes[end]
        if (ending !== 10 && ending !== 13) continue
        // A preceding CR already ended the line; a following LF is the
        // second byte of CRLF, including when the pair spans two reads.
        if (this.cr && ending === 10 && end === start) {
          this.cr = false
          start = end + 1
          continue
        }
        // ASCII CR/LF cannot occur inside a valid multibyte UTF-8 character.
        const line = this.decoder.decode(bytes.subarray(start, end + 1), { stream: true })
        this.cr = ending === 13
        start = end + 1
        const frame = this.frameText(this.cr ? line.slice(0, -1) + "\n" : line)
        if (frame !== undefined) yield frame
      }
      if (start < bytes.length) {
        this.cr = false
        this.frameText(this.decoder.decode(bytes.subarray(start), { stream: !done }))
      } else if (done) {
        this.frameText(this.decoder.decode())
      }
    } else if (done) {
      this.frameText(this.decoder.decode())
    }
    if (done) {
      if (this.pending.length > MAX_CHAT_SSE_FRAME_CHARS) throw new Error("Chat stream frame exceeds the safe size limit")
      const final = this.pending
      this.pending = ""
      this.trailingNewline = false
      this.cr = false
      if (final.trim()) yield final
    }
  }

  /** Eager convenience for callers that need a complete packet snapshot. */
  push(bytes?: Uint8Array, done = false): string[] {
    return [...this.frames(bytes, done)]
  }
}

export function sseFrameData(frame: string): string | null {
  const lines = frame.split(/\r\n|\r|\n/).filter(line => line === "data" || line.startsWith("data:"))
  return lines.length ? lines.map(line => line.slice(5).replace(/^ /, "")).join("\n") : null
}

/** The canonical text ledger: one generation, ordered UTF-16 offsets.
 * Repeated legitimate deltas have different offsets. A replay has the same
 * offset and identical bytes. Never guess an overlap or splice conflicting text.
 * Legacy streams without offsets retain the previous explicit-mode contract.
 */
export class ChatTextBuffer {
  content = ""
  private generation = ""
  private stream = ""
  private lastSequence = 0
  private finished = false
  private ordered = false

  private identify(payload: Record<string, unknown>) {
    if (payload.generationId !== undefined) {
      const id = payload.generationId
      if (typeof id !== "string" || !id || id.length > 128) throw new Error("Invalid chat generation identity")
      if (this.generation && id !== this.generation) throw new Error("Chat stream generation mismatch")
      this.generation = id
    }
    if (payload.streamId !== undefined) {
      const id = payload.streamId
      if (typeof id !== "string" || !id || id.length > 128 || !payload.generationId) throw new Error("Invalid chat stream identity")
      if (this.stream && id !== this.stream) throw new Error("Chat stream identity mismatch")
      this.stream = id
    }
  }

  private acceptSequence(payload: Record<string, unknown>) {
    if (payload.sequence === undefined) return
    const sequence = payload.sequence
    if (!payload.streamId || typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence <= this.lastSequence) {
      throw new Error("Invalid chat event sequence")
    }
    this.lastSequence = sequence
  }

  apply(payload: Record<string, unknown>): boolean {
    this.identify(payload)
    if (this.finished) return false
    const next = payload.content ?? payload.text
    if (typeof next !== "string" || !next) return false
    const old = this.content
    if (this.ordered && payload.contentMode !== "snapshot" && (payload.offset === undefined || payload.generationId === undefined)) throw new Error("Chat ordered stream lost its identity or offset")
    if (payload.offset !== undefined) {
      if (payload.generationId === undefined) throw new Error("Chat ordered stream requires generation identity")
      this.ordered = true
      const offset = payload.offset
      if (payload.contentMode !== "delta" || typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid chat stream offset")
      if (offset < old.length) {
        if (offset + next.length <= old.length && old.slice(offset, offset + next.length) === next) return false
        throw new Error("Chat stream replay conflicts with received text")
      }
      if (offset !== old.length) throw new Error("Chat stream gap: received text was retained")
    }
    this.acceptSequence(payload)
    this.content = mergeChatStreamText(old, next, payload.contentMode)
    return this.content !== old
  }

  complete(payload: Record<string, unknown>): string {
    this.identify(payload)
    if (this.finished) return this.content
    const error = chatCompletionError(payload)
    if (error) throw new Error(error)
    this.acceptSequence(payload)
    const final = payload.finalContent
    if (typeof final === "string" && final.trim()) {
      if (final.length > MAX_CHAT_RESULT_CHARS) throw new Error("Chat final answer exceeds the safe size limit")
      this.content = final
    } else if (typeof payload.content === "string") {
      this.content = mergeChatStreamText(this.content, payload.content, "snapshot")
    }
    if (!this.content.trim()) throw new Error("Chat stream completed without an answer")
    this.finished = true
    return this.content
  }
}

/** Provider adapters may carry a full message, not a delta. Convert it once
 * before reasoning filtering or publishing tokens. A divergent snapshot is
 * an interruption, not permission to concatenate two different answers.
 */
export function providerTextDelta(previous: string, next: string, mode: "delta" | "snapshot" = "delta") {
  const content = mergeChatStreamText(previous, next, mode)
  return { content, delta: content.slice(previous.length) }
}

/** Shared incremental reasoning filter. */
export class ThinkFilter {
  private buffer = ""
  private inside: string | null = null

  push(text: string) {
    this.buffer += text
    let out = ""
    while (this.buffer) {
      if (this.inside) {
        const close = `</${this.inside}>`
        const end = this.buffer.toLowerCase().indexOf(close)
        if (end === -1) {
          this.buffer = this.buffer.slice(-(close.length - 1))
          return out
        }
        this.buffer = this.buffer.slice(end + close.length)
        this.inside = null
        continue
      }
      const open = this.buffer.match(/<(think|reasoning)>/i)
      if (open && open.index !== undefined) {
        out += this.buffer.slice(0, open.index)
        this.inside = open[1].toLowerCase()
        this.buffer = this.buffer.slice(open.index + open[0].length)
        continue
      }
      const lt = this.buffer.lastIndexOf("<")
      const tail = lt === -1 ? "" : this.buffer.slice(lt)
      if (tail && tail.length < 12 && /^<(?:t(?:h(?:i(?:n(?:k)?)?)?)?|r(?:e(?:a(?:s(?:o(?:n(?:i(?:n(?:g)?)?)?)?)?)?)?)?)?$/i.test(tail)) {
        out += this.buffer.slice(0, lt)
        this.buffer = tail
        return out
      }
      out += this.buffer
      this.buffer = ""
    }
    return out
  }

  flush() {
    const rest = this.inside ? "" : this.buffer
    this.buffer = ""
    return rest
  }
}
