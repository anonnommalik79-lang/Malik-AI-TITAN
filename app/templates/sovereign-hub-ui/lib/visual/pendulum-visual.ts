import { canAppendLocalVisual } from "../generative-ui/local-visual"
import { plainVisualReason } from "../generative-ui/presentation-policy"

/** Flash's browser provider does not receive the native Visual Engine recipe.
 * Provide the existing labelled local simulation for a request without any
 * literal values. Never replace supplied values with an assumed example. */
export function pendulumExampleSuffix(question: string, answer: string) {
  const prompt = question.trim()
  const bare = /^(?:(?:покажи|сделай|создай)\s+)?(?:интерактивный\s+)?симулятор\s+(?:(?:простого|математического)\s+)?маятника[.!?]?$/iu.test(prompt)
    || /^(?:(?:show|create|build)\s+(?:me\s+)?(?:an?\s+)?)?(?:interactive\s+)?(?:simple\s+)?pendulum\s+simulator[.!?]?$/iu.test(prompt)
    || /^(?:қарапайым\s+)?маятник\s+симуляторын\s+көрсет[.!?]?$/iu.test(prompt)
  if (!bare || plainVisualReason(prompt) || !canAppendLocalVisual(answer)) return ""
  const block = {
    version: 2, type: "calculator", model: "simple-pendulum", dataKind: "example",
    title: /^[a-z]/iu.test(prompt) ? "Simple pendulum · illustrative example" : /көрсет/iu.test(prompt) ? "Қарапайым маятник · оқу үлгісі" : "Простой маятник · учебный пример",
    inputs: { lengthM: { value: 1 }, gravity: { value: 9.81 }, angleDegrees: { value: 10 } },
  }
  return "\n\n```malik-visual\n" + JSON.stringify(block) + "\n```"
}
