import type { ForgeResult } from "./index"

const COPY = {
  ru: {
    title: "Инструкция к сайту", pages: "Страницы", open: "Запуск и редактирование", checks: "Что проверено",
    usage: "Скачайте index.html из панели сайта и откройте файл в браузере. Настройки контактов находятся в window.SITE_CONFIG. Если в проекте есть примеры контактов, замените их и проверьте формы на телефоне и компьютере.",
    pass: "Статическая проверка HTML пройдена.", fail: "Статическая проверка HTML выявила замечания.",
    limits: "Сервер не выполнял публикацию, подключение оплаты или проверку сайта в браузере. Настоящие контакты и работу внешних сервисов нужно проверить отдельно.",
  },
  en: {
    title: "Site guide", pages: "Pages", open: "Opening and editing", checks: "Verification",
    usage: "Download index.html from the site panel and open it in a browser. Contact settings are in window.SITE_CONFIG. Replace any sample contacts and test the forms on a phone and on a desktop.",
    pass: "Static HTML validation passed.", fail: "Static HTML validation reported issues.",
    limits: "This step did not publish the site, connect payments, or run browser tests. Verify real contact details and external integrations separately.",
  },
  kk: {
    title: "Сайт нұсқаулығы", pages: "Беттер", open: "Ашу және өңдеу", checks: "Тексеру",
    usage: "Сайт панелінен index.html файлын жүктеп, браузерде ашыңыз. Байланыс баптаулары window.SITE_CONFIG ішінде. Үлгі деректерді ауыстырып, пішіндерді телефонда және компьютерде тексеріңіз.",
    pass: "HTML статикалық тексеруден өтті.", fail: "HTML статикалық тексеруде ескертулер табылды.",
    limits: "Бұл қадамда сайт жарияланған жоқ, төлем қосылған жоқ, браузерлік сынақ орындалған жоқ. Нақты байланыстар мен сыртқы сервистерді бөлек тексеріңіз.",
  },
} as const

// Render only the real job's identity and pages, not instructions or claims
// sourced from the generated HTML or the user's optional second task.
export function forgeGuideMarkdown(result: ForgeResult) {
  const copy = COPY[result.plan.locale]
  const title = String(result.plan.brand.name || "Malik AI").replace(/[\p{Cc}\p{Cf}#*<>\x60[\]]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 80) || "Malik AI"
  const pages = result.pages.filter(page => /^[a-z][a-z0-9-]{0,48}$/i.test(page))
  return [`# ${copy.title}: ${title}`, "", `## ${copy.pages}`, "", ...pages.map(page => `- ${page}`),
    "", `## ${copy.open}`, "", copy.usage, "", `## ${copy.checks}`, "", result.quality.ok ? copy.pass : copy.fail, "", copy.limits].join("\n")
}
