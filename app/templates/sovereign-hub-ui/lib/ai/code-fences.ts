export function codeFenceStart(line: string) {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line)
  if (!match || match[1][0] === "`" && match[2].includes("`")) return null
  return { marker: match[1], info: match[2].trim() }
}

export function codeFenceEnd(line: string, marker: string) {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/u.exec(line)
  return Boolean(match && match[1][0] === marker[0] && match[1].length >= marker.length)
}

export function codeFences(markdown: string) {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n")
  const blocks: { start: number; end: number; marker: string; info: string; closed: boolean; source: string }[] = []
  for (let index = 0; index < lines.length; index++) {
    const fence = codeFenceStart(lines[index])
    if (!fence) continue
    const start = index
    while (++index < lines.length && !codeFenceEnd(lines[index], fence.marker)) {}
    blocks.push({ ...fence, start, end: index, closed: index < lines.length, source: lines.slice(start + 1, index).join("\n") })
  }
  return blocks
}
