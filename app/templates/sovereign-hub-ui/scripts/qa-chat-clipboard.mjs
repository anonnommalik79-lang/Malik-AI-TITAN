// Called by the offline share-link CI suite. The real clipboard/share code runs
// against controlled browser outcomes; no OS clipboard or remote service needed.
import assert from "node:assert/strict"
export async function verifyChatClipboard({ copyChatText, shareChatAnswer }, check) {
  const original = Object.fromEntries(["document", "navigator", "HTMLTextAreaElement", "HTMLInputElement"].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  const install = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true })
  const text = "  начало\n\t" + "строка с кодом  \n".repeat(100) + "конец§\n"
  const denied = () => Promise.reject(Object.assign(new Error("denied"), { name: "NotAllowedError" }))
  const fixture = ({ api = {}, outcome = true, caret = false } = {}) => {
    let area, active, copied, calls = 0, restored = null, selected = null
    const anchors = [{}, {}]
    const range = { cloneRange() { return this } }
    const selection = {
      rangeCount: 1, anchorNode: anchors[1], anchorOffset: 5, focusNode: anchors[0], focusOffset: 1,
      getRangeAt: () => range, removeAllRanges() {},
      setBaseAndExtent(...args) { restored = args },
    }
    const focusElement = element => { active = element }
    class Control {
      style = {}
      selectionStart = 1; selectionEnd = 4; selectionDirection = "backward"
      setSelectionRange(...args) { this.selectedRange = args }
      select() { selected = this.value }
      focus() { focusElement(this) }
      addEventListener(type, handler) { if (type === "copy") this.onCopy = handler }
      remove() { area = undefined }
    }
    const previous = caret ? new Control() : { focus() { focusElement(this) } }
    active = previous
    install("HTMLTextAreaElement", Control); install("HTMLInputElement", class {})
    install("navigator", api)
    install("document", {
      get activeElement() { return active },
      getSelection: () => selection,
      body: { appendChild(el) { area = el } }, createElement: () => new Control(),
      execCommand(command) {
        assert.equal(command, "copy"); assert.equal(active, area)
        assert.equal(area.readOnly, true); assert.deepEqual(area.selectedRange, [0, area.value.length])
        calls++
        area.onCopy({ clipboardData: { setData(type, value) { assert.equal(type, "text/plain"); copied = value } }, preventDefault() {} })
        if (outcome instanceof Error) throw outcome
        return outcome
      },
    })
    return { snapshot() { return { copied, calls, selected, removed: area === undefined, refocused: active === previous,
      restoredSelection: caret ? previous.selectedRange : restored } }, anchors }
  }
  try {
    await check("native clipboard receives the entire original text, including edge whitespace", async () => {
      let native
      const f = fixture({ api: { clipboard: { writeText: async value => { native = value } } } })
      assert.equal(await copyChatText(text), true); assert.equal(native, text); assert.equal(f.snapshot().calls, 0)
    })
    for (const [mode, api] of [
      ["missing", {}], ["throws", { clipboard: { writeText() { throw Error("blocked") } } }],
      ["rejects", { clipboard: { writeText: denied } }],
    ]) {
      await check("clipboard " + mode + ": fall back, preserve text and restore backward selection", async () => {
        const f = fixture({ api }), pending = copyChatText(text)
        if (mode !== "rejects") assert.equal(f.snapshot().calls, 1, "fallback must run in the click stack")
        assert.equal(await pending, true)
        assert.deepEqual(f.snapshot(), { copied: text, selected: text, calls: 1, removed: true, refocused: true,
          restoredSelection: [f.anchors[1], 5, f.anchors[0], 1] })
      })
    }
    for (const [name, outcome] of [["false", false], ["throws", Error("copy blocked")]]) {
      await check("legacy copy " + name + ": report failure, remove field, restore caret", async () => {
        const f = fixture({ api: { clipboard: { writeText: denied } }, outcome, caret: true })
        assert.equal(await copyChatText(text), false)
        const state = f.snapshot()
        assert.ok(state.removed && state.refocused); assert.deepEqual(state.restoredSelection, [1, 4, "backward"])
      })
    }
    await check("native share passes a long Unicode answer and its final line without trimming", async () => {
      let sent
      const f = fixture({ api: { canShare: data => data.text === text, share: async data => { sent = data } } })
      assert.equal(await shareChatAnswer(text), "shared"); assert.deepEqual(sent, { title: "Malik AI", text }); assert.equal(f.snapshot().calls, 0)
    })
    for (const [name, error, expected] of [["cancel", "AbortError", "cancelled"], ["denial", "NotAllowedError", "failed"]]) {
      await check("share " + name + " does not overwrite the clipboard", async () => {
        const f = fixture({ api: { share: async () => { throw Object.assign(Error(), { name: error }) } } })
        assert.equal(await shareChatAnswer(text), expected); assert.equal(f.snapshot().calls, 0)
      })
    }
    await check("unavailable native sharing copies the whole answer and confirms only real success", async () => {
      const f = fixture(); assert.equal(await shareChatAnswer(text), "copied"); assert.equal(f.snapshot().copied, text)
      const unsupported = fixture({ api: { share: () => assert.fail(), canShare: () => false }, outcome: false })
      assert.equal(await shareChatAnswer(text), "failed"); assert.equal(unsupported.snapshot().calls, 1)
    })
    await check("unsupported native share data falls back to the complete, unchanged text", async () => {
      const f = fixture({ api: { share: async () => { throw Object.assign(Error(), { name: "DataError" }) } } })
      assert.equal(await shareChatAnswer(text), "copied"); assert.equal(f.snapshot().copied, text)
    })
  } finally {
    for (const [key, desc] of Object.entries(original)) {
      if (desc) Object.defineProperty(globalThis, key, desc); else delete globalThis[key]
    }
  }
}
