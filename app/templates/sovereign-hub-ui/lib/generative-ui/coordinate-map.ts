/** A local coordinate diagram, not a basemap or a geocoder. WGS84 lat/lon only. */
export type CoordinateMapPoint = { label: string; lat: number; lon: number }
export type CoordinateMapViewport = {
  width: number
  height: number
  center: { lat: number; lon: number }
  longitudeSpan: number
  crossesAntimeridian: boolean
  points: Array<CoordinateMapPoint & { x: number; y: number }>
}

const MAX_POINTS = 24
const MAX_INPUT = 3000
const MAX_LABEL = 64
const NUMERIC = String.raw`[+−-]?(?:\d{1,3}(?:\.\d{1,8})?|\.\d{1,8})`
const POINT_LINE = new RegExp(String.raw`^(?:[-*•][ \t]+)?([^:]+):[ \t]*(${NUMERIC})[ \t]*,[ \t]*(${NUMERIC})$`, "u")
const LABEL = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'’()–—&/_-]*$/u
const UNSAFE_LABEL = /[\p{Cc}\p{Cf}]|(?:^|\s)www\.|(?:^|\s)[\p{L}\p{N}.-]+\.(?:com|net|org|kz|ru|io)(?:\/|\s|$)/iu

function boundLabel(raw: unknown) {
  if (typeof raw !== "string" || raw.length > MAX_LABEL * 2 || UNSAFE_LABEL.test(raw)) return null
  const label = raw.normalize("NFKC").trim().replace(/\s+/gu, " ")
  return label.length > 0 && label.length <= MAX_LABEL && LABEL.test(label) && !UNSAFE_LABEL.test(label) ? label : null
}

function inRange(value: unknown, limit: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit
}

/** The same validation is used for explicit input, persisted records and projection. */
export function validateCoordinateMapPoints(value: unknown): CoordinateMapPoint[] | null {
  if (!Array.isArray(value) || !value.length || value.length > MAX_POINTS) return null
  const labels = new Map<string, CoordinateMapPoint>()
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null
    const label = boundLabel(item.label)
    if (!label || !inRange(item.lat, 90) || !inRange(item.lon, 180)) return null
    const lat = item.lat === 0 ? 0 : item.lat
    const lon = item.lon === 0 ? 0 : item.lon
    const key = label.toLowerCase()
    const prior = labels.get(key)
    if (prior) {
      // +180° and -180° are the same meridian; keep the original display label.
      if (prior.lat !== lat || (prior.lon !== lon && Math.abs(prior.lon - lon) !== 360)) return null
    } else labels.set(key, { label, lat, lon })
  }
  return [...labels.values()]
}

/** Accept only complete, labeled rows: "Almaty: 43.2389, 76.8897" (lat, lon). */
export function parseCoordinateMap(input: string): CoordinateMapPoint[] | null {
  if (typeof input !== "string" || !input.trim() || input.length > MAX_INPUT) return null
  const lines = input.split(/\r?\n/u).map(line => line.trim()).filter(Boolean)
  if (!lines.length || lines.length > MAX_POINTS) return null
  const points: CoordinateMapPoint[] = []
  for (const line of lines) {
    const match = POINT_LINE.exec(line)
    if (!match) return null
    const [, label, latitude, longitude] = match
    points.push({ label, lat: Number(latitude.replace("−", "-")), lon: Number(longitude.replace("−", "-")) })
  }
  return validateCoordinateMapPoints(points)
}

const positiveLongitude = (lon: number) => lon < 0 ? lon + 360 : lon === 360 ? 0 : lon
const signedLongitude = (lon: number) => {
  const canonical = lon % 360
  return canonical > 180 ? canonical - 360 : canonical
}

function minimalLongitudeArc(points: CoordinateMapPoint[]) {
  const sorted = points.map(p => positiveLongitude(p.lon)).sort((a, b) => a - b)
  let gap = -1
  let start = sorted[0]
  for (let index = 0; index < sorted.length; index++) {
    const next = index + 1 < sorted.length ? sorted[index + 1] : sorted[0] + 360
    if (next - sorted[index] > gap) {
      gap = next - sorted[index]
      start = sorted[(index + 1) % sorted.length]
    }
  }
  return { start, span: 360 - gap }
}

/**
 * Compact equirectangular viewport: preserve equal angular scales, not physical
 * distance. Fit across the shortest longitude arc instead of splitting
 * dateline neighbours across the panel. Zoomed markers outside are not pinned.
 */
export function projectCoordinateMap(
  points: readonly CoordinateMapPoint[],
  width: number,
  height: number,
  { padding = Math.min(32, width / 4, height / 4), zoom = 1 }: { padding?: number; zoom?: number } = {},
): CoordinateMapViewport | null {
  const checked = validateCoordinateMapPoints(points)
  if (!checked || !Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || width > 4096 || height > 4096
    || !Number.isFinite(padding) || padding < 0 || padding * 2 >= Math.min(width, height) || !Number.isFinite(zoom) || zoom < 0.5 || zoom > 8) return null
  const { start, span: longitudeSpan } = minimalLongitudeArc(checked)
  const south = Math.min(...checked.map(p => p.lat)), north = Math.max(...checked.map(p => p.lat))
  const lat = (north + south) / 2
  const midpoint = start + longitudeSpan / 2
  // Minimum fitted angular range avoids divide-by-zero; stays local enough that
  // millimetre-to-metre differences don't turn into implausibly large distances.
  const scale = zoom * Math.min((width - padding * 2) / Math.max(0.0001, longitudeSpan),
    (height - padding * 2) / Math.max(0.0001, north - south))
  const canonicalStart = start >= 180 ? start - 360 : start
  return {
    width, height, center: { lat, lon: signedLongitude(midpoint) }, longitudeSpan,
    crossesAntimeridian: canonicalStart + longitudeSpan > 180 + 1e-9,
    points: checked.map(point => {
      const positive = positiveLongitude(point.lon)
      const longitude = positive < start ? positive + 360 : positive
      return { ...point, x: width / 2 + (longitude - midpoint) * scale, y: height / 2 + (lat - point.lat) * scale }
    }),
  }
}
