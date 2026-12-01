// Shared response transport; extracted from the stream route without protocol changes.
/**
 * dashboard.tsx still contains a legacy artifact extractor that recognizes only
 * LF-terminated ``` fences and removes them from normal chat/code replies after
 * the answer finishes. The chat renderer already normalizes CR back to LF before
 * parsing Markdown, so using CR on fence lines is a lossless transport guard:
 * the dashboard leaves the code alone and MalikMarkdown renders the same block.
 */
export function protectChatCodeFences(content: string) {
  const text = content || "MALIK AI: empty response prevented."
  return text.replace(/```([a-zA-Z0-9_+-]*)[ \t]*\n/g, "```$1\r")
}

export function createStreamingFenceProtector() {
  let pending = ""
  return (chunk = "", flush = false) => {
    pending += chunk
    let out = ""
    while (pending) {
      const fence = pending.indexOf("```")
      if (fence < 0) {
        if (flush) {
          out += pending
          pending = ""
        } else {
          const keep = Math.min(2, pending.length)
          out += pending.slice(0, pending.length - keep)
          pending = pending.slice(pending.length - keep)
        }
        break
      }
      if (fence > 0) {
        out += pending.slice(0, fence)
        pending = pending.slice(fence)
      }
      const newline = pending.indexOf("\n")
      if (newline < 0) {
        if (flush) {
          out += pending
          pending = ""
        }
        break
      }
      const header = pending.slice(0, newline)
      if (/^```[a-zA-Z0-9_+-]*[ \t]*$/.test(header)) {
        out += header.replace(/[ \t]+$/, "") + "\r"
      } else {
        out += pending.slice(0, newline + 1)
      }
      pending = pending.slice(newline + 1)
    }
    return out
  }
}

export function textResponse(content: string) {
  return new Response(protectChatCodeFences(content), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-malik-router": "malik-max-router",
    },
  })
}

export function identitySseResponse(content: string, selectedModelId?: string, provider = "malik-identity-core") {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`event: content\ndata: ${JSON.stringify({ type: "content", content, at: Date.now() })}\n\n`))
      controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({
        type: "done",
        provider,
        model: "verified-brand-profile",
        selectedModelId,
        usedWeb: false,
        sources: [],
        webSourceCount: 0,
        tookMs: 0,
        at: Date.now(),
      })}\n\n`))
      controller.close()
    },
  })

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      "x-malik-router": provider === "malik-identity-core" ? "verified-founder-identity" : provider,
    },
  })
}

