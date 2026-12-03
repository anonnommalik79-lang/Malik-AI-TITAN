import assert from "node:assert/strict"
import fs from "node:fs"
import sharp from "sharp"
import { isScreenshotTutorial, readScreenshotTutorial, screenshotCandidate, screenshotConfirmation, screenshotResult, screenshotSource, splitScreenshotTutorial } from "../lib/ai/screenshot-tutorial.ts"
import { finishScreenshotTutorial } from "../lib/server/screenshot-tutorial-verification.ts"
import { routeMalikAttachments } from "../lib/server/multimodal-router.ts"

const phrase = "Куда нажать, чтобы открыть настройки?"
const en = "Where do I click to open settings?"
const shortQuestion = "Куда здесь жать?"
for (const text of [phrase,en,"Қай жерді басу керек?",shortQuestion,"На какую кнопку нажать?","Which button should I tap?","Қай түймені басамын?"]) assert.equal(isScreenshotTutorial(text),true,text)
for (const text of ["Привет", "How does React work?", "Куда нажать? Только текст.", "Where do I click? No overlays.", "Қай жерді басу керек? Тек мәтін.","Куда нажать? Без стрелок.","Where do I click? Without arrows.","Translate ‘Where do I click?’","Переведи «куда нажать?»"]) assert.equal(isScreenshotTutorial(text),false,text)
const image = await sharp(Buffer.from('<svg width="400" height="800" xmlns="http://www.w3.org/2000/svg"><rect width="400" height="800" fill="white"/><rect x="40" y="80" width="132" height="48" fill="navy"/><rect x="62" y="385" width="160" height="58" fill="green"/><text x="53" y="107" fill="white">Settings</text><text x="72" y="421" fill="white">Save</text></svg>')).png().toBuffer()
const source = {id:"fixture-1",name:"original.png",kind:"image",mime:"image/png",base64:image.toString("base64")}
assert.equal(screenshotSource(phrase,[source]),source)
assert.equal(screenshotSource(phrase,[source,source]),null)
assert.equal(screenshotSource(phrase,[{...source,mime:"image/svg+xml"}]),null)
assert.equal(screenshotSource(phrase,[]),null)
const marks = [{label:"Settings",box:[.1,.1,.33,.06]},{label:"Save",box:[.15,.48,.42,.08]}]
const prose = "Нажмите **Settings**. Затем проверьте нужную опцию."
const candidate = (items) => prose + "\n\n```malik-screenshot-candidate\n" + JSON.stringify({version:1,marks:items}) + "\n```"
assert.deepEqual(screenshotCandidate(candidate(marks)).marks,marks)
for (const box of [[.9,.1,.3,.2],[-.1,.2,.1,.2],[.2,.2,0,.2],[.2,.2,.15,.95],[.2,.2,".2",.2],[0,0,.8,.8]]) assert.equal(screenshotCandidate(candidate([{label:"Settings",box}])).marks,null)
assert.equal(screenshotCandidate(candidate([marks[0],{label:"settings",box:marks[1].box}])).marks,null)
assert.equal(screenshotCandidate(candidate([marks[0],{label:"Save",box:marks[0].box}])).marks,null)
assert.equal(screenshotCandidate(candidate([{label:"<img>",box:marks[0].box}])).marks,null)
assert.equal(screenshotCandidate(candidate([...marks,...marks,...marks])).marks,null)
assert.equal(screenshotCandidate(candidate(marks) + "\n" + candidate(marks)).marks,null)
assert.equal(splitScreenshotTutorial(prose+"\n```malik-screenshot\n{\n").text,prose)
assert.deepEqual(screenshotConfirmation('{"labels":["Wrong","Save"]}',marks),[marks[1]])
assert.deepEqual(screenshotConfirmation('{"labels":["Settings"]}',marks),[])
const known = screenshotResult(prose,source.id,marks)
assert.deepEqual(readScreenshotTutorial(known.replace(/\n/g,"\r"),phrase,source),{text:prose,marks})
assert.deepEqual(readScreenshotTutorial(known,phrase,{...source,id:"other"}).marks,[])
assert.deepEqual(readScreenshotTutorial(known,en).marks,[])
assert.deepEqual(readScreenshotTutorial(candidate(marks),phrase,source).marks,[])
assert.deepEqual(readScreenshotTutorial(known+ "\n" +candidate(marks),phrase,source).marks,[])
assert.deepEqual(await finishScreenshotTutorial({answer: candidate(marks),question:phrase,source,verify:async()=>{throw Error("offline")}}),prose)
let wrongBinaryCall = false
assert.deepEqual(await finishScreenshotTutorial({answer: candidate(marks),question:phrase,source:{...source,base64:"AAAA"},verify:async()=>{wrongBinaryCall=true; return ""}}),prose)
assert.equal(wrongBinaryCall,false)
let verifyCalls = 0
const filtered = await finishScreenshotTutorial({
  answer:candidate(marks),question:phrase,source,
  verify:async(prompt,crops,signal)=>{
    verifyCalls++
    assert.equal(signal.aborted,false)
    assert.doesNotMatch(prompt,/Settings|Save/)
    assert.equal(crops.length,2)
    const pixels=await Promise.all(crops.map(async(c)=>sharp(Buffer.from(c.base64,"base64")).raw().toBuffer({resolveWithObject:true})))
    assert.deepEqual([pixels[0].info.width,pixels[0].info.height],[132,48])
    assert.ok(pixels[0].data[2] > 100 && pixels[0].data[0] < 10, "crop came from the original navy button")
    return '{"labels":["Settings",null]}'
  },
})
assert.equal(verifyCalls,1)
assert.deepEqual(readScreenshotTutorial(filtered,phrase,source),{text:prose,marks:[marks[0]]})

