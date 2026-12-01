// Loaded by Node only for local QA. The real app endpoint, entitlement,
// structured output validation and browser renderer still run unmodified.
const originalFetch = globalThis.fetch
globalThis.fetch = async function (input, init) {
  if (String(input) !== "https://api.groq.com/openai/v1/chat/completions" || process.env.GROQ_API_KEY !== "test-code-video-fixture") {
    return originalFetch(input, init)
  }
  init?.signal?.throwIfAborted()
  const { cases } = await import("./code-video.mjs")
  const { messages } = JSON.parse(init.body)
  const request = JSON.parse(messages.at(-1).content)
  const match = cases.find(item => request.brief === item.prompt || request.plan?.title === item.title || request.previousPlan?.title === item.title)
    ?? (request.brief === "Кольца Сатурна" ? cases[0] : undefined)
  if (!match) return Response.json({ error: { message: "Unknown fixture" } }, { status: 400 })
  let value
  if (request.required) {
    const plan = structuredClone(match.plan)
    const changed = request.previousPlan ? ["s2"] : plan.scenes.map(item => item.id)
    if (request.previousPlan) {
      plan.scenes[1].title = "Обновлённая сцена"
      plan.scenes[1].direction = request.brief
    }
    value = { plan, changed }
  } else {
    const code = Object.fromEntries(request.renderOnly.map(id => [id, match.code[id]]))
    if (match.id === "football" && !request.report) code.s2 = "return function render(t) {};"
    if (request.report && !request.report.some(item => item.id === "s2" && /black or uniform/.test(item.issue))) throw new Error("Expected a black-frame repair report.")
    if (request.brief === "замени 2-ю сцену") code.s2 = match.code.s2.replace("Горизонт событий", "Аккреционный диск")
    value = { code }
  }
  return Response.json({ choices: [{ message: { content: JSON.stringify(value) } }], usage: { total_tokens: 100 } })
}
