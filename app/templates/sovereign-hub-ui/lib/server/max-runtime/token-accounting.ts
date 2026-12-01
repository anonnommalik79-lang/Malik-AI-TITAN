// Output token accounting; extracted unchanged.
export function estimateTokens(text: string) {
  return Math.ceil(String(text || "").length / 3.2)
}

/** Provider counts include discarded repetitions; deduplication cannot give
 * free output credit back. Fall back only when usage was not supplied. */
export function generatedOutputTokens(usage: unknown, text: string) {
  if (usage && typeof usage === "object") {
    const value = usage as Record<string, unknown>
    for (const key of ["completion_tokens", "output_tokens", "candidatesTokenCount"]) {
      const count = value[key]
      if (typeof count === "number" && Number.isFinite(count) && count > 0) return Math.ceil(count)
    }
  }
  return estimateTokens(text)
}

