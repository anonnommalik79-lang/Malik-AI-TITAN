/** Keep local artifacts out of unfinished model code or an existing composition. */
export function canAppendLocalVisual(answer: string): boolean {
  if (!answer.trim() || /(?:malik-ui|malik-visual)/iu.test(answer)) return false
  let open: { marker: string; size: number } | null = null
  for (const line of answer.split(/\r?\n/u)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line)
    if (!marker) continue
    if (!open) open = { marker: marker[1][0], size: marker[1].length }
    else if (open.marker === marker[1][0] && marker[1].length >= open.size && !marker[2].trim()) open = null
  }
  return open === null
}
