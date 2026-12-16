import {
  GAME_AUTHOR_SYSTEM, extractLogic, gameAuthorPrompt, gameContinuePrompt, gameEditPrompt, gamePolishPrompt, gameRepairPrompt, joinContinuation, wholeLines,
} from "./author"
import { auditGameLogic, gameNeedsPolish, withGameStyle } from "./recipe"
import { GAME_AUTHOR_SYSTEM_3D, audit3dLogic, game3dAuthorPrompt, game3dPolishPrompt } from "./author-3d"
import { buildGameHtml } from "./page"
import { gamePassport } from "./passport"
import { GAME_PLANNER_SYSTEM, fallbackGamePlan, gameLocale, gamePlannerPrompt, mergeGamePlan, parseJsonObject } from "./plan"
import { staticGameReport } from "./qa"
import { assessSmoke, type SmokeOutcome } from "./smoke-harness"
import type { GamePlan, GameQa, GameResult } from "./types"
import { GAME_QUESTIONS_SYSTEM, learningGameRequest, readyArcade, readyQuiz } from "./ready-game"
import { skillGuides } from "./skills"

/**
 * USER REQUEST → PLAN → WRITE → (CONTINUE a cut reply) → CHECK → RUN → FIX → POLISH → PAGE.
 *
 * Bounded everywhere: at most four continuations of one reply, two repair
 * rounds and one polish pass; a repair that does not reduce the problems ends
 * the loop; a polish is kept only when it still runs and is richer; the best
 * version seen is the one delivered, with whatever is still wrong said plainly.
 */

export type GameModel = (input: { system: string; prompt: string; taskPrompt: string; maxTokens: number; temperature: number; signal?: AbortSignal }) => Promise<string | null>
export type GameSmoke = (plan: GamePlan, logic: string, signal?: AbortSignal) => Promise<SmokeOutcome>
export type GameStage = "plan" | "code" | "continue" | "check" | "run" | "repair" | "polish" | "compact" | "fallback" | "page"

export class GameStudioError extends Error {
  constructor(public code: "MODEL_UNAVAILABLE" | "NO_CODE", message: string) { super(message) }
}

const MAX_CONTINUATIONS = 4
const MAX_REPAIRS = 2
const TASK = "Write a complete JavaScript HTML5 canvas game file (game.js) — complete runnable code"

type Version = { logic: string; qa: GameQa; problems: string[]; checkedAt: string; runMs?: number }

