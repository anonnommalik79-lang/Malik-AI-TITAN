/**
 * The shape a question asks for, independent of its length.
 *
 * Shared by the answer prompt (how to write it) and the web policy (whether to
 * look it up): a short question about a whole subject or between named
 * contenders deserves both a full answer and current sources.
 */

function lowerOf(prompt: string) {
  return String(prompt || "").trim().toLowerCase()
}

/** Keep a greeting from becoming the subject of the question that follows it. */
export function withoutChatGreeting(prompt: string): string {
  const text = prompt.trim()
  const rest = text.replace(/^(?:(?:и\s+)?снова\s+)?(?:привет(?:ик)?|здравствуй(?:те)?|здрасьте|здаров[ао]|(?:с\s+добрым|доброе)\s+утро(?:м)?|добрый\s+(?:день|вечер)|салам(?:\s+алейкум)?|ассаламу\s+алейкум|сәлем(?:етсіз\s+бе)?|hello|hi|hey|good\s+(?:morning|afternoon|evening))(?=$|[\s,.!?…—-])[\s,.!?…—-]*/iu, "")
  if (rest === text) return text
  return rest.replace(/^(?:(?:мой\s+)?друг|дружище|брат(?:ан|ишка|ик)?|полковник|малик(?:\s+аи)?|malik(?:\s+ai)?|досым|бауырым|bro|buddy|friend|mate|there)(?=$|[\s,.!?…—-])[\s,.!?…—-]*/iu, "")
}

/** Short questions about the model selected in this chat. */
export function asksAssistantModel(prompt: string): boolean {
  const text = lowerOf(withoutChatGreeting(prompt))
    .replace(/\s+/gu, " ")
    .replace(/^(?:(?:а|ну|скажи(?:те)?|пожалуйста|please)[ ,]+)+/u, "")
    .replace(/(?:[, ]+(?:пожалуйста|please))?[?.! ]*$/u, "")
  return /^(?:(?:ты|вы|у тебя|у вас) какая (?:ии[- ]?)?модель|какая (?:ты|вы|у тебя|у вас) (?:ии[- ]?)?модель|какая (?:ии[- ]?)?модель (?:ты|вы|у тебя|у вас)|что (?:ты|вы) за модель)$/u.test(text)
    || /^(?:(?:ты|вы) на какой модели (?:работаешь|работаете)|на какой модели (?:ты|вы) (?:работаешь|работаете)|какую модель (?:ты|вы) используе(?:шь|те))$/u.test(text)
    || /^(?:what|which) (?:ai |language )?model (?:are you|do you use|are you using|are you running)$/u.test(text)
    || /^(?:(?:сен )?(?:қай|қандай) модель(?:сің|сіз)?|сен (?:қай|қандай) модель қолданасың)$/u.test(text)
}

/**
 * «скажи про второго президента», «кто такой Илон Маск», «tell me about
 * Kazakhstan». Not «что такое рендер» - a definition stays a definition - and
 * not «расскажи о себе», which is about Malik AI.
 */
export function asksSubjectOverview(prompt: string): boolean {
  const lower = lowerOf(prompt)
  if (/(?:про|о|обо)\s+(?:себя|себе|тебя|тебе|вас|вам)(?:[\s,.!?]|$)|about (?:you|yourself)/u.test(lower)) return false
  return /(?:^|[\s,.!?])(?:расскажи|скажи|напиши|поведай|опиши|дай\s+(?:инфу|информацию|справку))\s+(?:мне\s+|нам\s+|пожалуйста\s+)?(?:про|о|об|обо)\s+\p{L}|(?:^|\s)кто\s+(?:такой|такая|такие|был|была|были|является)(?:[\s,.!?]|$)|биограф|(?:^|\s)истори[яюи]\s+(?!болезн|браузер|чата|сообщен|переписк|заказ|изменен)\p{L}|(?:^|\s)обзор|tell me about|who (?:is|was|are|were)\s|overview of|history of|biography|туралы|кім\s+болған/u.test(lower)
}

/** «сравни X и Y», «X vs Y», «что лучше X или Y» - but not «как лучше: позвонить или написать». */
export function asksHeadToHead(prompt: string): boolean {
  const lower = lowerOf(prompt)
  const comparesOptions = /сравн|разниц|лучше|versus|\bvs\b|compare|отлич|против|круче|сильнее/u.test(lower)
  const namesContenders = /\svs\.?\s|\sversus\s|\sпротив\s|сравн\p{L}*\s+.+\s(?:и|с|со|and|with)\s+\S|разниц\p{L}*\s+между|compare\s+.+\s(?:and|with|to)\s+\S|\S\s+или\s+\S|\S\s+or\s+\S/u.test(lower)
  return comparesOptions && namesContenders && !/^(?:как|когда|где)\s+лучше|how (?:should|to|do) /u.test(lower)
}

/** «какой ноутбук купить до 400 тысяч», «best phone to buy 2026»: prices and models change. */
export function asksPurchaseAdvice(prompt: string): boolean {
  const lower = lowerOf(prompt)
  return /(?:какой|какую|какое|какие|что)\s+(?:\p{L}+\s+){0,3}(?:купить|выбрать|взять|брать)(?![\p{L}])|(?:посоветуй|подскажи|порекомендуй)\s+(?:\p{L}+\s+){0,2}(?:ноутбук|телефон|смартфон|наушник|планшет|машин|авто|монитор|видеокарт|процессор|камер|часы|телевизор|пылесос)|(?:best|which)\s+(?:\w+\s+){0,3}(?:to\s+buy|should\s+i\s+buy)/u.test(lower)
}
