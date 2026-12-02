// QA-only client bundle loader. Never loaded by the application or server runtime.
module.exports = async function (source) {
  const { default: ts } = await import('typescript')
  return ts.transpileModule(source, {
    fileName: this.resourcePath,
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText
}
