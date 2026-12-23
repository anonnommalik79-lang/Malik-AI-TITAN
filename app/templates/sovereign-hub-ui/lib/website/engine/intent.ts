export const MAX_WEBSITE_BRIEF_LENGTH = 28_000
const NEGATED_BUILD = /(?<!\p{L})(?:не\s+(?:создавай(?:те)?|делай(?:те)?|строй(?:те)?|генерируй(?:те)?)|(?:do not|don['’]t)\s+(?:create|build|make|generate))(?!\p{L})/iu

// Keep "do not build a website" out, without turning a design constraint such
// as "Build a website. Do not make the buttons red" into a refusal to build.
export function declinesWebsiteBuild(text: string): boolean {
  if (!NEGATED_BUILD.test(text)) return false
  const site = /(?:сайт|лендинг|приложени|интерфейс|проект|website|\bsite\b|web\s*app|landing\s*page|homepage|интернет-магазин|одностраничник)/iu
  let explicitBuild = false
  for (const clause of text.split(/[.!?;\n]/u)) {
    const denial = NEGATED_BUILD.exec(clause)
    if (!denial) {
      if (/^\s*(?:please\s+|пожалуйста[, ]+)?(?:создай(?:те)?|сделай(?:те)?|построй|разработай|build|create|make|design)(?!\p{L})/iu.test(clause) && site.test(clause)) explicitBuild = true
      continue
    }
    const object = clause.slice(denial.index + denial[0].length)
    // "Don't make the website red" changes a property of an already
    // requested site; it is not equivalent to "Don't make a website".
    // Never infer a positive build from a standalone negative constraint.
    if (explicitBuild && /(?:делай(?:те)?|make)$/iu.test(denial[0]) && !NEGATED_BUILD.test(object)) {
      const ruStyle = /^\s*(?:(?:этот|мой|наш)\s+)?(?:сайт|лендинг|интерфейс|проект)\s+(?:слишком\s+)?(?:[\p{L}-]+(?:ым|им)|без\s+анимации)(?!\p{L})/iu
      const enStyle = /^\s*(?:(?:the|a|this|my|our)\s+)?(?:website|site|homepage|landing\s+page)\s+(?:too\s+)?(?:red|blue|green|yellow|orange|purple|black|white|dark|light|bright|colorful|colourful|static|slow|heavy|cluttered|busy|inaccessible|unresponsive|look|feel)(?!\p{L})/iu
      if (ruStyle.test(object) || enStyle.test(object)) continue
    }
    if (site.test(object)
      || /^(?:\s*(?:это(?:го)?|его|так|it|anything))?\s*$/iu.test(object)) return true
  }
  return false
}

/** Creation intent wins over incidental dates and media words in a build brief. */
export function websiteIntent(prompt: string, hasProject = false): "create" | "edit" | "preview" | null {
  const text = String(prompt || "").replace(/```[\s\S]*?```/g, "").trim()
  if (!text || text.length > MAX_WEBSITE_BRIEF_LENGTH) return null
  const opening = text.split(/\r?\n/).filter(line => !/^\s*>/.test(line)).join(" ").slice(0, 2200)
  if (/^(?:как|почему|что такое|объясни|расскажи|how|why|what is|explain)(?!\p{L})/iu.test(opening)) return null
  // The requested object is an explanation/plan, not the website mentioned
  // inside it. Keep creation WITH plans/images distinct from a plan FOR a site.
  if (/^(?:напиши|сделай|подготовь|write|create|make)\s+(?:мне\s+)?(?:обзор|описание|статью|инструкцию|план|анализ|рассказ|стих|промпт|review|description|article|instructions|plan|analysis|story|poem|prompt)(?!\p{L})/iu.test(opening)) return null
  if (declinesWebsiteBuild(text)) return null
  if (/^(?:проверь|проанализируй|оцени|переведи|аудит|review|audit|translate)(?!\p{L})/iu.test(opening)) return null
  const site = /(?:сайт\p{L}*|лендинг\p{L}*|веб[- ]?приложени\p{L}*|веб[- ]?интерфейс\p{L}*|интерфейс|React[- ]?проект\p{L}*|website|\bsite\b|web\s*app|landing\s*page|homepage|сайтты)/iu
  const create = /(?:создай|создайте|сгенерируй|сгенерируйте|сделай|сделайте|собери|построй|разработай|сверстай|жаса|құр|\b(?:create|build|make|implement|design)\b)/iu
  const edit = /(?:добавь|измени|исправь|почини|замени|улучши|поменяй|удали|\b(?:add|change|fix|debug|replace|improve|remove)\b)/iu
  if (hasProject && /(?:открой|покажи|open|show).*(?:превью|предпросмотр|preview)/iu.test(opening)) return "preview"
  // An edit to an existing site takes precedence, but secondary requirements
  // after a complete creation directive ("Build a website. Add pricing.") do not.
  const firstDirective = opening.split(/[.!?;](?:\s|$)/u, 1)[0]
  if (edit.test(opening) && (hasProject || site.test(opening))
    && (hasProject || firstDirective === opening || edit.test(firstDirective) || !site.test(firstDirective)
      || !/(?:создай(?:те)?|сгенерируй(?:те)?|сверстай|собери|построй|разработай|\b(?:build|create|implement)\b)/iu.test(firstDirective))) return "edit"
  // «Create an image FOR my website» targets media, whereas «create a website
  // WITH images» targets a project. Co-occurrence alone is not creation intent.
  const target = site.exec(opening), media = /(?:фотографи|фото|картинк|изображени|видео|анимаци|\b(?:image|photo|video|animation|icon)\b)/iu.exec(opening)
  if (target && media && media.index < target.index && /(?:для|на|for|on)\s+(?:[\p{L}]+\s+){0,3}$/iu.test(opening.slice(media.index, target.index))) return null
  if (create.test(opening) && site.test(opening)) return "create"
  return null
}

export function lastWebsiteJob(messages: unknown): string | null {
  if (!Array.isArray(messages)) return null
  for (const message of [...messages].reverse().slice(0, 20)) {
    if (message?.role !== "assistant" || typeof message.content !== "string") continue
    const match = message.content.match(/```malik-project\s+([\s\S]*?)```/)
    if (!match) continue
    try {
      const id = JSON.parse(match[1]).id
      if (typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return id
    } catch { /* A partial fence is not a project. */ }
  }
  return null
}
