import assert from "node:assert/strict"
import fs from "node:fs"

const chat = fs.readFileSync("components/sovereign/chat-view.tsx", "utf8")
const home = fs.readFileSync("components/sovereign/hybrid/MalikHybridHome.tsx", "utf8")
const dashboard = fs.readFileSync("components/sovereign/dashboard.tsx", "utf8")
const stream = fs.readFileSync("app/api/stream/route-impl.ts", "utf8")
const multimodal = fs.readFileSync("lib/server/multimodal-router.ts", "utf8")
const models = fs.readFileSync("lib/ai/malik-models.ts", "utf8")
const router = fs.readFileSync("lib/server/malik-model-router.ts", "utf8")
const hiddenGemini = fs.readFileSync("lib/server/hidden-gemini-multimodal.ts", "utf8")
const manifest = fs.readFileSync("app/manifest.ts", "utf8")
const importUrl = fs.readFileSync("app/api/attachments/import-url/route.ts", "utf8")
const shareTarget = fs.readFileSync("app/share-target/route.ts", "utf8")
const drawingPad = fs.readFileSync("components/sovereign/ChatDrawingPad.tsx", "utf8")
const libraryPicker = fs.readFileSync("components/sovereign/ChatLibraryPicker.tsx", "utf8")
const pluginRegistry = fs.readFileSync("components/sovereign/features/plugin-registry.ts", "utf8")
const imageCreator = fs.readFileSync("components/sovereign/ChatImageCreator.tsx", "utf8")
const imageStudio = fs.readFileSync("components/sovereign/image-studio/ImageStudio.tsx", "utf8")
const imageStudioCss = fs.readFileSync("components/sovereign/image-studio/image-studio.css", "utf8")
const toolModel = fs.readFileSync("components/sovereign/composer-tools/model.ts", "utf8")
const toolMenu = fs.readFileSync("components/sovereign/composer-tools/ComposerToolMenu.tsx", "utf8")
const toolCss = fs.readFileSync("components/sovereign/composer-tools/composer-tools.css", "utf8")

function extractBlock(source, startText, endText) {
  // Git checkouts use CRLF on Windows; the same source boundary must be found.
  source = source.replace(/\r\n/g, "\n")
  const start = source.indexOf(startText)
  const end = source.indexOf(endText, start)
  assert.ok(start >= 0 && end > start, `Missing block: ${startText}`)
  return source.slice(start, end)
}

