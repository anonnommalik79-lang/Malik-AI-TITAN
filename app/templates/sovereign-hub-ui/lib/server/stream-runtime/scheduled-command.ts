// Existing scheduled command flow; the route supplies its already-normalized prompt.
import { detectScheduleIntent } from "@/lib/ai/schedule-intent"
import { detectWorkScheduleIntent } from "@/lib/work/intent"
import { createScheduledTask, scheduledTasksStatus } from "@/lib/server/scheduled-tasks"
import { resolveWorkspaceMode } from "@/lib/ai/work-mode"
import { routePetroleum } from "@/lib/work/petroleum/router"
import type { RequestEntitlement } from "@/lib/server/request-entitlement"

export async function scheduledCommandAnswer(body: any, entitlement: RequestEntitlement, prompt: string) {
  if (body?.modelId === "malik-oil-1tb" || body?.model === "malik-oil-1tb" || routePetroleum(prompt, body?.selectedSkillId).engine === "petroleum") return null
  const timeZone = String(body?.metadata?.timeZone || "UTC").trim() || "UTC"
  const intent = resolveWorkspaceMode(body?.workspaceMode) === "work"
    ? detectWorkScheduleIntent(prompt, timeZone)
    : detectScheduleIntent(prompt, timeZone)
  if (!intent) return null

  if (!entitlement.authenticated) {
    return "Чтобы сохранить облачную задачу между устройствами, войдите в аккаунт Malik AI."
  }

  const runtime = scheduledTasksStatus()
  if (!runtime.configured) {
    return "Планировщик распознал задачу, но durable-хранилище автоматизаций сейчас не подключено. Задача не была создана."
  }

  try {
    const task = await createScheduledTask({
      userId: entitlement.userId,
      title: intent.title,
      prompt,
      schedule: intent.schedule,
      mode: intent.mode,
    })
    const next = task.nextRunAt
      ? new Intl.DateTimeFormat("ru-RU", {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(task.nextRunAt))
      : "не назначено"
    const kind = intent.mode === "condition" ? "Мониторинг" : "Задача"
    return [
      "✅ " + kind + " создан.",
      "",
      "**Следующий запуск:** " + next + " (" + timeZone + ")",
      "**Task ID:** " + task.id,
      task.schedule.kind === "once" ? "**Повтор:** один раз" : "**Повтор:** " + task.schedule.kind,
    ].join("\n")
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return "Не удалось создать задачу: " + message.slice(0, 700)
  }
}

