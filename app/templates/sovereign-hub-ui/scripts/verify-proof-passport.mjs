// Malik Proof Passport: the status comes only from checks that ran; a stored
// «PASS» is recomputed; a game's passport is built from its real isolated run.
//
//   npm run test:proof-passport
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader({})
const { buildPassport, passportStatus, readPassport, passportMarkdown } = load("lib/proof/passport.ts")
const { buildGame } = load("lib/games/studio.ts")
const { smokeRunGame } = load("lib/games/smoke.ts")
const { gameProjectId } = load("lib/games/passport.ts")
const { fallbackGamePlan } = load("lib/games/plan.ts")
const { smokeProblems } = load("lib/games/smoke-harness.ts")
const { readGamePage } = load("lib/games/page.ts")
const { gameChatMessage, lastGame } = load("lib/games/chat.ts")
const { LOGIC_START, LOGIC_END } = load("lib/games/author.ts")

const SHOOTER = fs.readFileSync("scripts/fixtures/game-space-shooter.js", "utf8").replace(/\r\n/g, "\n")
const check = (id, status, required = true, kind = "unit") => ({ id, kind, label: id, status, required, details: [] })

test("the status is derived from the checks that ran", () => {
  assert.equal(passportStatus([]), "NOT_TESTED")
  assert.equal(passportStatus([check("a", "not_run"), check("b", "not_run", false)]), "NOT_TESTED")
  assert.equal(passportStatus([check("a", "pass"), check("b", "pass")]), "PASS")
  assert.equal(passportStatus([check("a", "pass"), check("b", "fail")]), "FAIL")
  assert.equal(passportStatus([check("a", "pass"), check("b", "not_run")]), "PARTIAL", "something required did not run")
  assert.equal(passportStatus([check("a", "pass"), check("b", "fail", false)]), "PARTIAL", "an optional check failed")
  assert.equal(passportStatus([check("a", "pass", false)]), "PARTIAL", "only optional checks ran: nothing required was proven")
  assert.equal(passportStatus([check("a", "pass"), check("b", "not_run", false)]), "PASS", "an optional check that did not run is listed, not counted")
})

test("a passport lists what nobody verified and never dates a test that did not run", () => {
  const none = buildPassport({ projectId: "p", kind: "project", title: "T", checks: [check("build", "not_run")], blindSpots: ["visual design"] })
  assert.equal(none.status, "NOT_TESTED")
  assert.equal(none.testedAt, null)
  assert.deepEqual(none.commands, [])
  assert.deepEqual(none.untested, ["build", "visual design"])
  const ran = buildPassport({ projectId: "p", kind: "project", title: "T", checks: [{ ...check("unit", "pass"), command: "node --test" }, check("browser", "not_run")], now: new Date("2026-10-24T10:00:00Z") })
  assert.equal(ran.status, "PARTIAL")
  assert.equal(ran.testedAt, "2026-10-24T10:00:00.000Z")
  assert.deepEqual(ran.commands, ["node --test"])
  assert.equal(ran.checks[1].ranAt, undefined, "a check that did not run has no run time")
})

test("a stored passport cannot claim PASS its checks do not support", () => {
  const passport = buildPassport({ projectId: "p", kind: "project", title: "T", checks: [check("unit", "fail")] })
  const tampered = JSON.stringify({ ...passport, status: "PASS" })
  assert.equal(readPassport(tampered).status, "FAIL")
  assert.equal(readPassport("{not json"), null)
  assert.equal(readPassport({ version: "other", checks: [] }), null)
})

test("the chat section says the status, the checks and what was not verified", () => {
  const passport = buildPassport({ projectId: "game-x-1", kind: "game", title: "X", checks: [{ ...check("Синтаксис", "pass"), kind: "static" }, { ...check("Браузер", "not_run"), kind: "browser" }], now: new Date("2026-10-24T10:00:00Z") })
  const text = passportMarkdown(passport, "ru")
  assert.match(text, /^\*\*Паспорт проверок\*\* · `PARTIAL`/)
  assert.match(text, /Проверки запускались: 2026-10-24 10:00 UTC/)
  assert.match(text, /\| Синтаксис \| статическая \| ✅ пройдена/)
  assert.match(text, /\| Браузер \| браузер \| ⏸ не запускалась/)
  assert.match(text, /\*\*Не проверено:\*\* Браузер\./)
  assert.match(passportMarkdown(buildPassport({ projectId: "p", kind: "site", title: "S", checks: [] }), "en"), /`NOT_TESTED`/)
})

