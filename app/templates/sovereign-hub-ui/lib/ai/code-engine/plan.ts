import { isFlashCodingRequest } from "../malik-flash-intent"
import { isCodeRequest, isTinyCodeRequest } from "../request-kind"
import { explicitlyRequestsPackagedProject } from "../../chat-code-routing"
import { briefNeedsDeep } from "../brief-quality"
import { instructionText, type ConversationIntent } from "../conversation-intent"

export type CodeTurnPlan = { path: "fast" | "standard" | "deep"; action: "explain" | "generate" | "execute"; repair: boolean }

const execution = /^(?:(?:пожалуйста|please)\s+)?(?:запусти|выполни|протестируй|run|execute|test|іске\s+қос|орында)(?!\p{L})|(?:\b(?:and\s+run|and\s+execute|run\s+the\s+tests)\b|(?:и\s+запусти|и\s+выполни\s+(?:код|скрипт|программу)|сынақтан\s+өткіз))(?!\p{L})/iu
const explanation = /^(?:объясни|почему|что\s+делает|зачем|как\s+работает|explain|why|what\s+does|how\s+does|түсіндір|қалай\s+жұмыс)(?!\p{L})/iu
const deep = /(?:многофайлов|репозитор|архитектур|multi[- ]file|monorepo|repository|architecture|integration tests?|интеграционн\p{L}*\s+тест)/iu
const kazakhCodeAction = /(?<!\p{L})(?:код|скрипт|бағдарлама)\s+(?:жаз|жаса|түзет)(?!\p{L})/iu
const languages = /(?<![\p{L}\p{N}])(?:c\+\+|c#|c99|c11|java|kotlin|swift|golang|rust|php|ruby|lua|dart|flutter|matlab|powershell|assembly|solidity|bash|json|yaml|xml)(?![\p{L}\p{N}])/iu
const noExecution = /(?:не\s+(?:запускай|выполняй|тестируй)|do\s+not\s+(?:run|execute|test)|without\s+(?:running|executing|testing)|іске\s+қоспа)/iu
const codeAction = /(?<!\p{L})(?:напиши|проверь|создай|перепиши|исправь|разработай|скомпилируй|жаз|жаса|түзет|write|create|build|check|fix|debug|compile|implement)(?!\p{L})/iu

export function requiresCodeDelivery(prompt: string) {
  if (isFlashCodingRequest(prompt)) return true
  const instructions = instructionText(prompt)
  if (explanation.test(instructions)) return false
  return kazakhCodeAction.test(instructions) || codeAction.test(instructions) && languages.test(instructions)
    || execution.test(instructions) && !noExecution.test(instructions) && isCodeRequest(prompt)
}

export function planCodeTurn(input: { prompt: string; intent?: ConversationIntent; flash?: boolean; attachments?: readonly unknown[] }): CodeTurnPlan | null {
  const { prompt, intent, flash, attachments } = input
  if (intent && ["document", "image", "video"].includes(intent.target)) return null
  if (intent?.requirements.presentation === "json" || explicitlyRequestsPackagedProject(prompt)) return null
  const wantsCode = intent?.target === "code" || intent?.target === "website" || requiresCodeDelivery(prompt)
  const instructions = instructionText(prompt)
  const wantsExecution = execution.test(instructions) && !noExecution.test(instructions) && (wantsCode || isCodeRequest(prompt))
    && !explanation.test(instructions)
  if (!wantsCode && !wantsExecution) return isCodeRequest(prompt) && explanation.test(prompt.trimStart())
    ? { path: "fast", action: "explain", repair: false } : null
  const path = flash || isTinyCodeRequest(prompt, attachments) ? "fast" : briefNeedsDeep(prompt) || deep.test(prompt) ? "deep" : "standard"
  const action = wantsExecution ? "execute" : explanation.test(prompt.trimStart()) ? "explain" : "generate"
  return { path, action, repair: path !== "fast" && action !== "explain" }
}