// Valid normalized coordinates can still yield a subpixel unreadable crop on
// an actual upload. It must not hide valid labels from other steps.
const tooSmall = {label:"Unclear",box:[.72,.65,.02,.014]}
for (const proposed of [[tooSmall,...marks], [marks[0],tooSmall,marks[1]], [...marks,tooSmall]]) {
  let calls = 0
  const answer = await finishScreenshotTutorial({
    answer:candidate(proposed),question:phrase,source,
    verify:async(_prompt,crops)=>{
      calls++
      assert.deepEqual(crops.map(crop=>crop.name),["crop-1.png","crop-2.png"])
      return '{"labels":["Settings","Save"]}'
    },
  })
  assert.equal(calls,1,"one unreadable target must not discard the other crops")
  assert.deepEqual(readScreenshotTutorial(answer,phrase,source).marks,marks,"verification must stay aligned to remaining labels")
}
const allTooSmall = await finishScreenshotTutorial({
  answer:candidate([tooSmall]),question:phrase,source,
  verify:async()=>assert.fail("do not call a provider when there are no readable crops"),
})
assert.equal(allTooSmall,prose)

const originalFetch = globalThis.fetch
const oldGemini = process.env.GEMINI_API_KEY
const oldModel = process.env.GEMINI_MULTIMODAL_MODEL
let providerCalls = 0
process.env.GEMINI_API_KEY = "synthetic-key"
process.env.GEMINI_MULTIMODAL_MODEL = "gemini-2.5-flash"
globalThis.fetch = async (url,init) => {
  ++providerCalls
  assert.equal(new URL(url).hostname, "generativelanguage.googleapis.com")
  const body = JSON.parse(init.body)
  if (providerCalls === 1) {
    assert.match(body.system_instruction, /malik-screenshot-candidate/)
    assert.equal(body.input.find(part=>part.type==="image")?.data, source.base64)
    return Response.json({output_text:candidate(marks)})
  }
  assert.equal(providerCalls,2,"at most one validation pass on the successful provider")
  assert.doesNotMatch(body.input[0].text,/Settings|Save/)
  assert.equal(body.input.filter(part=>part.type==="image").length,2)
  assert.notEqual(body.input.find(part=>part.type==="image")?.data,source.base64,"verification sees only bounded crops")
  return Response.json({output_text:'{"labels":["Settings","Save"]}'})
}
try {
  const answer = await routeMalikAttachments({prompt:shortQuestion,systemPrompt:"Synthetic fixture",attachments:[source]})
  assert.equal(answer.kind,"answer")
  assert.deepEqual(readScreenshotTutorial(answer.content,shortQuestion,source).marks,marks)
} finally {
  globalThis.fetch = originalFetch
  if (oldGemini === undefined) delete process.env.GEMINI_API_KEY
  else process.env.GEMINI_API_KEY = oldGemini
  if (oldModel === undefined) delete process.env.GEMINI_MULTIMODAL_MODEL
  else process.env.GEMINI_MULTIMODAL_MODEL = oldModel
}
const chat = fs.readFileSync("components/sovereign/chat-view.tsx","utf8")
assert.match(chat, /screenshotSource\(question, questionAttachments\)/)
assert.match(chat, /originalScreenshot \? <ScreenshotTutorialForAttachment item=\{originalScreenshot\}/)
assert.match(chat, /answerText\.includes\("malik-screenshot"\) \? splitScreenshotTutorial\(answerText\)\.text/)
const flash = fs.readFileSync("lib/server/malik-flash-chat.ts","utf8")
assert.match(flash, /onText: input\.onText && !screenshot/)
assert.match(flash, /images: crops,\s*isolatedTurn: true/)
console.log("PASS screenshot intent, hidden/invalid structures, original-ID binding, real bounded pixels, ambiguous/failed verification, provider fixture and Flash wiring")
