/** Deterministic Newtonian two-body calculations. No provider or generated-code execution. */
export function circularOrbitAfterMassChange(factor: number, radiusAu = 1, originalMassSolar = 1) {
  if (![factor, radiusAu, originalMassSolar].every(n => Number.isFinite(n) && n > 0)) throw new RangeError("Positive finite inputs required")
  const speedKmS = 29.7846918 * Math.sqrt(originalMassSolar / radiusAu)
  const newCircularKmS = speedKmS * Math.sqrt(factor)
  const eccentricity = Math.abs(1 / factor - 1)
  const semilatusAu = radiusAu / factor
  if (factor <= 0.5) return { orbit: factor === 0.5 ? "parabolic" : "hyperbolic", speedKmS, newCircularKmS, eccentricity, perihelionAu: radiusAu, semimajorAu: null, aphelionAu: null, periodDays: null }
  const semimajorAu = radiusAu * factor / (2 * factor - 1)
  const perihelionAu = semilatusAu / (1 + eccentricity)
  const aphelionAu = semimajorAu * (1 + eccentricity)
  const periodDays = 365.2568983 * Math.sqrt(semimajorAu ** 3 / (factor * originalMassSolar))
  return { orbit: factor === 1 ? "circular" : "elliptical", speedKmS, newCircularKmS, eccentricity, perihelionAu, semimajorAu, aphelionAu, periodDays }
}

/** Only apply the specialized calculation to clearly stated solar/terrestrial mass-change scenarios.
 * Never silently reinterpret a general astronomy prompt or a specified noncircular initial orbit. */
export function turboScientificEvidence(prompt: string): string | undefined {
  const text = prompt.normalize("NFKC").replace(/ё/giu, "е")
  if (!/(?:солнц\p{L}*|\bsun\b)/iu.test(text) || !/(?:земл\p{L}*|\bearth\b)/iu.test(text) ||
      !/(?:масс\p{L}*|\bmass\b)/iu.test(text) ||
      !/(?:внезап|мгнов|резко|sudden|instant)/iu.test(text) ||
      /(?:некругов|эллиптическ\p{L}*\s+начальн|non.?circular|initial eccentricity|импульс|thrust)/iu.test(text)) return
  const increase = /(?:увелич\p{L}*|станет|возраст\p{L}*|выраст\p{L}*|increas\p{L}*|becomes?)\s+(?:в\s+)?(\d+(?:[.,]\d+)?)\s*(?:раз\p{L}*|times|x|×)(?:\s+массивнее)?/iu.exec(text)
  const decrease = /(?:уменьш\p{L}*|сниз\p{L}*|decreas\p{L}*)\s+(?:в\s+|by\s+a\s+factor\s+of\s+)?(\d+(?:[.,]\d+)?)\s*(?:раз\p{L}*|times|x|×)/iu.exec(text)
  if (Boolean(increase) === Boolean(decrease)) return
  const multiplier = Number((increase || decrease)![1].replace(",", "."))
  const factor = decrease ? 1 / multiplier : multiplier
  if (!Number.isFinite(factor) || factor < 0.0001 || factor > 10000) return
  const result = circularOrbitAfterMassChange(factor)
  return [
    "DETERMINISTIC PHYSICS RECEIPT — circular initial Earth orbit at 1 AU, point-mass Sun, instantaneous symmetric change after it reaches the Earth; no velocity impulse.",
    "This is an idealized Newtonian calculation, not a prediction of stellar structure or immediate heating. State these assumptions explicitly.",
    JSON.stringify({ centralMassFactor:factor, ...result }),
    "Specific orbital energy is v^2/2 - G*M_new/r. Initial speed is unchanged; circular speed is NOT the actual instantaneous speed.",
    "At fixed distance and albedo, equilibrium temperature scales as luminosity^(1/4); no luminosity or instantaneous temperature follows from mass change alone.",
    "Use these checked values in the answer. Label any extra stellar or atmospheric assumptions. Do not claim a simulation was run.",
  ].join("\n")
}
