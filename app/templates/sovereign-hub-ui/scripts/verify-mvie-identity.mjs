import assert from "node:assert/strict"
import test from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"
const load = workTestLoader()
const { validateUi } = load("lib/generative-ui/validate.ts")
const { parsePartialUi } = load("lib/generative-ui/partial.ts")

test("duplicate model IDs cannot alias or remount an earlier block during streaming", () => {
  const blocks = [
    { type: "text", id: "position:text:1", text: "Start" },
    { type: "card", id: "position:text:1", title: "Second" },
    { type: "card", id: "third", title: "Third", items: [{ type: "text", id: "position:text:1", text: "Nested" }] },
  ]
  const text = JSON.stringify({ v: 1, blocks })
  const prefix = parsePartialUi(text.slice(0, text.indexOf(',{"type":"card","id":"third"')))
  assert.equal(prefix.complete, 2)
  assert.equal(prefix.doc.blocks[0].id, "position:text:1")
  assert.equal(prefix.doc.blocks[1].id, undefined)
  const done = validateUi({ v: 1, blocks })
  assert.equal(done.doc.blocks[0].id, prefix.doc.blocks[0].id)
  assert.equal(done.doc.blocks[1].id, undefined)
  assert.equal(done.doc.blocks[2].items[0].id, undefined)
  assert.equal(done.fixes.filter(issue => /duplicate ID/.test(issue)).length, 2)
})

test("flow removes duplicate edges and refuses to interpret a repeated label as a unique endpoint", () => {
  const nodes = [{ id: "a",label:"Start" },{ id:"b",label:"Review" },{ id:"c",label:"Review" },{ id:"d",label:"Finish" }]
  const edges = [{ from:"Start",to:"Review" },{ from:"a",to:"b" },{ from:"a",to:"b" },{ from:"b",to:"Finish",label:"Approved" },{ from:"b",to:"Finish",label:"Rejected" }]
  const checked = validateUi({ blocks:[{ type:"flow", nodes, edges }] })
  assert.deepEqual(checked.doc.blocks[0].edges, [{from:"a",to:"b"},{from:"b",to:"d",label:"Approved"},{from:"b",to:"d",label:"Rejected"}])
})

test("unresolved links keep readable steps rather than drawing invented connections", () => {
  const data = { blocks:[{type:"flow",nodes:[{id:"x",label:"Prepare"},{id:"y",label:"Publish"}],edges:[{from:"x",to:"y-unknown"}]}] }
  const block = validateUi(data).doc.blocks[0]
  assert.equal(block.type,"list")
  assert.deepEqual(block.items.map(x => typeof x === "string" ? x : x.title), ["Prepare","Publish"])
})
