import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { ChatSseDecoder, ChatTextBuffer, parseChatSseFrame } from "../lib/ai/chat-stream-contract.ts"

export function assertGuestMaxSmoke(bytes, nonce) {
  if (!/^MALIKQA[0-9A-F]{12}$/.test(nonce)) throw new Error("Invalid smoke nonce")
  const decoder = new ChatSseDecoder()
  const text = new ChatTextBuffer()
  let done = false
  for (const frame of decoder.frames(bytes, true)) {
    const event = parseChatSseFrame(frame)
    if (!event) {
      if (/^data(?::|$)/m.test(frame)) throw new Error("Invalid SSE data in MAX smoke")
      continue
    }
    const { type, payload } = event
    if (done) throw new Error("MAX emitted an event after completion")
    if (type === "error" || payload.ok === false || payload.success === false) throw new Error("MAX smoke stream reported failure")
    if (type === "content") text.apply(payload)
    if (type !== "done") continue
    if (payload.selectedModelId !== "malik-max") throw new Error("Unexpected selected Malik model")
    if (payload.incomplete || payload.modelFallback) throw new Error("MAX smoke returned an incomplete or fallback answer")
    if (typeof payload.provider !== "string" || !payload.provider.trim() || /^(?:local(?:-|$)|malik-identity-core$)/i.test(payload.provider)) {
      throw new Error("MAX smoke did not report a model provider")
    }
    if (text.complete(payload).trim() !== nonce) throw new Error("MAX did not return the expected verification token")
    done = true
  }
  if (!done) throw new Error("MAX smoke stream ended without completion")
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    assertGuestMaxSmoke(readFileSync(process.argv[2]), process.argv[3])
    console.log("Guest MalikLLM MAX returned the exact token in a completed SSE stream.")
  } catch (error) {
    // Never print the HTTP body, guest session, or model output into CI logs.
    console.error(error instanceof Error ? error.message : "MAX smoke validation failed")
    process.exitCode = 1
  }
}
