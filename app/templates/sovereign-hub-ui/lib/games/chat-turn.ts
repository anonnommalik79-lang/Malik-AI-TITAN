import { gameChatMessage, gameStudioTurn } from "./chat"
import { buildGame, GameStudioError, type GameModel, type GameStage } from "./studio"
import type { GameLocale, GameResult } from "./types"
import { gameLocale } from "./plan"

/**
 * One chat turn handled by Malik Game Studio: the person's chosen model (the
 * oil ensemble and MalikCoder hand it to the default model, as the site forge
 * does) designs and writes the game, the server checks and runs it in an
 * isolated process, and progress is reported as the work happens.
 */

const MODEL_EXCEPTIONS = new Set(["malik-oil-1tb", "malik-coder-32b"])
const GAME_POLISH_WINDOW_MS = 6 * 60_000

export type GameTurnResult = { content: string; result: GameResult | null; mode: "new" | "edit"; failed?: string }

const PROGRESS: Record<GameStage, Record<GameLocale, string>> = {
  plan: { ru: "Проектирую игру: жанр, механики, уровни и стиль", kk: "Ойынды жобалаймын: жанр, механика, деңгейлер", en: "Designing the game: genre, mechanics, levels and look" },
  code: { ru: "Пишу код игры", kk: "Ойын кодын жазамын", en: "Writing the game code" },
  compact: { ru: "Собираю облегчённую версию", kk: "Жеңіл нұсқасын құрастырып жатырмын", en: "Building a lighter edition" },
  fallback: { ru: "Готовлю базовую игровую версию", kk: "Ойынның негізгі нұсқасын дайындап жатырмын", en: "Preparing the built-in playable edition" },
  continue: { ru: "Ответ модели оборвался — дописываю код с места обрыва", kk: "Модель жауабы үзілді — кодты үзілген жерінен жалғастырамын", en: "The model's reply was cut off — continuing the code from that point" },
  check: { ru: "Проверяю синтаксис и безопасность кода", kk: "Синтаксис пен қауіпсіздікті тексеремін", en: "Checking syntax and safety" },
  run: { ru: "Запускаю игру в изолированной песочнице: 600 кадров с управлением", kk: "Ойынды оқшауланған құмсалғышта іске қосамын", en: "Running the game in an isolated sandbox: 600 frames with input" },
  repair: { ru: "Исправляю найденные при прогоне ошибки", kk: "Табылған қателерді түзетемін", en: "Fixing what the run found" },
  polish: { ru: "Игра работает — добавляю глубину: врагов, боссов, бонусы и эффекты", kk: "Ойын жұмыс істейді — тереңдік қосамын: жаулар, бастықтар, бонустар", en: "The game runs — adding depth: enemies, bosses, power-ups and effects" },
  page: { ru: "Собираю страницу игры", kk: "Ойын бетін жинаймын", en: "Building the game page" },
}

const FAILED: Record<GameLocale, string> = {
  ru: "Генерация кода игры прервалась. Попробуйте повторить запрос.",
  kk: "Ойын кодын жасау үзілді. Сұрауды қайталап көріңіз.",
  en: "Game code generation was interrupted. Try the request again.",
}

const CHECK_FAILED: Record<GameLocale, string> = {
  ru: "Версии игры не прошли проверку кода или запуска. Попробуйте сократить список механик.",
  kk: "Ойын нұсқалары код немесе іске қосу тексеруінен өтпеді. Механикалар тізімін қысқартып көріңіз.",
  en: "The game versions failed the code or runtime checks. Try requesting fewer mechanics.",
}

export async function runGameStudioTurn(input: {
  prompt: string
  body: any
  modelId: string
  defaultModelId: string
  allowCatalog?: boolean
  signal?: AbortSignal
  onProgress?: (progress: { phase: string; text: string }) => void
}): Promise<GameTurnResult | null> {
  const turn = gameStudioTurn(input.prompt, { messages: input.body?.messages || input.body?.history, attachments: input.body?.attachments })
  if (!turn) return null
  const locale = turn.kind === "edit" ? turn.plan.locale : gameLocale(input.prompt)
  const modelId = MODEL_EXCEPTIONS.has(input.modelId) ? input.defaultModelId : input.modelId
  const model: GameModel = async ({ system, prompt, taskPrompt, maxTokens, temperature, signal }) => {
    const { runStrictMalikModel } = await import("@/lib/server/malik-model-router")
    const answer = await runStrictMalikModel({ modelId: modelId as never, prompt, taskPrompt: taskPrompt || input.prompt, ...(modelId === "malik-turbo" ? { turboLane: "code" as const } : {}), systemPrompt: system, maxTokens, temperature, reasoningEffort: "low", allowCatalog: input.allowCatalog, signal })
    return answer?.content || null
  }
  const { smokeRunGame } = await import("./smoke")
  try {
    const result = await buildGame({
      prompt: input.prompt,
      model,
      smoke: (plan, logic, signal) => smokeRunGame(plan, logic, { signal }),
      signal: input.signal,
      // A polish pass may start only while there is room left in the chat's game deadline.
      polishUntil: Date.now() + GAME_POLISH_WINDOW_MS,
      ...(turn.kind === "edit" ? { base: { plan: turn.plan, logic: turn.logic, version: turn.version } } : {}),
      onStage: (stage, detail) => {
        const text = PROGRESS[stage][locale]
        input.onProgress?.({ phase: "game-studio", text: detail?.round ? `${text} (${detail.round}/${detail.of})` : text })
      },
    })
    if (!result.ok) return { content: CHECK_FAILED[locale], result: null, mode: turn.kind, failed: "GAME_CHECK_FAILED" }
    return { content: gameChatMessage(result, turn.kind), result, mode: turn.kind }
  } catch (error) {
    if (input.signal?.aborted) throw error
    if (error instanceof GameStudioError) return { content: FAILED[locale], result: null, mode: turn.kind, failed: error.code }
    throw error
  }
}
