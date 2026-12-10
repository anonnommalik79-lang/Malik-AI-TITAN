import type { GameLocale, GamePlan } from "./types"

type Question = { question: string; options: string[]; answer: number; explanation: string }
type ReadyGame = { plan: GamePlan; logic: string }

const LEARNING = /(?<!\p{L})(?:уч[её]б\p{L}*|обуч\p{L}*|изуч\p{L}*|викторин\p{L}*|квиз\p{L}*|quiz|trivia|learn\p{L}*|education\p{L}*|study|practice|үйрен\p{L}*|оқу\p{L}*|білім\p{L}*|сұрақтар)(?!\p{L})/iu
const PROGRAMMING = /пр[оа]гр[ао]м|programming|coding|javascript|python|алгоритм|бағдарламалау/iu
const MATH = /математик|арифметик|arithmetic|math\b|есептер/iu

export const learningGameRequest = (prompt: string) => LEARNING.test(prompt)

export const GAME_QUESTIONS_SYSTEM = [
  "Choose the subject, teaching language and difficulty from the original user request.",
  "Return one JSON object with title and questions. Each of 5 to 8 questions has question, options (2 to 4 short distinct strings), answer (zero-based integer index), explanation.",
  "Ask verifiable questions with one correct option. Add a short explanation. Each example must be self-contained and relevant to the actual subject.",
  "For programming, trace short examples by hand and give their exact result. Name the language where needed. Use plain text without markup or links.",
].join("\n")

const TEXT = {
  ru: { quiz: "Учебная викторина", code: "Лаборатория кода", logic: "Разминка на логику", pick: "Выбрать ответ", next: "Дальше", correct: "Верно", wrong: "Разбор ответа", goal: "Ответь на вопросы и разберись, как получился ответ.", arcade: "Орбита маяков", racing: "Ночная трасса", move: "Движение", collect: "Собери все маяки и обходи помехи.", raceGoal: "Собери контрольные точки и обходи препятствия.", stage: "Этап", finish: "Маршрут завершён" },
  kk: { quiz: "Оқу викторинасы", code: "Код зертханасы", logic: "Логикалық жаттығу", pick: "Жауап таңдау", next: "Келесі", correct: "Дұрыс", wrong: "Жауап талдауы", goal: "Сұрақтарға жауап беріп, түсіндірмені оқы.", arcade: "Шамшырақтар орбитасы", racing: "Түнгі жол", move: "Қозғалыс", collect: "Шамшырақтарды жинап, кедергілерден айналып өт.", raceGoal: "Бақылау нүктелерін жинап, кедергілерден айналып өт.", stage: "Кезең", finish: "Бағыт аяқталды" },
  en: { quiz: "Learning quiz", code: "Code Lab", logic: "Logic warm-up", pick: "Choose an answer", next: "Next", correct: "Correct", wrong: "Answer explained", goal: "Answer the questions and read the explanation.", arcade: "Beacon Orbit", racing: "Night Circuit", move: "Move", collect: "Collect the beacons and avoid the obstacles.", raceGoal: "Collect the checkpoints and avoid the obstacles.", stage: "Stage", finish: "Course complete" },
} satisfies Record<GameLocale, Record<string, string>>

const PROMPTS = {
  ru: ["Какое число выведет этот код JavaScript?", "Выбери результат выражения.", "Складываем", "Умножение выполняется перед сложением."],
  kk: ["Бұл JavaScript коды қандай сан шығарады?", "Өрнектің нәтижесін таңда.", "Қосамыз", "Көбейту қосудан бұрын орындалады."],
  en: ["What number will this JavaScript code print?", "Choose the result of this expression.", "Add", "Multiply before adding."],
}

const CODE_EXPLANATIONS = {
  ru: ["Условие истинно, выполняется первая ветка.", "Индексация начинается с нуля, поэтому индекс 1 — второй элемент.", "На каждой итерации прибавляется текущее число."],
  kk: ["Шарт ақиқат, сондықтан бірінші тармақ орындалады.", "Индекстер нөлден басталады, сондықтан 1 — екінші элемент.", "Әр қайталауда ағымдағы сан қосылады."],
  en: ["The condition is true, so the first branch runs.", "Indices start at zero, so index 1 selects the second item.", "Each iteration adds the current number."],
}

