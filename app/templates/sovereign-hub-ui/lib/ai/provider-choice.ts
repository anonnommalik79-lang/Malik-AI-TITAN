/** Providers can interleave indexed candidates across frames. Only the primary candidate belongs in the chat. */
export function primaryProviderChoice<T extends { index?: number | string }>(choices: readonly T[] | undefined): T | undefined {
  if (!Array.isArray(choices)) return
  const primary = choices.filter(candidate => candidate?.index === 0 || candidate?.index === "0")
  if (primary.length > 1 || primary.length === 0 && choices.length > 1 && choices.some(candidate => candidate?.index == null)) {
    throw new Error("Ambiguous provider completion choices")
  }
  return primary[0] || (choices.length === 1 && choices[0]?.index == null ? choices[0] : undefined)
}

/** The standardized streaming envelope carries one stable ID for the entire completion. */
export function providerCompletionId(event: { object?: unknown; id?: unknown }) {
  return event?.object === "chat.completion.chunk" && typeof event.id === "string" && event.id.length <= 160 ? event.id : undefined
}
