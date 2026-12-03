import type { ExprValue } from "./expr"
import type { Block, ControlBlock } from "./protocol"

type Scope = Record<string, ExprValue>
type Controls = Map<string, ControlBlock[]>

export function collectControlRules(blocks: readonly Block[]): Controls {
  const rules: Controls = new Map()
  const visit = (children: readonly Block[]) => {
    for (const block of children) {
      if (block.type === "control") {
        const list = rules.get(block.bind) || []
        list.push(block)
        rules.set(block.bind, list)
      } else if (block.type === "tabs") {
        for (const tab of block.tabs) visit(tab.items)
      } else if (block.type === "accordion") {
        for (const item of block.items) visit(item.items)
      } else if (block.type === "row" || block.type === "stack" || block.type === "grid" || block.type === "section" || block.type === "card") {
        visit(block.items || [])
      }
    }
  }
  visit(blocks)
  return rules
}

export function controlValueAllowed(value: unknown, rules: readonly ControlBlock[]): value is ExprValue {
  return rules.length > 0 && rules.every(rule => {
    switch (rule.kind) {
      case "toggle": return typeof value === "boolean"
      case "number": case "slider": {
        const min = rule.min ?? 0, max = rule.max ?? 100
        if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) return false
        if (rule.kind === "number") return true
        const step = rule.step ?? 1
        const index = (value - min) / step
        return step > 0 && Number.isFinite(index) && Math.abs(index - Math.round(index)) < 1e-7
      }
      case "select": case "segmented":
        return (typeof value === "string" || typeof value === "number" && Number.isFinite(value))
          && (rule.options || []).some(option => option.value === value)
    }
  })
}

/** Restored state is input, not authority. Derived constants stay unchanged,
 * removed choices are not recalled, and all controls sharing a binding agree. */
export function restoreControlScope(initial: Scope, stored: Record<string, unknown> | null, controls: Controls): Scope {
  const scope: Scope = { ...initial }
  for (const [key, rules] of controls) {
    if (!Object.hasOwn(initial, key)) continue
    const previous = stored && Object.hasOwn(stored, key) ? stored[key] : undefined
    if (controlValueAllowed(previous, rules)) { scope[key] = previous; continue }
    if (controlValueAllowed(initial[key], rules)) continue
    const first = rules[0]
    let replacement = first.kind === "toggle" ? false
      : first.kind === "slider" || first.kind === "number"
      ? Math.min(Math.min(...rules.map(rule => rule.max ?? 100)),
        Math.max(Math.max(...rules.map(rule => rule.min ?? 0)), typeof initial[key] === "number" ? initial[key] : first.min ?? 0))
      : first.options?.find(option => controlValueAllowed(option.value, rules))?.value
    if (first.kind === "slider" && typeof replacement === "number") {
      const before = replacement
      const min = first.min ?? 0, step = first.step ?? 1
      const max = Math.min(...rules.map(rule => rule.max ?? 100))
      const index = Math.max(0, Math.min(Math.floor((max - min) / step + 1e-7), Math.round((before - min) / step)))
      replacement = Number((min + index * step).toPrecision(14))
    }
    if (controlValueAllowed(replacement, rules)) scope[key] = replacement
  }
  return scope
}