const plain = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().replace(/\s+/gu, " ").slice(0, max) : ""
const jsData = (value: unknown) => JSON.stringify(value).replace(/</gu, "\\u003c")

function modelQuestions(raw: unknown) {
  const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : {}
  const seen = new Set<string>()
  const questions: Question[] = []
  for (const entry of Array.isArray(value.questions) ? value.questions.slice(0, 12) : []) {
    if (!entry || typeof entry !== "object" || !Array.isArray(entry.options) || entry.options.length < 2 || entry.options.length > 4) continue
    const question = plain(entry.question, 142)
    const explanation = plain(entry.explanation, 137)
    const options: string[] = entry.options.map((option: unknown) => plain(option, 54))
    if (!question || !explanation || options.some(option => !option) || new Set(options.map(option => option.toLowerCase())).size !== options.length
        || !Number.isInteger(entry.answer) || entry.answer < 0 || entry.answer >= options.length || seen.has(question.toLowerCase())) continue
    seen.add(question.toLowerCase())
    questions.push({ question, options, answer: entry.answer, explanation })
  }
  return { title: plain(value.title, 46), questions: questions.slice(0, 8) }
}

function basicQuestions(locale: GameLocale, code: boolean, python: boolean): Question[] {
  const words = PROMPTS[locale]
  const codePrompt = python ? words[0].replace("JavaScript", "Python") : words[0]
  return Array.from({ length: 6 }, (_, index) => {
    const a = index + 2
    const b = index % 3 + 3
    const complex = index % 2 === 1
    let answer = complex ? a + b * 2 : a + b
    const expression = complex ? a + " + " + b + " × 2" : a + " + " + b
    let explanation = (complex ? words[3] : words[2] + " " + a + " + " + b + ".") + " " + expression + " = " + answer + "."
    let codeText = python
      ? (complex ? `print(${a} + ${b} * 2)` : `x = ${a}; x += ${b}; print(x)`)
      : (complex ? `console.log(${a} + ${b} * 2)` : `let x = ${a}; x += ${b}; console.log(x)`)
    if (code && index >= 3) {
      const examples = python
        ? ["print(7 if 3 > 2 else 4)", "print([3, 9, 12][1])", "print(sum(range(1, 4)))"]
        : ["console.log(3 > 2 ? 7 : 4)", "console.log([3, 9, 12][1])", "let s = 0; for (let i = 1; i <= 3; i++) s += i; console.log(s)"]
      codeText = examples[index - 3]
      answer = [7, 9, 6][index - 3]
      explanation = CODE_EXPLANATIONS[locale][index - 3]
    }
    const options = [answer + 1, answer - 1, answer + 3]
    const answerIndex = (index * 3 + 1) % 4
    options.splice(answerIndex, 0, answer)
    return { question: code ? codePrompt + " " + codeText : words[1] + " " + expression,
      options: options.map(String), answer: answerIndex, explanation }
  })
}

function lightPlan(base: GamePlan, updates: Partial<GamePlan>): GamePlan {
  return { ...base, engine: "2d", camera: undefined, input: "both", ...updates }
}

