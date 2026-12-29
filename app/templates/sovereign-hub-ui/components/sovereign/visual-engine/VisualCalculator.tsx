"use client"

import { useId, useMemo, useState } from "react"
import { ChartNoAxesColumnIncreasing, CircleCheck, RotateCcw } from "lucide-react"
import type { CalculatorBlock } from "@/lib/visual/schema"
import { CALCULATOR_MODELS, calculatorInputs, clamp, computeCalculator, type CalculatorInputState } from "@/lib/visual/calculators"
import type { VisualCurrency } from "@/lib/visual/format"
import { formatAssumption, formatOutput, inputText } from "@/lib/visual/calculator-format"
import { Fullscreen, VisualCard, isIndex, useVisualField } from "./shared"
import { scienceCurve } from "@/lib/visual/science-charts"
import { ChartView } from "./VisualChart"

const isValues = (value: unknown): value is Record<string, number> => Boolean(value && typeof value === "object" && !Array.isArray(value)
  && Object.values(value as object).every((item) => typeof item === "number" && Number.isFinite(item)))

function Slider({ input, value, currency, onChange }: { input: CalculatorInputState; value: number; currency: VisualCurrency; onChange: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const id = useId()
  const commit = () => {
    if (draft === null) return
    // An empty field, a partial number or trailing junk is not a new value.
    const text = draft.trim()
    if (/^-?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/u.test(text)) {
      const parsed = Number(text.replace(",", "."))
      if (Number.isFinite(parsed)) onChange(clamp(parsed, input.min, input.max))
    }
    setDraft(null)
  }
  return <div className="mv-slider">
    <div className="mv-slider__top">
      <label className="mv-slider__label" htmlFor={id}>{input.label}</label>
      <input className="mv-slider__value" aria-label={`${input.label}: точное значение`} inputMode="decimal"
        value={draft ?? inputText(input, value, currency)}
        onFocus={() => setDraft(String(value))}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === "Enter") (event.target as HTMLInputElement).blur(); if (event.key === "Escape") setDraft(null) }} />
    </div>
    <input id={id} className="mv-range" type="range" min={input.min} max={input.max} step={input.step} value={value}
      aria-valuetext={inputText(input, value, currency)}
      onChange={(event) => onChange(Number(event.target.value))} />
  </div>
}

function CalculatorBody({ block, storeKey, persist }: { block: CalculatorBlock; storeKey: string; persist: boolean }) {
  const inputs = useMemo(() => calculatorInputs(block.model, block.inputs || {}), [block])
  const defaults = useMemo(() => Object.fromEntries(inputs.map((input) => [input.key, input.value])), [inputs])
  const [values, setValues, resetValues] = useVisualField<Record<string, number>>(storeKey, persist, "values", defaults, isValues)
  const [scenario, setScenario, resetScenario] = useVisualField<number>(storeKey, persist, "scenario", -1, (value): value is number => value === -1 || isIndex(block.scenarios?.length || 0)(value))
  const current = Object.fromEntries(inputs.map((input) => [input.key, clamp(values[input.key] ?? input.value, input.min, input.max)]))
  const result = computeCalculator(block.model, current)
  const curve = scienceCurve(block.model, current)
  const currency = block.currency
  const update = (key: string, value: number) => { setValues({ ...current, [key]: value }); if (scenario !== -1) setScenario(-1) }
  const choose = (at: number) => {
    const preset = block.scenarios?.[at]
    if (!preset) return
    const next = { ...current }
    for (const input of inputs) if (preset.values[input.key] !== undefined) next[input.key] = clamp(preset.values[input.key], input.min, input.max)
    setValues(next)
    setScenario(at)
  }
  const reset = () => { resetValues(); resetScenario() }
  const fill = (line: string) => formatAssumption(line, inputs, current, currency)
  const changed = inputs.some((input) => current[input.key] !== defaults[input.key])
  return <>
    <div className="mv-hero" aria-live="polite">
      <div className="mv-hero__label">{result.headline.label}</div>
      <div className="mv-hero__value">{formatOutput(result.headline, currency)}</div>
      <div className="mv-hero__note"><CircleCheck aria-hidden="true" />Интерактивная модель: {CALCULATOR_MODELS[block.model].label}</div>
    </div>
    {block.scenarios?.length ? <div className="mv-tabs" role="group" aria-label="Сценарий">
      {block.scenarios.map((item, at) => <button key={item.label} type="button" className="mv-tab" aria-pressed={scenario === at} onClick={() => choose(at)}>{item.label}</button>)}
    </div> : null}
    <div className="mv-sliders">
      {inputs.map((input) => <Slider key={input.key} input={input} value={current[input.key]} currency={currency} onChange={(value) => update(input.key, value)} />)}
    </div>
    {curve ? (
      <section className="mv-science-plot" aria-label={curve.title} style={{ marginTop: 18, marginBottom: 12 }}>
        <h4 style={{ fontSize: 13, fontWeight: 600, color: "#fafafa", marginBottom: 8 }}>{curve.title}</h4>
        <ChartView kind="line" data={curve.data} unit={curve.unit} height={230} xLabel={curve.xLabel} yLabel={curve.yLabel} />
        <p style={{ fontSize: 11, color: "#a1a1aa", marginTop: 8 }}>Расчёт по заданным параметрам и явно указанным допущениям. Не экспериментальные измерения.</p>
      </section>
    ) : null}
    <div className="mv-kpis" role="list" aria-live="polite">
      {result.outputs.map((item) => <div key={item.key} className="mv-kpi" role="listitem">
        <div className="mv-kpi__label">{item.label}</div>
        <div className={`mv-kpi__value${item.tone ? ` is-${item.tone}` : ""}`} data-output={item.key}>{formatOutput(item, currency)}</div>
      </div>)}
    </div>
    {result.details.length ? <div className="mv-rows">
      {result.details.map((item) => <div key={item.key} className="mv-row"><span>{item.label}</span><b className={item.tone ? `is-${item.tone}` : undefined} data-output={item.key}>{formatOutput(item, currency)}</b></div>)}
    </div> : null}
    <div className="mv-foot">
      <span>{fill(result.assumptions[0] || "")}</span>
      <button type="button" className="mv-btn" onClick={reset} disabled={!changed && scenario === -1} aria-label="Сбросить к исходным значениям"><RotateCcw aria-hidden="true" />Сброс</button>
    </div>
    {result.assumptions.slice(1).map((line) => <p key={line} className="mv-disclaimer">{fill(line)}</p>)}
  </>
}

export function VisualCalculator({ block, storeKey, persist }: { block: CalculatorBlock; storeKey: string; persist: boolean }) {
  const [full, setFull] = useState(false)
  return <>
    <VisualCard block={block} icon={<ChartNoAxesColumnIncreasing />} label="Калькулятор" onFullscreen={() => setFull(true)}>
      <CalculatorBody block={block} storeKey={storeKey} persist={persist} />
    </VisualCard>
    <Fullscreen open={full} onClose={() => setFull(false)}>
      <VisualCard block={block} icon={<ChartNoAxesColumnIncreasing />} label="Калькулятор" big>
        <CalculatorBody block={block} storeKey={storeKey} persist={persist} />
      </VisualCard>
    </Fullscreen>
  </>
}
