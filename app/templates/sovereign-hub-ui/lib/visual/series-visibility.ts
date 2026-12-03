/** A chart restores only filters belonging to the active period. */
export function resolveHiddenSeries(names: readonly string[], persisted: readonly string[]): string[] {
  const known = [...new Set(names)]
  const saved = new Set(persisted)
  const hidden = known.filter(name => saved.has(name))
  return hidden.length < known.length ? hidden : []
}

/** A toggle must name an existing series and leave at least one visible. */
export function toggleHiddenSeries(names: readonly string[], persisted: readonly string[], name: string): string[] | null {
  if (!names.includes(name)) return null
  const hidden = resolveHiddenSeries(names, persisted)
  if (hidden.includes(name)) return hidden.filter(item => item !== name)
  if (new Set(names).size - hidden.length <= 1) return null
  return [...hidden, name]
}