export function readyQuiz(base: GamePlan, prompt: string, raw: unknown) {
  const text = TEXT[base.locale]
  const fromModel = modelQuestions(raw)
  const authored = fromModel.questions.length >= 4
  const code = PROGRAMMING.test(prompt)
  const questions = authored ? fromModel.questions : basicQuestions(base.locale, code, /\bpython\b|питон/iu.test(prompt))
  const plan = lightPlan(base, {
    title: authored ? fromModel.title || text.quiz : code ? text.code : text.logic,
    genre: text.quiz, tagline: text.goal, goal: text.goal, lose: "", width: 700, height: 790, levels: 1, lives: 1,
    systems: ["quiz"], controls: [{ keys: "1–4 / tap", action: text.pick }, { keys: "Enter", action: text.next },
      ...base.controls.filter(control => /^(?:P \/ Esc|M)$/u.test(control.keys))],
    touch: { joystick: false, buttons: [] },
    theme: { ...base.theme, backdrop: "neon", font: "round", mood: "none" },
  })
  const logic = "const QUESTIONS = " + jsData(questions) + "\nconst L = " +
    jsData({ pick: text.pick, next: text.next, correct: text.correct, wrong: text.wrong }) + String.raw`
const state = { index: 0, choice: -1 };
function lines(draw, text, x, y, size, max, color) {
  const rows = [""];
  for (const word of text.split(" ")) {
    const i = rows.length - 1;
    if (rows[i] && rows[i].length + word.length + 1 > max) rows.push(word);
    else rows[i] += (rows[i] ? " " : "") + word;
  }
  rows.slice(0, 4).forEach((row, i) => draw.text(row, x, y + i * (size + 5), { size, color }));
}
MalikGame.define({
  start(api) {
    state.index = 0;
    state.choice = -1;
    api.setStatus("1 / " + QUESTIONS.length);
  },
  update(dt, api) {
    const q = QUESTIONS[state.index], p = api.pointer;
    if (state.choice < 0) {
      const key = q.options.findIndex((_, i) => api.rawPressed("Digit" + (i + 1)));
      const touched = p.pressed && p.x >= 34 && p.x <= api.W - 34 ? Math.floor((p.y - 285) / 71) : -1;
      const choice = key >= 0 ? key : touched;
      if (choice >= 0 && choice < q.options.length) {
        state.choice = choice;
        const correct = choice === q.answer;
        if (correct) api.addScore(10);
        api.sfx(correct ? "coin" : "click");
        api.setStatus((correct ? L.correct : L.wrong) + " · " + (state.index + 1) + " / " + QUESTIONS.length);
      }
      return;
    }
    if (api.rawPressed("Enter") || api.pressed("action") || (p.pressed && p.y >= 700 && p.x >= 34 && p.x <= api.W - 34)) {
      if (state.index + 1 === QUESTIONS.length) { api.win(api.score / 10 + " / " + QUESTIONS.length); return; }
      state.index++;
      state.choice = -1;
      api.setStatus((state.index + 1) + " / " + QUESTIONS.length);
    }
  },
  draw(ctx, api) {
    const d = api.draw, c = api.colors, q = QUESTIONS[state.index], width = api.W - 68;
    d.gradient(24, 92, api.W - 48, api.H - 112, c.bg2, c.bg);
    d.bar(48, 117, api.W - 96, 6, (state.index + 1) / QUESTIONS.length, c.accent2, c.bg);
    d.text((state.index + 1) + " / " + QUESTIONS.length, 48, 149, { size: 22, color: c.accent2, weight: 700 });
    lines(d, q.question, 48, 183, 24, 47, c.fg);
    q.options.forEach((answer, i) => {
      const y = 285 + 71 * i;
      const border = state.choice < 0 ? api.rgba(c.fg, .18) : i === q.answer ? c.good : i === state.choice ? c.danger : api.rgba(c.fg, .18);
      d.roundRect(34, y, width, 62, 17, c.bg2, border, 2);
      d.circle(71, y + 31, 18, c.accent2);
      d.text(String(i + 1), 71, y + 32, { size: 19, align: "center", baseline: "middle", color: c.bg, weight: 800 });
      lines(d, answer, 104, y + 24, 21, 43, c.fg);
    });
    if (state.choice >= 0) {
      d.text(state.choice === q.answer ? L.correct : L.wrong, 48, 594, { size: 22, color: state.choice === q.answer ? c.good : c.accent2, weight: 800 });
      lines(d, q.explanation, 48, 618, 20, 53, c.fg);
      d.roundRect(34, 706, width, 51, 14, c.accent2);
      d.text(L.next, api.W / 2, 733, { size: 23, color: c.bg, align: "center", baseline: "middle", weight: 800 });
    } else d.text(L.pick, 48, 603, { size: 21, color: c.muted });
  }
});`
  return { plan, logic, authored, generic: !authored && !code && !MATH.test(prompt) }
}

