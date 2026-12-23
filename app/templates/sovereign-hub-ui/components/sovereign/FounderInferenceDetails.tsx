import type { FounderInferenceReceipt } from "@/lib/ai/founder-inference-receipt"

export function FounderInferenceDetails({ receipt, provider, model }: { receipt?: FounderInferenceReceipt; provider?: string; model?: string }) {
  if (!receipt) return null
  return <div className="space-y-1 break-words text-xs text-zinc-400 [overflow-wrap:anywhere]">
    <p>Выбрано: {receipt.selectedModelId || receipt.requestedModelId || "не подтверждено"} · Ответ: {model ? [provider, model].filter(Boolean).join(" / ") : "не подтверждён"}</p>
    <p>Токены провайдера: {receipt.usage ? receipt.usage.totalTokens.toLocaleString("ru-RU") : "нет данных"}</p>
    {receipt.modelFallback ? <p className="text-amber-300">Резерв: {receipt.modelFallback.actualProvider} / {receipt.modelFallback.actualModel}</p> : null}
    {receipt.specialists?.map((step, index) => <p key={index}>{step.lane} · {step.state} · {[step.provider, step.model, step.status ? "HTTP " + step.status : "", step.retries ? "повторы: " + step.retries : "", step.usage ? step.usage.totalTokens + " токенов" : ""].filter(Boolean).join(" · ")}</p>)}
    {receipt.incomplete ? <p className="text-amber-300">Ответ не завершён.</p> : null}
  </div>
}
