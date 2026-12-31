// Exercise the generated and republished Site Forge page under its real response
// headers. The planner is a fixture; no account, remote photo or model is used.
import assert from "node:assert/strict"
import { before, after, test } from "node:test"
import { createRequire } from "node:module"
import { workTestLoader } from "./work-test-loader.mjs"

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.MALIK_QA_PLAYWRIGHT_PATH || "playwright")
const load = workTestLoader()
const { forgeSite } = load("lib/sites/forge/index.ts")
const { fallbackPlan } = load("lib/sites/forge/plan.ts")
const { preparePublishedSite, publishedSiteHeaders } = load("lib/sites/forge/publish.ts")
const prompt = "Create a website for a restaurant called Night Kitchen"
const shifts = [
  { label: "Fri–Mon", open: "22:00", close: "02:00" },
  { label: "Sat", open: "11:00", close: "13:00" },
  { label: "Wed", open: "18:00", close: "00:00" },
  { label: "Thu", open: "00:00", close: "24:00" },
]
const url = "https://forge.test/site/SHIFTFIXTURE"
let browser, html
async function generate(shifts) {
  const plan = fallbackPlan(prompt)
  plan.contacts.hours = shifts
  const site = await forgeSite({ prompt, model: async () => JSON.stringify(plan) })
  const published = preparePublishedSite(site.html)
  assert.equal(published.ok, true)
  return published.html
}
before(async () => {
  html = await generate(shifts)
  browser = await chromium.launch(process.env.MALIK_QA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.MALIK_QA_CHROMIUM_EXECUTABLE, args: ["--no-sandbox"] } : {})
})
after(async () => { await browser?.close() })

async function visit(t, now, phone = false, site = html) {
  const ctx = await browser.newContext({ timezoneId: "UTC", viewport: { width: phone ? 390 : 1366, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone })
  t.after(() => ctx.close())
  await ctx.route("**/*", route => route.request().url() === url ? route.fulfill({ headers: publishedSiteHeaders(), body: site }) : route.abort())
  const page = await ctx.newPage()
  await page.clock.setFixedTime(new Date(now))
  await page.goto(url)
  await page.locator("html[data-ready=true]").waitFor()
  return page
}
const status = page => page.locator("[data-open-status]").first()
async function slots(page, date, phone = false) {
  if (phone) await page.locator("[data-menu-toggle]").click()
  await page.locator((phone ? "#mnav" : ".nav") + ' [data-nav="booking"]').click()
  await page.locator("#b-date").fill(date)
  return page.locator("#b-time option").evaluateAll(nodes => nodes.map(n => n.value).filter(Boolean))
}

test("Fri–Mon overnight: open Saturday evening, including slots whose end is after midnight", async t => {
  const page = await visit(t, "2030-01-05T22:05:00Z")
  assert.equal(await status(page).getAttribute("data-open"), "true")
  assert.match(await status(page).textContent(), /02:00/)
  assert.deepEqual(await slots(page, "2030-01-05"), ["23:00", "23:30"])
})
test("after midnight: only valid carry-over slots for that calendar date; mobile booking retains date", async t => {
  const page = await visit(t, "2030-01-06T00:05:00Z", true)
  assert.equal(await status(page).getAttribute("data-open"), "true")
  const values = await slots(page, "2030-01-06", true)
  assert.deepEqual(values, ["01:00", "22:00", "22:30", "23:00", "23:30"])
  await page.locator('[data-slot="01:00"]').tap()
  await page.locator("#b-name").fill("Alex")
  await page.locator("#b-phone").fill("1234567890")
  await page.locator("[data-booking] button[type=submit]").tap()
  assert.match(await page.locator("[data-booking-text]").innerText(), /2030-01-06 01:00/)
})
test("split hours: lunch and evening have separate slots; break reports the next opening today", async t => {
  const page = await visit(t, "2030-01-05T14:00:00Z")
  assert.equal(await status(page).getAttribute("data-open"), "false")
  assert.match(await status(page).textContent(), /22:00/)
  assert.deepEqual(await slots(page, "2030-01-12"), ["00:00","00:30","01:00","11:00","11:30","12:00","22:00","22:30","23:00","23:30"])
})
test("closing at midnight does not assert a shop is open 24 hours", async t => {
  const page = await visit(t, "2030-01-02T19:00:00Z")
  assert.equal(await status(page).getAttribute("data-open"), "true")
  assert.match(await status(page).textContent(), /00:00/)
})
test("an actual midnight-to-midnight day still reports 24 hours", async t => {
  const page = await visit(t, "2030-01-03T11:00:00Z")
  assert.equal(await status(page).getAttribute("data-open"), "true")
  assert.match(await status(page).textContent(), /24 hours/)
})

test("overlapping plus adjacent shifts expose the true closing time and allow bookings across the seam", async t => {
  const site = await generate([
    { label: "Fri", open: "09:00", close: "11:00" },
    { label: "Fri", open: "10:45", close: "13:00" },
    { label: "Fri", open: "13:00", close: "14:00" },
  ])
  const page = await visit(t, "2030-01-04T09:05:00Z", false, site)
  assert.match(await status(page).textContent(), /14:00/)
  assert.deepEqual(await slots(page, "2030-01-04"), ["10:00","10:30","11:00","11:30","12:00","12:30","13:00"])
})

test("a booking made just before midnight respects the lead time on the next calendar date", async t => {
  const page = await visit(t, "2030-01-05T23:50:00Z")
  assert.deepEqual(await slots(page, "2030-01-06"), ["00:30","01:00","22:00","22:30","23:00","23:30"])
})
