import assert from "node:assert/strict"
import { test } from "node:test"
import { routeCodeVideo, requestedVideoSettings } from "../lib/code-video/intent.ts"
import { validateDesign, projectSchema } from "../lib/code-video/project.ts"
import { flashImageOperation } from "../lib/ai/malik-flash-intent.ts"
import { resolveMediaTurn } from "../lib/ai/do-what-user-says.ts"
import { cases } from "./fixtures/code-video.mjs"

test("six production-like prompts route to code video before image heuristics", () => {
  for (const item of cases) {
    assert.equal(routeCodeVideo(item.prompt)?.edit, false, item.prompt)
    assert.equal(flashImageOperation(item.prompt, true), null, item.prompt)
    assert.equal(resolveMediaTurn(item.prompt)?.kind, "video", item.prompt)
    assert.deepEqual(requestedVideoSettings(item.prompt), { aspect: item.aspect, duration: item.seconds })
  }
  assert.equal(routeCodeVideo("Сделай из этого фото видео с приближением")?.edit, false)
  assert.equal(flashImageOperation("Сделай из этого фото видео с приближением", true), null)
})

test("ordinary text, image requests, existing studio and explicit edits stay in their lanes", () => {
  for (const prompt of ["Как создать видео кодом?", "Расскажи, как сделать видео", "Что такое TON 618?", "Напиши сценарий для видео", "Создай превью видео", "Сделай фото для видео", "Создай CSS-анимацию кнопки", "Сделай сайт с видео", "Создай бизнес по монтажу видео", "/veo Космос", "/image фото к ролику", "Не нужно делать видео"]) {
    assert.equal(routeCodeVideo(prompt, { hasProject: true }), null, prompt)
  }
  assert.equal(routeCodeVideo("крупнее текст", { hasProject: true })?.edit, true)
  assert.equal(routeCodeVideo("замени 2-ю сцену", { hasProject: true })?.edit, true)
  assert.equal(routeCodeVideo("крупнее текст"), null)
  assert.deepEqual(routeCodeVideo("/code-video TON 618"), { prompt: "TON 618", edit: false })
  assert.equal(flashImageOperation("Сгенерируй фото космоса", false), "generate")
})

test("project timing is contiguous and a revision may change only declared scenes", () => {
  const item = cases[0]
  const project = projectSchema.parse({ version: 1, plan: item.plan, code: item.code })
  const plan = structuredClone(item.plan)
  plan.scenes[1].direction = "A faster orbit."
  assert.ok(validateDesign({ plan, changed: ["s2"] }, project))
  assert.equal(validateDesign({ plan, changed: ["s1"] }, project), null)
  assert.equal(validateDesign({ plan, changed: ["s2"] }), null)
  plan.scenes[1].startFrame++
  assert.equal(projectSchema.safeParse({ ...project, plan }).success, false)
})
