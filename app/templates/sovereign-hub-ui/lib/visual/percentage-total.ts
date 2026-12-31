/** Share units recognized in Malik's Russian, Kazakh and English compositions. */
export function isPercentageUnit(unit: string | undefined): boolean {
  return /^(?:%|percent(?:age)?s?|процент(?:а|ов|ы)?|пайыз)$/iu.test(unit?.trim() || "")
}

/** Pie sectors represent a single whole. Allow small percentage rounding only. */
export function completePercentageTotal(total: number): boolean {
  return Number.isFinite(total) && Math.abs(total - 100) <= 0.5
}
