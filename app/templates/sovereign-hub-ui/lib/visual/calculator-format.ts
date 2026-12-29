import type { CalculatorInputState, CalculatorOutput } from "./calculators"
import { formatCurrency, formatNumber, formatPercent, plural, type VisualCurrency } from "./format"

/** Display, clipboard, text exports and speech all use the same values and units. */
export function formatOutput(item: CalculatorOutput, currency: VisualCurrency) {
  if (item.value === null) return item.empty || "—"
  const locale = currency === "USD" || currency === "EUR" ? "en-US" : "ru-RU"
  if (item.format === "currency") return formatCurrency(item.value, currency)
  if (item.format === "decimal") return formatNumber(item.value, "ru-RU", 3)
  if (item.format === "percent") return formatPercent(item.value, locale)
  if (item.format === "months") return `${formatNumber(item.value, "ru-RU", 1)} ${plural(item.value, "месяц", "месяца", "месяцев")}`
  if (item.format === "years") return `${formatNumber(item.value, "ru-RU", 1)} ${plural(item.value, "год", "года", "лет")}`
  if (item.format === "ratio") return `${formatNumber(item.value, "ru-RU", 1)}×`
  return `${formatNumber(Math.round(item.value), "ru-RU", 0)}${item.noun ? ` ${plural(item.value, ...item.noun)}` : ""}`
}

export function inputText(input: CalculatorInputState, value: number, currency: VisualCurrency) {
  if (input.kind === "money") return formatCurrency(value, currency)
  if (input.kind === "decimal") return formatNumber(value, "ru-RU", 3)
  if (input.kind === "percent") return `${formatNumber(value, "ru-RU", 1)}%`
  if (input.kind === "years") return `${formatNumber(value)} ${plural(value, "год", "года", "лет")}`
  if (input.kind === "months") return `${formatNumber(value)} мес.`
  return formatNumber(value, "ru-RU", 0)
}

export function formatAssumption(text: string, inputs: CalculatorInputState[], values: Record<string, number>, currency: VisualCurrency) {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => {
    const input = inputs.find((item) => item.key === key)
    return input ? inputText(input, values[key], currency) : ""
  })
}