const wrap = (code) => `${LOGIC_START}\n${code}\n${LOGIC_END}`
const fakeModel = (reply) => async (input) => (/lead game designer/.test(input.system) ? "{}" : reply)

test("a game's passport comes from its real isolated run and travels inside the page", async () => {
  const result = await buildGame({ prompt: "сделай игру про космос", model: fakeModel(wrap(SHOOTER)), smoke: (plan, logic) => smokeRunGame(plan, logic) })
  const p = result.passport
  assert.equal(p.kind, "game")
  assert.match(p.projectId, /^game-/)
  assert.equal(p.projectVersion, 1)
  const byId = Object.fromEntries(p.checks.map((c) => [c.id, c]))
  for (const id of ["syntax", "policy", "contract", "run-idle-active", "controls"]) assert.equal(byId[id].status, "pass", id)
  assert.equal(byId.browser.status, "not_run")
  assert.equal(p.status, "PARTIAL", "the server cannot run a real browser, so the game is not PASS")
  assert.ok(p.commands.some((command) => /--permission/.test(command)), "the real command is recorded")
  assert.ok(byId["run-idle-active"].durationMs > 0)
  const back = readGamePage(result.html)
  assert.equal(back.passport.projectId, p.projectId)
  assert.equal(back.passport.status, "PARTIAL")
  const text = gameChatMessage(result, "new")
  assert.match(text, /\*\*Паспорт проверок\*\* · `PARTIAL`/)
  assert.match(text, /Запуск в настоящем браузере/)
  // A change to it is version 2.
  const history = [{ role: "user", content: "сделай игру" }, { role: "assistant", content: text }]
  assert.equal(lastGame(history).version, 1)
  const edited = await buildGame({ prompt: "сделай врагов быстрее", model: fakeModel(wrap(SHOOTER)), smoke: (plan, logic) => smokeRunGame(plan, logic), base: { ...lastGame(history) } })
  assert.equal(edited.passport.projectVersion, 2)
})

const broken = SHOOTER.replace("S.cool -= dt;", "S.cool -= dt; if (api.time > 0.5) S.nothing.go();")
const base = { plan: fallbackGamePlan("сделай игру про космос", "ru"), logic: SHOOTER, version: 1 }
const status = (result, id) => result.passport.checks.find((c) => c.id === id).status

test("a rejected new game does not lend its crash or a fake repair to the tested built-in edition", async () => {
  const runs = []
  const result = await buildGame({
    prompt: "сделай игру про космос", model: fakeModel(wrap(broken)),
    smoke: async (plan, logic) => {
      const outcome = await smokeRunGame(plan, logic)
      runs.push({ logic, problems: smokeProblems(outcome) })
      return outcome
    },
  })
  assert.ok(runs.some((run) => run.logic.includes("S.nothing.go()") && run.problems.some((p) => /crashes in update/.test(p))))
  assert.ok(result.calls.repairs > 0)
  assert.equal(result.delivery, "basic")
  assert.equal(result.ok, true)
  assert.deepEqual(runs.at(-1), { logic: result.logic, problems: [] })
  assert.equal(result.qa.run.status, "pass")
  assert.equal(status(result, "run-idle-active"), "pass")
  assert.equal(status(result, "browser"), "not_run")
  assert.equal(result.passport.status, "PARTIAL")
  assert.deepEqual(result.passport.knownIssues, [])
  assert.equal(result.passport.projectId, gameProjectId(result.plan, result.logic))
  assert.equal(readGamePage(result.html).passport.projectId, result.passport.projectId)
  const message = gameChatMessage(result, "new")
  assert.match(message, /встроенная базовая игровая версия/iu)
  assert.doesNotMatch(message, /исправлены автоматически|S\.nothing\.go|crashes in update/iu)
})

test("a crashing edit gets FAIL, never a new game, a playable attachment or unmeasured checks", async () => {
  const prompt = "сделай врагов быстрее"
  const result = await buildGame({ prompt, base, model: fakeModel(wrap(broken)), smoke: smokeRunGame })
  assert.equal(result.ok, false)
  assert.notEqual(result.delivery, "basic")
  assert.equal(result.passport.projectVersion, 2)
  assert.equal(result.passport.status, "FAIL")
  assert.equal(status(result, "run-idle-active"), "fail")
  assert.ok(result.passport.knownIssues.some((line) => /crashes in update/.test(line)))
  for (const id of ["controls", "draws", "browser"]) assert.equal(status(result, id), "not_run", id)
  const message = gameChatMessage(result, "edit")
  assert.match(message, /`FAIL`/)
  assert.doesNotMatch(message, /filename=index\.html|S\.nothing\.go|обновлена/iu)
  const { runGameStudioTurn } = workTestLoader({
    "@/lib/server/malik-model-router": { runStrictMalikModel: async () => ({ content: wrap(broken) }) },
  })("lib/games/chat-turn.ts")
  const original = await buildGame({ prompt: "сделай игру про космос", model: fakeModel(wrap(SHOOTER)), polishUntil: 1 })
  const messages = [{ role: "assistant", content: gameChatMessage(original, "new") }]
  const turn = await runGameStudioTurn({ prompt, body: { messages }, modelId: "malik-max", defaultModelId: "malik-flash" })
  assert.equal(turn.mode, "edit")
  assert.equal(turn.failed, "GAME_CHECK_FAILED")
  assert.equal(turn.result, null)
  assert.doesNotMatch(turn.content, /filename=index\.html|S\.nothing\.go|обновлена/iu)
  assert.equal(lastGame([...messages, { role: "assistant", content: turn.content }]).logic.trim(), SHOOTER.trim())
})

