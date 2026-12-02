import assert from "node:assert/strict"
import { test } from "node:test"
import { createContinuationFilter, trimSuffixPrefix } from "../lib/ai/continuation-overlap.ts"
import "./ts-resolve.mjs"
const { resumeText } = await import("../lib/ai/answer-completion.ts")
import { ChatTextBuffer } from "../lib/ai/chat-stream-contract.ts"

function run(previous, continuation, size = 1) {
  let out = ""
  const filter = createContinuationFilter(previous, text => { out += text })
  for (let i = 0; i < continuation.length; i += size) filter.push(continuation.slice(i, i + size))
  filter.end()
  return { out, dropped: filter.dropped }
}

test("ambiguous repeated suffix cannot release a longer restart prematurely", () => {
  const repeated = "## One repeated heading and paragraph\n"
  const previous = repeated + "Unique middle material.\n" + repeated
  for (const size of [1, 7, 24, 80, 4096]) {
    assert.deepEqual(run(previous, previous + "New section.", size), { out: "New section.", dropped: previous.length })
  }
})
test("a whole long prose restart is removed, including beyond the old 12K window", () => {
  const previous = Array.from({length: 4500}, (_,i)=>"Section "+i+": distinct evidence and details.\n").join("")
  const next = "\nFinal conclusions with evidence."
  for (const size of [17, 1024, previous.length + 100]) {
    assert.deepEqual(run(previous, previous + next, size), {out:next,dropped:previous.length})
  }
})
test("highly periodic long content remains bounded and preserves new suffix", () => {
  const previous = "A repeated meaningful line.\n".repeat(9000)
  const next = "Unique final paragraph."
  assert.deepEqual(run(previous, previous + next, 8192), {out:next,dropped:previous.length})
})
test("new material and intentional repetitions away from seam survive", () => {
  const next = "New words here. Same line.\nSame line.\n"
  assert.deepEqual(run("Old distinct answer.", next), {out:next,dropped:0})
  assert.equal(trimSuffixPrefix("first\n" + "long repeated seam ".repeat(100), "long repeated seam ".repeat(100) + "new"), "new")
})
test("exact interior replay with no new material is not forwarded", () => {
  const interior = "An existing section with many specific details."
  assert.deepEqual(run("Start.\n" + interior + "\nOther content", interior, 7), {out:"",dropped:interior.length})
})
test("raw resume retains significant line breaks and indentation", () => {
  const raw = "partial code\n    "
  assert.equal(resumeText(raw), raw)
})
test("offset replay and legitimate repeating text are distinct", () => {
  const buffer = new ChatTextBuffer()
  const delta = (offset, content) => ({generationId:"test",contentMode:"delta",offset,content})
  assert.equal(buffer.apply(delta(0,"repeat")),true)
  assert.equal(buffer.apply(delta(0,"repeat")),false)
  assert.equal(buffer.apply(delta(6,"repeat")),true)
  assert.equal(buffer.content,"repeatrepeat")
  assert.throws(()=>buffer.apply(delta(0,"other")),/conflicts/)
  assert.throws(()=>buffer.apply(delta(13,"gap")),/gap/)
})

test("ordered stream cannot fall back to ambiguous unsequenced deltas", () => {
  const buffer = new ChatTextBuffer()
  buffer.apply({generationId:"turn-a",contentMode:"delta",offset:0,content:"First"})
  assert.throws(()=>buffer.apply({contentMode:"delta",content:"Other"}),/lost its identity/)
  assert.throws(()=>buffer.apply({generationId:"turn-b",contentMode:"delta",offset:5,content:"Other"}),/generation mismatch/)
  assert.equal(buffer.content,"First")
})
