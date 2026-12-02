import "server-only"

export type CheckResult = { status: "pass" | "fail" | "unavailable"; tool?: string; message?: string }
type Parser = (text: string, path: string) => Promise<CheckResult>
type Language = { id: string; extension: string; aliases: readonly string[]; check?: Parser; runtime?: string }

const pass = (tool: string): CheckResult => ({ status: "pass", tool })
const fail = (tool: string, message: string): CheckResult => ({ status: "fail", tool, message: message.slice(0, 280) })

const typedSource: Parser = async (text, path) => {
  const { default: ts } = await import("typescript")
  const parsed = ts.transpileModule(text, {
    fileName: path,
    reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, allowJs: true },
  })
  const error = parsed.diagnostics?.find(item => item.category === ts.DiagnosticCategory.Error && item.file)
  if (!error) return pass("typescript")
  const position = error.file?.getLineAndCharacterOfPosition(error.start ?? 0)
  return fail("typescript", `${position ? `L${position.line + 1}:${position.character + 1} ` : ""}TS${error.code} ${ts.flattenDiagnosticMessageText(error.messageText, " ")}`)
}

const python: Parser = async text => {
  const { parser } = await import("@lezer/python")
  let offset = -1
  parser.parse(text).iterate({ enter(node) {
    if (node.type.isError && offset < 0) offset = node.from
  } })
  if (offset < 0) return pass("lezer-python")
  const lines = text.slice(0, offset).split("\n")
  return fail("lezer-python", `L${lines.length}:${lines.at(-1)!.length + 1} Python syntax error`)
}

const json: Parser = async (text, path) => {
  if (/(?:^|\/)(?:tsconfig[^/]*|jsconfig)\.json$/iu.test(path)) {
    const { default: ts } = await import("typescript")
    const result = ts.parseConfigFileTextToJson(path, text)
    return result.error ? fail("typescript", ts.flattenDiagnosticMessageText(result.error.messageText, " ")) : pass("typescript")
  }
  try {
    JSON.parse(text)
    return pass("json")
  } catch {
    return fail("json", "Invalid JSON syntax")
  }
}

const css: Parser = async text => {
  const { default: postcss } = await import("postcss")
  try {
    postcss.parse(text)
    return pass("postcss")
  } catch (error) {
    const diagnostic = error as { reason?: string; line?: number; column?: number }
    return fail("postcss", `L${diagnostic.line ?? 1}:${diagnostic.column ?? 1} ${diagnostic.reason || "Invalid CSS syntax"}`)
  }
}

const html: Parser = async text => {
  const { parse, parseFragment } = await import("parse5")
  let diagnostic: { code: string; startLine: number; startCol: number } | undefined
  const options = { onParseError: (error: NonNullable<typeof diagnostic>) => { diagnostic ??= error } }
  if (/^\s*<(?:!doctype|html)(?=[\s>])/iu.test(text)) parse(text, options)
  else parseFragment(text, options)
  const error = diagnostic as typeof diagnostic
  return error ? fail("parse5", `L${error.startLine}:${error.startCol} ${error.code}`) : pass("parse5")
}

const yaml: Parser = async text => {
  const { parseAllDocuments } = await import("yaml")
  const error = parseAllDocuments(text, { prettyErrors: false }).flatMap(document => document.errors)[0]
  return error ? fail("yaml", `${error.code}: ${error.message}`) : pass("yaml")
}

const xml: Parser = async text => {
  const { SaxesParser } = await import("saxes")
  const parser = new SaxesParser({ xmlns: true })
  let diagnostic = ""
  parser.on("error", error => { diagnostic ||= error.message })
  parser.write(text).close()
  return diagnostic ? fail("saxes", diagnostic) : pass("saxes")
}

const languages: readonly Language[] = [
  { id: "python", extension: "py", aliases: ["py", "python3"], check: python, runtime: "python" },
  { id: "javascript", extension: "js", aliases: ["js", "mjs", "cjs", "node", "nodejs", "node.js"], check: typedSource, runtime: "javascript" },
  { id: "typescript", extension: "ts", aliases: ["ts", "mts", "cts"], check: typedSource, runtime: "typescript" },
  { id: "jsx", extension: "jsx", aliases: [], check: typedSource },
  { id: "tsx", extension: "tsx", aliases: ["react", "reactjs", "nextjs", "next.js"], check: typedSource },
  { id: "json", extension: "json", aliases: [], check: json },
  { id: "css", extension: "css", aliases: [], check: css },
  { id: "html", extension: "html", aliases: ["htm"], check: html },
  { id: "vue", extension: "vue", aliases: [] },
  { id: "c", extension: "c", aliases: ["h", "c99", "c11"], runtime: "c" },
  { id: "cpp", extension: "cpp", aliases: ["c++", "cc", "cxx", "hpp"], runtime: "cpp" },
  { id: "csharp", extension: "cs", aliases: ["c#", "cs", "dotnet"] },
  { id: "java", extension: "java", aliases: [], runtime: "java" },
  { id: "kotlin", extension: "kt", aliases: ["kt", "kts"] },
  { id: "swift", extension: "swift", aliases: [] },
  { id: "go", extension: "go", aliases: ["golang"], runtime: "go" },
  { id: "rust", extension: "rs", aliases: ["rs"], runtime: "rust" },
  { id: "php", extension: "php", aliases: [] },
  { id: "ruby", extension: "rb", aliases: ["rb"] },
  { id: "lua", extension: "lua", aliases: [] },
  { id: "dart", extension: "dart", aliases: ["flutter"] },
  { id: "sql", extension: "sql", aliases: ["sqlite", "postgresql", "mysql"], runtime: "sql" },
  { id: "r", extension: "r", aliases: ["rscript"], runtime: "r" },
  { id: "matlab", extension: "m", aliases: ["octave"] },
  { id: "bash", extension: "sh", aliases: ["sh", "shell"], runtime: "bash" },
  { id: "powershell", extension: "ps1", aliases: ["ps1", "pwsh"] },
  { id: "assembly", extension: "asm", aliases: ["asm", "nasm"] },
  { id: "solidity", extension: "sol", aliases: ["sol"] },
  { id: "yaml", extension: "yaml", aliases: ["yml"], check: yaml },
  { id: "xml", extension: "xml", aliases: ["svg"], check: xml },
]
const registry = new Map(languages.flatMap(language => [language.id, language.extension, ...language.aliases].map(label => [label, language] as const)))

export function codeLanguage(label: string) {
  return registry.get(label.toLowerCase())
}

export function languageCapabilities() {
  return languages.map(({ id, check, runtime }) => ({ id, syntax: Boolean(check), runnerProtocol: runtime ?? null }))
}
