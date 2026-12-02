type Lang = "ru" | "kk" | "en"

const briefs = {
  ton: {
    kind: "ton",
    titles: {
      ru: ["TON 618", "Аккреционный диск", "Гравитационная линза", "Свет у края тени", "Солнечная система", "Тень TON 618"],
      kk: ["TON 618", "Аккрециялық диск", "Гравитациялық линза", "Көлеңке шетіндегі жарық", "Күн жүйесі", "TON 618 көлеңкесі"],
      en: ["TON 618", "Accretion disk", "Gravitational lens", "Light at the edge", "Solar System", "The shadow of TON 618"],
    },
  },
  magnetar: {
    kind: "magnetar",
    titles: {
      ru: ["Магнетар", "Магнитное поле", "Вспышка"],
      kk: ["Магнетар", "Магнит өрісі", "Жарқыл"],
      en: ["Magnetar", "Magnetic field", "Flare"],
    },
  },
  football: {
    kind: "football",
    titles: {
      ru: ["Разбег", "Удар", "Гол!"],
      kk: ["Екпін", "Соққы", "Гол!"],
      en: ["Run-up", "The shot", "Goal!"],
    },
  },
  orbit: {
    kind: "orbit",
    titles: {
      ru: ["Орбитальное движение", "Плоскость орбиты", "Траектория"],
      kk: ["Орбиталық қозғалыс", "Орбита жазықтығы", "Траектория"],
      en: ["Orbital motion", "The orbital plane", "Trajectory"],
    },
  },
  wave: {
    kind: "wave",
    titles: {
      ru: ["Волновое движение", "Амплитуда", "Волна во времени"],
      kk: ["Толқын қозғалысы", "Амплитуда", "Толқынның өзгеруі"],
      en: ["Wave motion", "Amplitude", "A wave over time"],
    },
  },
  ad: {
    kind: "ad",
    titles: {
      ru: ["Представляем", "В центре внимания", "Узнайте больше"],
      kk: ["Таныстырамыз", "Назарда", "Толығырақ"],
      en: ["Introducing", "In focus", "Discover more"],
    },
  },
} as const

const scaleLabels = {
  ru: ["Тень TON 618 и орбита Нептуна", "Орбиты показаны с увеличением"],
  kk: ["TON 618 көлеңкесі және Нептун орбитасы", "Орбиталар үлкейтіліп көрсетілген"],
  en: ["TON 618's shadow and Neptune's orbit", "Planetary orbits enlarged"],
} as const

const shotTransitions = ["fade", "fade", "flash", "wipe", "fade", "fade"] as const

export function localMotionProgram(prompt: string) {
  const lang: Lang = /[әғқңөұүһі]|бейне|жаса/iu.test(prompt) ? "kk" : /[а-яё]/iu.test(prompt) ? "ru" : "en"
  const subject = /\bton\s*[-–]?\s*618\b/iu.test(prompt) ? "ton"
    : /магнетар|magnetar/iu.test(prompt) ? "magnetar"
    : /футбол|football|soccer/iu.test(prompt) ? "football"
    : /орбит|orbit|күн жүйес/iu.test(prompt) ? "orbit"
    : /синус|sinus|waveform|sine\s+wave|волнов|толқын/iu.test(prompt) ? "wave"
    : /реклам|жарнама|commercial|advertis|\bproduct\s+(?:trailer|promo|ad)\b/iu.test(prompt) ? "ad"
    : null
  if (!subject) return null
  const { kind, titles } = briefs[subject]
  const product = subject === "ad" ? /[«"“]([^»"”\r\n]{1,36})[»"”]/u.exec(prompt)?.[1] : undefined
  return {
    audio: /без\s+(?:музыки|звука)|\b(?:mute|no (?:music|sound)|silent)\b|дыбыссыз/iu.test(prompt)
      ? "silent" as const : subject === "ton" ? "cinematic" as const : subject === "ad" ? "bright" as const : subject === "football" ? "pulse" as const : "ambient" as const,
    scenes: titles[lang].map((caption, shot) => ({
      caption: shot === 1 && product ? product : caption,
      kind,
      shot,
      transition: subject === "ton" ? shotTransitions[shot] : (["fade", "cut", "wipe"] as const)[shot % 3],
      ...(subject === "ton" && shot === 4 ? { labels: scaleLabels[lang] } : {}),
    })),
  }
}