// One «+» menu for the chat and the home composer, in four groups.
const requestedLabels = [
  "Фото и файлы",
  "Папка",
  "Из библиотеки",
  "Нарисовать",
  "Создать изображение",
  "Монтаж",
  "Обрезать видео",
  "Поиск в сети",
  "Глубокое исследование",
  "GitHub",
  "Gmail",
]
const groups = [...toolModel.matchAll(/\{ id: "(\w+)", label: "([^"]+)", items: \[([^\]]+)\] \}/g)].map((match) => ({ id: match[1], label: match[2], items: match[3].match(/"[a-z-]+"/g).map((item) => item.slice(1, -1)) }))
assert.deepEqual(groups.map((group) => group.label), ["Добавить", "Создать", "Режим ответа", "Подключения"], "The menu must be grouped")
const labelOf = (id) => new RegExp(`(?:^|\\s)(?:"${id}"|${id}): \\{ label: "([^"]+)"`).exec(toolModel)?.[1]
assert.deepEqual(groups.flatMap((group) => group.items).map(labelOf), requestedLabels, "Every requested action must exist in the requested order")
for (const removed of ["Загрузить изображения", "Загрузить видео", "Загрузить файлы", "Камера", "Плагины", "Память", "OpenAI Platform"]) {
  assert.equal(toolModel.includes(`label: "${removed}"`), false, `Old menu action must be gone: ${removed}`)
}
for (const [name, source] of [["Chat", chat], ["Home", home]]) {
  assert.match(source, /id === "montage"[\s\S]{0,440}\/montage/, name + " must prepare the Montage command")
  assert.match(source, /id === "video-edit"[^\n]*window\.open\("\/video-editor"/, name + " must open the real video editor")
}
assert.match(chat, /<ComposerToolMenu open=\{showAttachMenu\}/, "Chat must use the shared menu")
assert.match(home, /<ComposerToolMenu open=\{toolsOpen\}/, "Home must use the shared menu")
assert.equal(chat.includes("const attachItems"), false, "The chat's private copy of the menu must be gone")
assert.equal(home.includes("const tools: Array<"), false, "The home's private copy of the menu must be gone")

assert.match(home, /ref={allInputRef}[\s\S]*accept={`image\/\*,video\/\*,\$\{HOME_FILE_ACCEPT\}`}/, "Home unified picker must accept images, videos and documents")
assert.match(home, /homeFileToAttachment/, "Home files must be converted into chat attachments")
assert.match(home, /URL\.createObjectURL\(file\)/, "Home media must receive a lightweight visual preview URL")
assert.match(home, /MAX_HOME_ATTACHMENTS = 12/, "Home upload count must align with the chat/router maximum")
assert.match(home, /Максимум 10 MB/, "Home binary payload must stay below the JSON/base64 request safety ceiling")

assert.match(chat, /ref={imageInputRef} type="file" accept="image\/\*"/, "Chat image creator must keep its image picker")
assert.match(chat, /ref={allInputRef}[\s\S]*accept="image\/\*,video\/\*,audio\/\*,\.pdf,\.docx,\.xlsx,\.pptx/, "Chat unified picker must accept media and documents")
assert.equal(chat.includes("videoInputRef"), false, "Separate video-only picker must be replaced by the unified picker")
assert.equal(chat.includes("fileInputRef"), false, "Separate document-only picker must be replaced by the unified picker")
assert.equal(chat.includes('capture="environment"'), false, "The old separate camera row/input must be gone")

assert.match(home, /\/api\/plugins\/connect\?id=/, "Home GitHub/Gmail actions must use the real plugin connection route")
assert.match(chat, /\/api\/plugins\/connect\?id=/, "Chat GitHub/Gmail actions must use the real plugin connection route")
assert.match(pluginRegistry, /id: "github"[\s\S]*providerSlug: "github"/, "GitHub must remain a real WorkOS Pipes plugin")
assert.match(pluginRegistry, /id: "gmail"[\s\S]*providerSlug: "gmail"/, "Gmail must remain a real WorkOS Pipes plugin")
// Web search and deep research switch in place, keeping the draft; no separate screen.
assert.equal(fs.existsSync("components/sovereign/ChatToolWorkspace.tsx"), false, "The separate research/connect screen must be gone")
assert.match(chat, /setResearchMode\(\(current\) => current === id \? "off" : id\)/, "Chat web/deep rows must toggle the research mode in place")
assert.match(home, /if \(id === "web"\) \{[\s\S]*setWebOn\(next\)/, "Home web row must toggle web search in place")
assert.match(home, /if \(id === "deep"\) \{[\s\S]*toggleDeepResearch\(\)/, "Home deep row must toggle deep research in place")
assert.match(chat, /research: researchMode !== "off" \? true : undefined/, "Chat research mode must reach the request")
// GitHub and Gmail: live status, OAuth when needed, then the message goes to the plugin runtime.
assert.match(toolMenu, /useConnectorStatus\(open\)/, "The menu must read the live connection status when it opens")
assert.match(toolModel, /`\/plugin \$\{connector\} \$\{clean\}`/, "A chosen connection must route the message through /plugin")
assert.match(chat, /withConnector\(outgoing, connector\)/, "Chat must send through the chosen connection")
assert.match(home, /withConnector\(text \|\| attachmentPrompt, connector\)/, "Home must send through the chosen connection")
assert.match(chat, /useConnectorReturn\(/, "Chat must switch the connection on after OAuth")
assert.match(home, /useConnectorReturn\(/, "Home must switch the connection on after OAuth")
assert.match(imageCreator, /<ImageStudio \{\.\.\.props\} \/>/, "Image creator must delegate to the active image studio")
assert.match(imageStudio, /return createPortal\(studio, document\.body\)/, "Image creator must render above the whole app")
assert.match(imageStudioCss, /\.mis\s*\{[\s\S]*position:\s*fixed;[\s\S]*top:\s*0;[\s\S]*right:\s*0;[\s\S]*bottom:\s*0;[\s\S]*left:\s*0;/, "Image studio must cover the whole viewport")
assert.match(imageStudio, /className="mis-grid"/, "Image studio must render its full-size template gallery")
assert.match(imageStudio, /className="mis-card-img"/, "Image studio template tiles must display image covers")

assert.match(libraryPicker, /\/api\/media\/library\?limit=\$\{PAGE\}&offset=\$\{offset\}/, "Library picker must page through the authenticated Malik media library")
assert.match(libraryPicker, /onSelect\(item\.src/, "Library picker must return the selected saved asset")
assert.match(drawingPad, /<canvas/, "Draw action must open a real canvas")
assert.match(drawingPad, /\.toBlob\(/, "Draw action must turn the canvas into an attachable PNG file")

assert.match(chat, /UserAttachmentGallery/, "Sent attachments must render inside the user chat turn")
assert.match(chat, /malik-user-attachment--image/, "Sent photos must render as actual image previews")
assert.match(chat, /malik-user-attachment--video/, "Sent videos must render as actual video previews")
assert.match(chat, /URL\.createObjectURL\(file\)/, "Chat media must receive a lightweight visual preview URL")
assert.match(toolMenu, /return createPortal\(/, "The plus menu must render through a body portal so the composer cannot clip it")
assert.match(toolCss, /\.mct-menu \{[\s\S]*position: fixed;[\s\S]*overflow-y: auto;/, "The plus menu must use viewport positioning and remain scrollable")
assert.match(chat, /onPaste={handleComposerPaste}/, "Chat composer must accept pasted media")
assert.match(chat, /onDrop={handleComposerDrop}/, "Chat composer must accept dragged media")
assert.match(chat, /malik-composer-attachment-preview/, "Pending media must render as a square preview before send")
assert.match(chat, /h-\[152px\] w-\[152px\]/, "Sent media must remain visible as square previews after send")
assert.match(home, /thome-attachment-preview/, "Home composer must show square media previews")
assert.match(home, /onPaste={handlePaste}/, "Home composer must accept pasted media")
assert.match(home, /onDrop={handleDrop}/, "Home composer must accept dragged media")
assert.match(importUrl, /resolvePublicUrl/, "Remote social-media import must validate DNS")
assert.match(importUrl, /records\.some\(record => !isPublicIpv4\(record\.address\)\)/, "Remote media must reject non-public addresses")
assert.match(importUrl, /hostname: address/, "Remote media connection must use the validated IP")
assert.doesNotMatch(importUrl, /await fetch\(/, "Remote media must not re-resolve a validated hostname")
assert.match(importUrl, /MAX_REMOTE_BYTES = 10 \* 1024 \* 1024/, "Remote media import must stay inside the 10MB request budget")
assert.match(manifest, /share_target/, "Installed Malik AI must register as an OS share target")
assert.match(shareTarget, /form\.getAll\("files"\)/, "PWA share target must accept shared files")

const userMessageBlock = extractBlock(dashboard, "const userMessage: Message = regenTarget ? regenTarget.user : {", "  const assistantMessage: Message = {")
assert.match(userMessageBlock, /attachments:\s*historyAttachments/, "User messages must use the lightweight persisted attachment list")
assert.match(dashboard, /function lightweightHistoryAttachment\([\s\S]*toStorableAttachment\(item\)/, "Chat history attachments must be stripped to storable metadata")
assert.match(dashboard, /persistChatAttachmentsForHistory\(attachments\)/, "User attachments must be normalized before entering chat history")
assert.equal(userMessageBlock.includes("base64: item.base64"), false, "Chat history must not duplicate base64 uploads")
assert.match(dashboard, /attachments:?\s*[A-Za-z]*,\s*media_b64:/, "The full attachment payload must still be sent to /api/stream")
assert.match(stream, /routeMalikAttachments/, "The main stream route must send attachments through the multimodal router")
assert.match(multimodal, /runHiddenGeminiMultimodal/, "Binary attachments must reach the hidden Gemini multimodal path")

assert.match(toolMenu, /width < 640\) \{ setBox\(\{ sheet: true \}\)/, "Phones must get the menu as a bottom sheet")
assert.match(toolCss, /\.mct-menu\.is-sheet \{[\s\S]*bottom: 0;[\s\S]*env\(safe-area-inset-bottom/, "The phone sheet must sit above the home indicator")
assert.match(toolCss, /\.mct-menu\.is-sheet \.mct-item \{ min-height: 54px; \}/, "Phone rows must keep large touch targets")

assert.match(models, /qwen\/qwen3\.8-27b/, "Qwen 3.8 27B must remain available")
assert.match(models, /gpt-oss-120b/, "Cerebras GPT-OSS 120B fallback must remain")
assert.equal(models.includes("zai-glm-4.7"), false, "Deprecated GLM 4.7 must not be exposed")
assert.equal(router.includes("malik-glm-355b"), false, "Deprecated GLM route must not remain in fallback logic")
assert.match(hiddenGemini, /gemini-3\.5-flash-lite/, "Hidden multimodal engine must default to Gemini 3.5 Flash-Lite")
assert.match(hiddenGemini, /GEMINI_FALLBACK_MODEL/, "Hidden multimodal engine must support the configured Gemini fallback")
assert.match(hiddenGemini, /application\/pdf/, "Hidden multimodal engine must accept PDF documents")
assert.equal(models.includes("gemini-3.5-flash-lite"), false, "Gemini must stay hidden from the model selector")


// Uploaded images must not become file pills when Render/cloud upload is
// unavailable. Metadata stays tiny; image and video poster bytes live in IDB.
assert.match(chat, /useStoredAttachmentUrl\(item\.url\)/, "Sent images must resolve persisted browser media keys")
assert.match(chat, /useStoredAttachmentUrl\(item\.posterUrl\)/, "Videos must resolve their cached first-frame preview")
assert.match(chat, /if \(isImage\) \{[\s\S]*malik-user-attachment--image/, "Images must always occupy a square, including unavailable older previews")
assert.match(chat, /if \(isVideo\) \{[\s\S]*malik-user-attachment--video/, "Videos must always occupy a square, including poster-only history")
assert.match(dashboard, /chat-upload-\$\{item\.id\}/, "Image uploads must use the browser-scoped image cache when needed")
assert.match(dashboard, /chat-video-poster-\$\{item\.id\}/, "Video uploads must cache only a small first frame")
assert.match(dashboard, /url: durableUrl \|\| fallbackUrl/, "Cloud upload failure must not discard the live image preview")
assert.match(dashboard, /!\s*\/\^\(\?:blob:\|data:\)\/i\.test\(item\.url\)/, "History must not serialize large blob/data URLs")
assert.match(dashboard, /posterUrl,/, "Tiny poster references must survive the history snapshot")
const finalChatCss = fs.readFileSync("app/chat-monochrome-final.css", "utf8")
assert.doesNotMatch(finalChatCss, /malik-dual-/, "Removed dual-answer UI must not leave any active carousel styles")
assert.match(finalChatCss, /malik-dashboard-shell \.malik-ai-chat-bg \.malik-user-attachment--video/, "Sent video tiles must be square and black")


assert.ok(chat.includes("useStoredAttachmentUrl(item.url)"), "Photo/video history must resolve cached media references")
assert.ok(chat.includes("useStoredAttachmentUrl(item.posterUrl)"), "Video must resolve its saved first-frame thumbnail")
assert.ok(chat.includes('if (isImage) {'), "Photo uploads must render in a square even without a source")
assert.ok(chat.includes('if (isVideo) {'), "Video uploads must render in a square even without a source")
assert.ok(dashboard.includes('chat-upload-${item.id}'), "Images need a browser-scoped cache fallback")
assert.ok(dashboard.includes('chat-video-poster-${item.id}'), "Video history must cache only its first frame")
assert.ok(dashboard.includes('url: durableUrl || fallbackUrl'), "Cloud upload failure must retain the preview")
assert.ok(dashboard.includes('posterUrl,'), "History serializer must retain lightweight video poster references")
assert.ok(dashboard.includes('posterUrl: historyUrl(rawPosterUrl)'), "History rehydration must restore the saved video poster after reload")
assert.ok(finalChatCss.includes(".malik-dashboard-shell .malik-ai-chat-bg .malik-user-attachment--image"), "Sent image thumbnails must remain covered by OLED black rules")

console.log("Shared tools menu, in-place modes, connections, uploads, library, drawing, phone sheet and multimodal transport verified.")