test("a failed or incomplete simulation cannot become a successful launch", async () => {
  for (const outcome of [
    { ok: false, stage: "simulate", error: "simulation interrupted" },
    { ok: false, stage: "output" },
    { ok: true, idle: { frames: 600 } },
  ]) {
    const result = await buildGame({ prompt: "сделай врагов быстрее", base, model: fakeModel(wrap(SHOOTER)), smoke: async () => outcome })
    assert.equal(result.ok, false, JSON.stringify(outcome))
    assert.equal(result.passport.status, "FAIL")
    assert.equal(status(result, "run-idle-active"), "fail")
    assert.equal(status(result, "controls"), "not_run")
    assert.equal(status(result, "draws"), "not_run")
    assert.ok(result.passport.knownIssues.length)
  }
})

test("runtime rejections without a crash still fail the required run, including near-empty 3D scenes", async () => {
  const valid = { frames: 600, gameOpsPerFrame: 7, lowFrames: 0, nan: 0 }
  for (const [engine, idle, active, draws] of [
    ["2d", { ...valid, frames: 5, ended: "over" }, valid, "pass"],
    ["2d", valid, { ...valid, nan: 25 }, "fail"],
    ["3d", valid, { ...valid, lowFrames: 600, gameOpsPerFrame: 1 }, "fail"],
  ]) {
    const fixture = engine === "3d" ? (await import("./game-acceptance-fixtures.mjs")).RUNNER_3D : SHOOTER
    const result = await buildGame({
      prompt: "сделай быстрее", base: { ...base, plan: { ...base.plan, engine }, logic: fixture },
      model: fakeModel(wrap(fixture)), smoke: async () => ({ ok: true, idle, active, reacts: true }),
    })
    assert.equal(result.ok, false)
    assert.equal(result.qa.run.status, "fail")
    assert.equal(result.passport.status, "FAIL", JSON.stringify(result.qa.run))
    assert.equal(status(result, "run-idle-active"), "fail")
    assert.equal(status(result, "controls"), "pass")
    assert.equal(status(result, "draws"), draws)
  }
})

// Simulate contention after the first real crash. The repeated repair and
// compact answer are the same broken code; only the built-in game can run.
function busyAfterCrash() {
  let seen = false
  return async (plan, logic) => {
    if (logic.includes("S.nothing.go()")) {
      if (seen) return { ok: false, notRun: true, stage: "busy" }
      seen = true
    }
    return smokeRunGame(plan, logic)
  }
}

test("a busy repair run cannot erase a proven crash in an edit", async () => {
  const result = await buildGame({ prompt: "сделай быстрее", base, model: fakeModel(wrap(broken)), smoke: busyAfterCrash() })
  assert.equal(result.ok, false)
  assert.equal(result.passport.status, "FAIL")
  assert.ok(result.passport.knownIssues.some((line) => /crashes in update/.test(line)))
})

test("an untested compact retry cannot reintroduce rejected code into a new game", async () => {
  const result = await buildGame({ prompt: "создай игру", model: fakeModel(wrap(broken)), smoke: busyAfterCrash() })
  assert.equal(result.delivery, "basic")
  assert.equal(result.qa.run.status, "pass")
  assert.doesNotMatch(result.logic, /S\.nothing\.go/)
})

test("a game whose run did not happen is never PASS", async () => {
  const result = await buildGame({ prompt: "сделай игру про космос", model: fakeModel(wrap(SHOOTER)), smoke: async () => ({ ok: false, notRun: true, stage: "disabled" }) })
  assert.notEqual(result.passport.status, "PASS")
  assert.equal(result.passport.checks.find((c) => c.id === "run-idle-active").status, "not_run")
})
