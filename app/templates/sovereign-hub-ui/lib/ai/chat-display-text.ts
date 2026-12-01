// Shared client display guard. Do not treat standalone valid Unicode letters as encoding errors.
function isBadDisplayText(value: string, chatView: boolean) {
  const text = String(value || "")
  // Code, JSON and CSV naturally contain many commas. Quality heuristics must
  // inspect prose only or a valid downloadable answer can disappear entirely.
  const prose = text.replace(/```[\s\S]*?(?:```|$)/g, "")
  const commaCount = (prose.match(/,/g) || []).length
  // Comma *spam* is commas with almost nothing between them. A long, normal
  // Russian answer easily has 25+ commas (about one per eight words), and the
  // old absolute limit silently wiped every detailed answer \u2014 mid-stream too.
  const wordCount = (prose.match(/[\p{L}\p{N}]+/gu) || []).length
  const commaSpam = commaCount >= 25 && commaCount > wordCount * 0.6
  // Same idea for the "per-per-per" loop: "performance", "percent" and
  // "period" are ordinary words in a long English answer.
  const perSpamCount = (prose.match(/\bper[-\w]*/gi) || []).length
  const perSpam = perSpamCount >= 5 && perSpamCount > wordCount * 0.2
  const badMarks = [
    "\u0420\u045F", "\u0420\u0491", "\u0420\u0451", "\u0420\u00B0", "\u0420\u00B5", "\u0421\u0453", "\u0421\u201A", "\u0421\u0152",
    "\u0413\u0452", "\u0413\u2018", "\u0413\u045E"
  ]

  return (
    !text.trim() ||
    badMarks.some((mark) => text.includes(mark)) ||
    /CURRENT\s+(USER|TIME|DATE|YEAR|LANGUAGE|DOMAIN|CONTEXT):/i.test(text) ||
    (chatView && (/\[(SOVEREIGN_MALIK_AI_RUNTIME|CHAT_MODE|MALIK_SOVEREIGN_DASHBOARD_KERNEL_V2|MALIK_RESPONSE_DEPTH_[A-Z]+)\]/i.test(text) || /Mode:\s*choose\s+(chat|code|canvas|Codex|media)\s+flow/i.test(text))) ||
    /^\s*(START:|BEGIN:|END:)\s*$/i.test(text) ||
    /^[,;:]/.test(text.trim()) ||
    commaSpam ||
    perSpam
  )
}

export function cleanDashboardAIText(value: string) {
  const text = String(value || "").trim()
  return isBadDisplayText(text, false) ? "" : text
}

export function cleanChatViewText(value: string) {
  const text = String(value || "").trim()
  return isBadDisplayText(text, true) ? "" : text
}
