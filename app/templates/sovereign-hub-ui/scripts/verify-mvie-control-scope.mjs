import assert from "node:assert/strict"
import test from "node:test"
import { workTestLoader } from "./work-test-loader.mjs"

const load = workTestLoader()
const { collectControlRules, controlValueAllowed, restoreControlScope } = load("lib/generative-ui/control-scope.ts")
const { validateUi } = load("lib/generative-ui/validate.ts")
const slider = (bind, min, max) => ({ type: "control", kind: "slider", label: bind, bind, min, max })
const toggle = bind => ({ type: "control", kind: "toggle", label: bind, bind })
const choice = (bind, values) => ({ type: "control", kind: "select", label: bind, bind, options: values.map(value => ({ value, label: String(value) })) })

test("a restored coefficient cannot make the chart use a value outside its slider", () => {
  const rules = collectControlRules([slider("a", 0, 4)])
  assert.deepEqual(restoreControlScope({ a: 2 }, { a: 999 }, rules), { a: 2 })
  assert.deepEqual(restoreControlScope({ a: 2 }, { a: "3" }, rules), { a: 2 })
  assert.deepEqual(restoreControlScope({ a: 2 }, { a: 0 }, rules), { a: 0 })
  assert.deepEqual(restoreControlScope({ a: 2 }, { a: 4 }, rules), { a: 4 })
  assert.equal(controlValueAllowed(Infinity, rules.get("a")), false)
  assert.equal(controlValueAllowed(NaN, rules.get("a")), false)
  assert.equal(restoreControlScope({ a: 2 }, { a: 2.3 }, rules).a, 2)
})

test("nested controls stay within current choices and cannot overwrite constants", () => {
  const rules = collectControlRules([
    { type: "tabs", tabs: [{ label: "A", items: [choice("unit", ["KZT", "USD"])] }] },
    { type: "accordion", items: [{ title: "B", items: [toggle("show")] }] },
  ])
  const stored = JSON.parse('{"unit":"removed-option","show":true,"mass":0,"__proto__":{"mass":0}}')
  assert.deepEqual(restoreControlScope({ unit: "KZT", show: false, mass: 9.81 }, stored, rules), {
    unit: "KZT", show: true, mass: 9.81,
  })
})

test("all sliders bound to one coefficient enforce the common interval", () => {
  const rules = collectControlRules([{ type: "card", items: [slider("a", -5, 8), slider("a", 1, 4)] }])
  assert.equal(restoreControlScope({ a: 3 }, { a: 7 }, rules).a, 3)
  assert.equal(restoreControlScope({ a: 3 }, { a: 1 }, rules).a, 1)
  assert.equal(controlValueAllowed(0, rules.get("a")), false)
})

test("server validation repairs illegal defaults before any local computation", () => {
  const doc = validateUi({ v: 1, state: { a: -10, unit: "n/a", enabled: "yes" }, blocks: [
    slider("a", 1, 4), choice("unit", ["KZT", "USD"]), toggle("enabled"),
  ] }).doc
  assert.deepEqual(doc.state, { a: 1, unit: "KZT", enabled: false })
})