export async function buildGame(input: {
  prompt: string
  model: GameModel
  smoke?: GameSmoke
  signal?: AbortSignal
  /** An existing game to change, with the person's instruction. */
  base?: { plan: GamePlan; logic: string; version?: number }
  /** No polish pass starts after this time (ms epoch): the chat answer must land. */
  polishUntil?: number
  onStage?: (stage: GameStage, detail?: { round?: number; of?: number; problems?: number }) => void
}): Promise<GameResult> {
  const stage = input.onStage || (() => {})
  // The engine is known once the plan exists; every prompt, check and run follows it.
  const engine = () => (plan?.engine === "3d" ? "3d" : "2d") as "2d" | "3d"
  const system = () => engine() === "3d" ? GAME_AUTHOR_SYSTEM_3D : GAME_AUTHOR_SYSTEM
  const calls = { plan: false, author: 0, continuations: 0, repairs: 0, polish: 0 }
  const modelDeadline = Date.now() + 180_000
  const compactBudget = 25_000
  const authorDeadline = input.base ? modelDeadline : modelDeadline - compactBudget
  const ask = async (system: string, prompt: string, maxTokens: number, temperature: number, limit = 65_000, deadline = authorDeadline) => {
    input.signal?.throwIfAborted()
    const remaining = Math.min(deadline - Date.now(), limit)
    if (remaining <= 0) return null
    const timeout = AbortSignal.timeout(remaining)
    const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout
    let stop: () => void = () => {}
    try {
      const expired = new Promise<null>((resolve) => {
        stop = () => resolve(null)
        signal.addEventListener("abort", stop, { once: true })
      })
      const answer = await Promise.race([input.model({ system, prompt, taskPrompt: TASK, maxTokens, temperature, signal }), expired])
      input.signal?.throwIfAborted()
      return answer
    } catch (error) {
      input.signal?.throwIfAborted()
      console.warn("[MALIK_GAME] model call failed", error instanceof Error ? error.name : "unknown")
      return null
    } finally {
      signal.removeEventListener("abort", stop)
    }
  }

  let plan: GamePlan
  let delivery: NonNullable<GameResult["delivery"]> = "full"
  let quizLogic: string | undefined
  if (input.base) {
    plan = input.base.plan
  } else {
    stage("plan")
    const fallback = fallbackGamePlan(input.prompt, gameLocale(input.prompt))
    if (learningGameRequest(input.prompt)) {
      const guidance = skillGuides({ engine: "2d", systems: ["quiz"] }, "design")
      const reply = await ask(GAME_QUESTIONS_SYSTEM + "\n" + guidance, input.prompt, 2400, .25, 14_000)
      const quiz = readyQuiz(fallback, input.prompt, reply ? parseJsonObject(reply) : null)
      calls.plan = quiz.authored
      delivery = quiz.generic && !quiz.authored ? "quiz-warmup" : "quiz"
      plan = quiz.plan
      quizLogic = quiz.logic
    } else {
      const reply = await ask(GAME_PLANNER_SYSTEM, gamePlannerPrompt(input.prompt, fallback), 2200, .6, 14_000)
      const raw = reply ? parseJsonObject(reply) : null
      calls.plan = Boolean(raw)
      const merged = mergeGamePlan(raw, fallback)
      plan = merged.engine === "3d" ? merged : withGameStyle(merged, input.prompt)
    }
  }

  // 2. The code, continued until its end marker arrives.
  const write = async (prompt: string, temperature: number) => {
    const reply = await ask(system(), prompt, 16_000, temperature)
    calls.author += 1
    if (!reply) return null
    let { code, complete } = extractLogic(reply)
    for (let round = 1; !complete && round <= MAX_CONTINUATIONS && code.trim(); round += 1) {
      stage("continue", { round, of: MAX_CONTINUATIONS })
      const kept = wholeLines(code)
      const more = await ask(system(), gameContinuePrompt(kept), 12_000, 0.2)
      calls.continuations += 1
      if (!more) break
      const joined = joinContinuation(kept, more)
      // A continuation that adds almost nothing will not finish the file either.
      const progress = joined.code.length - kept.length
      code = joined.code
      complete = joined.complete
      if (!complete && progress < 80) break
    }
    return code.trim() ? code : null
  }

  stage("code")
  const first = quizLogic ?? await write(input.base ? gameEditPrompt(input.prompt, plan, input.base.logic) : plan.engine === "3d" ? game3dAuthorPrompt(input.prompt, plan) : gameAuthorPrompt(input.prompt, plan), input.base ? .25 : .45)
  if (!first && input.base) throw new GameStudioError("MODEL_UNAVAILABLE", "The model did not answer the change request")

  const check = async (logic: string): Promise<Version> => {
    stage("check")
    const checkedAt = new Date().toISOString()
    let runMs: number | undefined
    const report = staticGameReport(logic, engine())
    const qa: GameQa = { syntax: report.syntax, policy: report.policy, contract: report.contract, run: { status: "not_run", details: [] } }
    let problems = [...report.problems]
    if (!problems.length && input.smoke) {
      stage("run")
      const runStarted = Date.now()
      const outcome = await input.smoke(plan, logic, input.signal).catch((): SmokeOutcome => {
        input.signal?.throwIfAborted()
        return { ok: false, notRun: true, stage: "runner unavailable" }
      })
      runMs = Date.now() - runStarted
      const { problems: found, reactsToInput, drawProblems } = assessSmoke(outcome, engine())
      const active = outcome.active || outcome.idle
      qa.run = outcome.notRun
        ? { status: "not_run", details: [String(outcome.stage || "not run")] }
        : {
          status: found.length ? "fail" : "pass",
          details: found,
          frames: active?.frames,
          drawOpsPerFrame: active?.gameOpsPerFrame,
          reactsToInput,
          drawProblems,
          ended: active?.ended,
        }
      problems = found
    }
    return { logic, qa, problems, checkedAt, runMs }
  }

  // 3. Check, run, and repair with the real findings.
  let best = first ? await check(first) : null
  let current = best
  for (let round = 1; !quizLogic && round <= MAX_REPAIRS && current?.problems.length && best; round += 1) {
    stage("repair", { round, of: MAX_REPAIRS, problems: current.problems.length })
    const fixed = await write(gameRepairPrompt(input.prompt, plan, current.logic, current.problems), 0.2)
    calls.repairs += 1
    if (!fixed) break
    const next = await check(fixed)
    const better = rank(next) < rank(best)
    if (better) best = next
    // A repair that does not reduce the problems will not converge: stop here.
    if (!better) break
    current = next
  }

  if (!input.base && !quizLogic && (!best || best.problems.length)) {
    stage("compact")
    const design = engine() === "3d" ? game3dAuthorPrompt(input.prompt, plan) : gameAuthorPrompt(input.prompt, plan)
    const response = await ask(system(), design + "\nDeliver one compact complete level with the requested core controls and a clear goal. Keep geometry and mechanics bounded to fit this answer.", 4300, .2, compactBudget, modelDeadline)
    calls.author++
    const compact = response ? extractLogic(response) : null
    if (compact?.complete && compact.code.trim()) {
      const originalPlan = plan
      plan = { ...plan, levels: plan.levels ? 1 : 0 }
      const candidate = await check(compact.code)
      if (!candidate.problems.length && (!best || rank(candidate) <= rank(best))) {
        best = candidate
        delivery = "compact"
      } else plan = originalPlan
    }
  }
  if (!input.base && !quizLogic && (!best || best.problems.length)) {
    stage("fallback")
    const builtIn = readyArcade(plan, input.prompt)
    plan = builtIn.plan
    best = await check(builtIn.logic)
    delivery = "basic"
  }
  if (!best) throw new GameStudioError("NO_CODE", "Game Studio did not produce a playable file")

  // 4. A game that runs but is flat gets one polish pass against the recipe.
  const audit = (logic: string) => engine() === "3d" ? audit3dLogic(logic, plan) : auditGameLogic(logic, plan)
  const flat = delivery !== "full" || best.problems.length ? [] : audit(best.logic)
  if (!input.base && gameNeedsPolish(flat) && (!input.polishUntil || Date.now() < input.polishUntil)) {
    stage("polish", { problems: flat.length })
    const issues = flat.map((issue) => issue.detail)
    const polished = await write(engine() === "3d" ? game3dPolishPrompt(input.prompt, plan, best.logic, issues) : gamePolishPrompt(input.prompt, plan, best.logic, issues), 0.35)
    calls.polish += 1
    if (polished) {
      const next = await check(polished)
      // Kept only when it still passes every check and is measurably richer.
      if (!next.problems.length && rank(next) <= rank(best) && audit(next.logic).length < flat.length) best = next
    }
  }

  input.signal?.throwIfAborted()
  stage("page")
  const ok = best.qa.syntax.status === "pass" && best.qa.policy.status === "pass" && best.qa.contract.status === "pass" && best.qa.run.status !== "fail"
  const passport = gamePassport({ plan, logic: best.logic, qa: best.qa, checkedAt: best.checkedAt, runMs: best.runMs, version: (input.base?.version || 0) + 1, repairs: calls.repairs })
  const alternate = plan.engine === "3d" && ok ? readyArcade(plan, input.prompt) : undefined
  const compatible = alternate && !staticGameReport(alternate.logic, "2d").problems.length ? alternate : undefined
  return { passport, plan, logic: best.logic, html: buildGameHtml(plan, best.logic, passport, compatible), qa: best.qa, calls, delivery, ok }
}

/** Fewer and lighter problems rank lower: a file that does not parse is worst, a game that runs is best. */
function rank(version: Version) {
  const { qa } = version
  if (qa.syntax.status === "fail") return 1000 + qa.syntax.details.length
  if (qa.policy.status === "fail" || qa.contract.status === "fail") return 500 + qa.policy.details.length + qa.contract.details.length
  // An unavailable runner must not erase evidence from a previous run.
  // Keep the tested version on polish; after a crash require a tested fix.
  // With no earlier run, a statically valid game can still be shown as untested.
  if (qa.run.status === "not_run") return 300
  return qa.run.status === "fail" ? 100 + qa.run.details.length : 0
}