export function readyArcade(base: GamePlan, prompt: string): ReadyGame {
  const text = TEXT[base.locale]
  const racing = /гонк|гоноч|rac(?:e|ing)|rally|жарыс/iu.test(prompt) || base.systems?.includes("racing")
  const title = racing ? text.racing : text.arcade
  const goal = racing ? text.raceGoal : text.collect
  const plan = lightPlan(base, {
    title, genre: title, goal, tagline: goal, lose: "", width: 900, height: 560, levels: 3, lives: 3, systems: ["physics"],
    controls: [{ keys: "WASD / ↑ ↓ ← →", action: text.move }, ...base.controls.filter(control => /^(?:P \/ Esc|M)$/u.test(control.keys))],
    touch: { joystick: true, buttons: [] },
    theme: { ...base.theme, backdrop: racing ? "neon" : base.theme.backdrop, font: "tech" },
  })
  const logic = "const L = " + jsData({ stage: text.stage, finish: text.finish, racing: Boolean(racing) }) + String.raw`
const S = { hero: { x: 0, y: 0, r: 15 }, beacons: [], hazards: [], invulnerable: 0 };
MalikGame.define({
  start(api, level) {
    S.hero.x = api.W / 2; S.hero.y = api.H - 63;
    S.invulnerable = .45;
    const columns = 4 + level;
    S.beacons = Array.from({ length: columns }, (_, i) => ({ x: (i + 1) * api.W / (columns + 1), y: 118 + i % 3 * 100, r: 16, taken: false }));
    S.hazards = Array.from({ length: level + 2 }, (_, i) => ({ x: 130 + i * 155, y: 180 + (i % 3) * 90, r: 19 }));
    api.setStatus(L.stage + " " + level + " · " + columns);
  },
  update(dt, api) {
    const axis = api.axis(), hero = S.hero;
    hero.x = api.clamp(hero.x + axis.x * 310 * dt, 46, api.W - 46);
    hero.y = api.clamp(hero.y + axis.y * 310 * dt, 77, api.H - 40);
    S.invulnerable = Math.max(0, S.invulnerable - dt);
    for (const [i, hazard] of S.hazards.entries()) {
      hazard.x = 130 + i * 155 + Math.sin(api.time * (1.1 + api.level * .18) + i) * 50;
      if (S.invulnerable === 0 && api.circle(hero, hazard)) {
        api.loseLife();
        S.invulnerable = 1.1;
        hero.x = api.W / 2; hero.y = api.H - 63;
      }
    }
    for (const beacon of S.beacons) {
      if (!beacon.taken && api.circle(hero, beacon)) {
        beacon.taken = true;
        api.addScore(100, beacon.x, beacon.y);
        api.sfx("coin");
        api.particles(beacon.x, beacon.y, { count: 8, color: api.colors.accent2 });
        const left = S.beacons.filter(item => !item.taken).length;
        api.setStatus(L.stage + " " + api.level + " · " + left);
        if (!left) {
          if (api.level >= api.levels) api.win(L.finish);
          else api.nextLevel();
          return;
        }
      }
    }
  },
  draw(ctx, api) {
    const d = api.draw, c = api.colors, p = S.hero, w = api.W, h = api.H;
    d.gradient(30, 68, w - 60, h - 90, api.rgba(c.bg2, .65), api.rgba(c.bg, .9));
    d.roundRect(30, 68, w - 60, h - 90, 24, api.rgba(c.bg2,.16), api.rgba(c.accent,.4), 2);
    for (let i = 1; i <= 10; i++) {
      const x = i * w / 11;
      d.line(x, 81, x + (L.racing ? (x - w / 2) * .12 : 0), h - 35, api.rgba(c.accent,.18), 1);
    }
    for (const item of S.beacons) if (!item.taken) {
      const radius = 18 + 3 * Math.sin(api.time * 4 + item.x);
      d.ring(item.x, item.y, radius, c.accent2, 2);
      d.star(item.x, item.y, 9, 5, 4, c.good);
    }
    for (const o of S.hazards) {
      d.circle(o.x, o.y, o.r, api.rgba(c.danger,.25));
      d.ring(o.x, o.y, o.r, c.danger, 2);
      d.line(o.x - 8, o.y + 8, o.x + 8, o.y - 8, c.danger, 3);
    }
    d.circle(p.x, p.y + 7, 19, api.rgba(c.accent,.25));
    if (L.racing) {
      d.roundRect(p.x - 11, p.y - 16, 22, 33, 6, c.accent, c.fg, 2);
      d.roundRect(p.x - 6, p.y - 9, 12, 9, 3, c.bg2);
    } else d.poly([p.x,p.y-17,p.x+15,p.y+12,p.x,p.y+6,p.x-15,p.y+12], c.accent2, c.fg, 2);
  }
});`
  return { plan, logic }
}
