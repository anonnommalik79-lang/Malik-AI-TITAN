// Offline tests for the real map parser, restored block points and viewport.
import test from "node:test"
import assert from "node:assert/strict"
import { workTestLoader } from "./work-test-loader.mjs"
const { parseCoordinateMap, projectCoordinateMap, validateCoordinateMapPoints } = workTestLoader()("lib/generative-ui/coordinate-map.ts")

const close = (a, b, tolerance = 1e-7) => assert(Math.abs(a - b) <= tolerance, `${a} not close to ${b}`)
const point = (label, lat, lon) => ({ label, lat, lon })

test("labelled WGS84 rows preserve source data and input ordering", () => {
  assert.deepEqual(parseCoordinateMap("- Алматы: 43.2389, 76.8897\r\n\r\n* Астана: 51.1694, 71.4491\r\n• A Coruña: +43.3623, −8.4115"), [
    point("Алматы", 43.2389, 76.8897), point("Астана", 51.1694, 71.4491), point("A Coruña", 43.3623, -8.4115),
  ])
  assert.deepEqual(parseCoordinateMap("North Pole: 90, 180\nSouth Pole: -90, -180\nQ: .5, -.125\nEquator: -0, 0"), [
    point("North Pole", 90, 180), point("South Pole", -90, -180), point("Q", 0.5, -0.125), point("Equator", 0, 0),
  ])
})

for (const [description, input] of Object.entries({
  "heading plus coordinates is not a pure data block": "Show me a map:\nAlmaty: 43, 76",
  "unlabeled pair": "43.2389, 76.8897",
  "unknown place-only request": "Алматы",
  "not a coordinate": "Алматы: somewhere",
  "latitude overflow": "A: 90.00000001, 76",
  "longitude overflow": "A: 45, -180.00000001",
  "not finite": "A: 45, NaN",
  "no arbitrary expressions": "A: 45, 1+3",
  "bounded numeric precision": "A: 45.238900001, 76.8897",
  "no exponent syntax": "A: 4e1, 5e1",
  "no ambiguous locale delimiters": "A: 43,2389, 76,8897",
  "no unlabeled column three": "A: 43, 76, 1",
  "no Markdown links": "[Open me](https://example.com): 43, 76",
  "no markup": "<img src='x'>: 43, 76",
  "no URLs in labels": "https://example.com: 43, 76",
  "no obvious naked-domain labels": "example.com/entry: 43, 76",
  "no bidi controls": "Map‮: 43, 76",
  "no zero-width changes": "Alm​aty: 43, 76",
  "no full-width URL smuggling": "www．example．com: 43, 76",
  "no quote or fenced pasted input": "> Point: 43, 76",
  "no overlong labels": `${"A".repeat(65)}: 43, 76`,
  "a bad row cannot be silently dropped": "Valid: 43, 76\nInvalid: 43, 201",
  "conflicting duplicate labels": "Place: 43, 76\nPLACE: 43, 77",
  "point budget": Array.from({ length: 25 }, (_, at) => `Point ${at}: 0,0`).join("\n"),
})) {
  test(description, () => assert.equal(parseCoordinateMap(input), null))
}

test("repeat labels are canonicalized, distinct labels can share coordinates", () => {
  assert.deepEqual(parseCoordinateMap("A  Ridge: 5, 180\nＡ Ridge: 5, -180\nOther: 5, 180"),
    [point("A Ridge", 5, 180), point("Other", 5, 180)])
})

test("restoring JSON does not bypass coordinates or label checks", () => {
  for (const invalid of [[], {}, [null], [point("Empty", Infinity, 1)], [point("Bad", 1, NaN)],
    [point("Text coordinate", "45", 76)], [point("Too far", 0, 181)], [point("top\npop", 55, 66)]]) {
    assert.equal(validateCoordinateMapPoints(invalid), null)
  }
  const checked = validateCoordinateMapPoints(JSON.parse(JSON.stringify([{ ...point("Label", 10, 20), x: 200, html: "unused" }])))
  assert.deepEqual(checked, [point("Label", 10, 20)])
})

test("single / repeated geographic locations are finite and centred", () => {
  for (const points of [[point("A", 90, 180)], [point("A", 90, 180), point("B", 90, -180)]]) {
    const projected = projectCoordinateMap(points, 320, 240)
    assert.equal(projected.longitudeSpan, 0)
    assert.deepEqual(projected.center, { lat: 90, lon: 180 })
    assert(projected.points.every(item => item.x === 160 && item.y === 120))
  }
})

test("the short longitude arc spans across the antimeridian, not around the world", () => {
  const map = projectCoordinateMap([point("West side", -16, 178.5), point("East side", -17, -179.5)], 400, 240)
  close(map.longitudeSpan, 2)
  close(map.center.lon, 179.5)
  assert.equal(map.crossesAntimeridian, true)
  assert(map.points[0].x < map.points[1].x)
  assert(map.points[0].y < map.points[1].y)
  assert.deepEqual(map.points.map(({ label, lat, lon }) => ({ label, lat, lon })), [point("West side", -16, 178.5), point("East side", -17, -179.5)])
})

test("crossing the Greenwich meridian does not indicate an antimeridian crossing", () => {
  const projected = projectCoordinateMap([point("West", 0, -1.5), point("East", 0, 1.5)], 320, 240)
  close(projected.longitudeSpan, 3)
  close(projected.center.lon, 0)
  assert.equal(projected.crossesAntimeridian, false)
})

test("combined latitude and longitude fit with padding and zoom about a stable centre", () => {
  const points = [point("A", -10, 20), point("B", 13, 21), point("C", 5, 44)]
  for (const [width, height] of [[320, 205], [375, 250], [390, 260], [430, 300], [1440, 700]]) {
    const padding = 24
    const map = projectCoordinateMap(points, width, height, { padding })
    const zoomed = projectCoordinateMap(points, width, height, { padding, zoom: 2.5 })
    assert.deepEqual(zoomed.center, map.center)
    for (let at = 0; at < points.length; at++) {
      const { x, y } = map.points[at], expanded = zoomed.points[at]
      assert(x >= padding - 1e-6 && x <= width - padding + 1e-6)
      assert(y >= padding - 1e-6 && y <= height - padding + 1e-6)
      close(expanded.x - width / 2, (x - width / 2) * 2.5)
      close(expanded.y - height / 2, (y - height / 2) * 2.5)
    }
  }
})

test("invalid viewport size, padding and zoom fail closed", () => {
  const points = [point("A", 0, 0)]
  for (const options of [{ zoom: NaN }, { zoom: 10 }, { zoom: 0 }, { padding: Infinity }, { padding: 160 }, { padding: -1 }]) {
    assert.equal(projectCoordinateMap(points, 320, 240, options), null)
  }
  for (const size of [[0, 100], [Infinity, 320], [320, 5000]]) assert.equal(projectCoordinateMap(points, ...size), null)
  assert.equal(projectCoordinateMap([], 320, 240), null)
})
