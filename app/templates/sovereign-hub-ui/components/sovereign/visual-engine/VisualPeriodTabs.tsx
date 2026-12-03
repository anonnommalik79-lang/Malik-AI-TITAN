"use client"

import { useId, type KeyboardEvent, type ReactNode } from "react"

/** One keyboard stop for the tablist; arrows move and activate the next period. */
export function VisualPeriodTabs({ labels, selected, onChange, children }: {
  labels: readonly string[]
  selected: number
  onChange: (index: number) => void
  children: ReactNode
}) {
  const id = useId()
  if (labels.length <= 1) return <>{children}</>
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
    const target = event.key === "Home" ? 0 : event.key === "End" ? labels.length - 1
      : delta ? (selected + delta + labels.length) % labels.length : -1
    if (target < 0) return
    event.preventDefault()
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus()
    onChange(target)
  }
  return <>
    <div className="mv-tabs" role="tablist" aria-label="Период" onKeyDown={onKey}>
      {labels.map((label, index) => <button
        key={index} type="button" role="tab" className="mv-tab"
        id={`${id}-tab-${index}`} aria-controls={`${id}-panel-${index}`}
        aria-selected={index === selected} tabIndex={index === selected ? 0 : -1}
        onClick={() => onChange(index)}
      >{label}</button>)}
    </div>
    {labels.map((_, index) => <div
      key={index} role="tabpanel" id={`${id}-panel-${index}`} aria-labelledby={`${id}-tab-${index}`}
      hidden={index !== selected} tabIndex={index === selected ? 0 : undefined}
    >{index === selected ? children : null}</div>)}
  </>
}
