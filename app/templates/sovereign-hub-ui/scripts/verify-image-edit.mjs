import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'
import sharp from 'sharp'

// Execute production modules; substitute only infrastructure at module edges.
const require = createRequire(import.meta.url)
function load(file, stubs = {}) {
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  const module = { exports: {} }
  const resolveModuleFile = (base) => {
    const candidates = [
      base,
      base + '.ts',
      base + '.tsx',
      path.join(base, 'index.ts'),
      path.join(base, 'index.tsx'),
    ]
    return candidates.find((candidate) => fs.existsSync(candidate))
  }
  const resolve = (name) => {
    if (name === 'server-only') return {}
    // AuthKit exposes ESM-only package exports, while this regression harness
    // intentionally transpiles production modules to CJS. Authentication is
    // infrastructure outside the image-edit behavior under test, so stub the
    // unauthenticated shape exactly as the server auth wrapper expects.
    if (name === '@workos-inc/authkit-nextjs') {
      return { withAuth: async () => ({ user: null, sessionId: undefined }) }
    }
    if (Object.hasOwn(stubs, name)) return stubs[name]
    if (name.startsWith('@/')) {
      const resolved = resolveModuleFile(path.resolve(process.cwd(), name.slice(2)))
      if (!resolved) throw new Error(`Cannot resolve app alias module: ${name}`)
      return load(resolved, stubs)
    }
    if (name.startsWith('.')) {
      const resolved = resolveModuleFile(path.resolve(path.dirname(file), name))
      if (!resolved) throw new Error(`Cannot resolve relative module: ${name} from ${file}`)
      return load(resolved, stubs)
    }
    return require(name)
  }
  new Function('require', 'module', 'exports', code)(resolve, module, module.exports)
  return module.exports
}

const { isExplicitImageEditRequest: edit, isExplicitImageGenerationRequest: create } = load('lib/ai/image-intent.ts')
for (const prompt of ['убери человека справа', 'добавь кота', 'добавь чёрный спорткар на зелёную траву', 'поставь машину слева', 'вставь человека в кадр', 'размести самолёт рядом с домом', 'перемести авто вправо', 'дорисуй дерево', 'замени фон', 'сделай фон белым', 'смени тут логотип на реал мадрид', 'сделай чтобы тут было логотип барселоны', 'замени эмблему на Real Madrid', 'напиши на фото «С днём рождения!»', 'сгенерируй фото меня на пляже', 'remove the car', 'replace the logo with Barcelona badge', 'insert a black sports car on the lawn', 'change the sky', 'суретке гүл қос']) assert.equal(edit(prompt, true), true, prompt)
for (const prompt of ['что на фото?', 'опиши изображение', 'как убрать человека с фото?', 'напиши код для фото', 'напиши промпт для картинки', 'переведи текст на фото', '/video добавь движение']) assert.equal(edit(prompt, true), false, prompt)
assert.equal(edit('добавь пункт в список'), false)
assert.equal(edit('убери человека на фото'), true)
assert.equal(create('сгенерируй фото кота'), true)

// A request that says NOT to generate a picture must never open the photo card
// (owner's screen recording: a physics question starting «Я НЕ прошу генерировать
// изображение» offered «Создать изображение?»).
for (const prompt of [
  'Я НЕ прошу генерировать изображение.\n\nОбъясни научно, почему единорог с крыльями не смог бы летать.\n\nВАЖНО: не запускай генерацию фото или видео.',
  'Не нужно рисовать картинку, просто объясни',
  "Don't generate an image, just explain",
  'Сурет жасама, тек түсіндір',
]) {
  assert.equal(create(prompt), false, prompt)
  assert.equal(edit(prompt, false), false, prompt)
}
for (const prompt of ['Сделай фото без фона', 'Не могу найти, сгенерируй картинку собаки', 'generate an image of a cat']) assert.equal(create(prompt), true, prompt)

// Creation prompts with layout/lettering words must never demand an upload.
for (const prompt of [
  'сгенерируй фото что там иконка темная и внизу надпись красавчик',
  'сделай фото с логотипом сверху и надписью снизу',
  'создай картинку и добавь текст внизу',
]) {
  assert.equal(create(prompt), true, prompt)
  assert.equal(edit(prompt, false), false, prompt)
}

const dashboardSource = fs.readFileSync('components/sovereign/dashboard.tsx', 'utf8')
const imageResultSource = fs.readFileSync('components/sovereign/ImageResultExperience.tsx', 'utf8')
assert.match(imageResultSource, /requestMalikImageEditor\(\{/)
assert.match(imageResultSource, /sourceSrc: image\.src/)
assert.doesNotMatch(imageResultSource, /prefillPrompt\(prompt\)/)
assert.match(dashboardSource, /const forcedImageEdit = hasRequestImageAttachment && isExplicitImageEditRequest\(cleanContent, true\)/)
// Both video paths precede still-image edits. Keep the checks scoped to the
// media choice, not the entire (large) dashboard in assertion output.
assert.match(dashboardSource, /const videoJob = codeVideo \|\| montageTurn/)
const mediaChoice = dashboardSource.match(/const requestedInlineMediaKind = [\s\S]*?(?=const editingImage = )/)?.[0] || ''
assert.match(mediaChoice.replace(/\s+/g, ' '), /const requestedInlineMediaKind = videoJob \? "video" : flashImage \? "image" : petroleumAnalytic \? null.* : forcedImageEdit \? "image"/)
assert.match(dashboardSource, /const editingImage = flashSelected \? flashImage === "edit" : forcedImageEdit \|\|/)
assert.match(dashboardSource, /promptLikelyEditsRecentImage/)
assert.match(dashboardSource, /previousUpload/)
assert.match(dashboardSource, /persistChatAttachmentsForHistory/)
assert.match(dashboardSource, /\/api\/chat\/attachment/)
assert.match(dashboardSource, /MALIK_SESSION_MEMORY/)
assert.match(dashboardSource, /MALIK_MEDIA_ACTION_HISTORY/)
assert.match(dashboardSource, /asksAboutMalikMediaActions/)
assert.match(dashboardSource, /buildMalikMediaActionAnswer/)
assert.match(dashboardSource, /Never deny that these actions happened/)
const streamSource = fs.readFileSync('app/api/stream/route-impl.ts', 'utf8')
assert.match(streamSource, /IMAGE_EDIT_ROUTE_REQUIRED/)
assert.match(streamSource, /requiresImageEditPipeline\(body\)/)
assert.match(streamSource, /integrated image generation and image editing/)
assert.match(streamSource, /MALIK_MEDIA_ACTION_FACT/)

const source = load('lib/media/image-edit-source.ts')
const original = await sharp({ create: { width: 800, height: 400, channels: 3, background: '#ee5533' } }).png().toBuffer()
const attachment = { kind: 'image', mime: 'image/png', base64: original.toString('base64') }
const input = { attachments: [attachment] }
const prepared = await source.prepareImageEditSource(input)
assert.equal(prepared.width / prepared.height, 2)
const preparedMeta = await sharp(prepared.bytes).metadata()
assert.equal(preparedMeta.width, 512)
assert.equal(preparedMeta.height, 256)
const wide = await source.prepareImageEditSource({ ...input, aspectRatio: '16:9' })
assert.equal(wide.width, 1344)
assert.equal(wide.height, 768)
assert.deepEqual(wide.bytes, prepared.bytes, 'format editing retains the original reference pixels')
const portrait = await source.prepareImageEditSource({ ...input, aspectRatio: '9:16' })
assert.equal(portrait.width, 768)
assert.equal(portrait.height, 1344)
assert.deepEqual(await source.prepareImageEditSource({ attachments: [{ ...attachment, base64: `data:image/png;base64,${attachment.base64}` }] }), prepared)
for (const attachments of [[], [attachment, attachment], [{ kind: 'image', url: 'http://127.0.0.1/private' }], [{ ...attachment, base64: 'not an image' }], [{ ...attachment, mime: 'image/svg+xml' }]]) await assert.rejects(source.prepareImageEditSource({ attachments }))
await assert.rejects(source.prepareImageEditSource({ attachments: [{ ...attachment, base64: 'A'.repeat(17 * 1024 * 1024) }] }), /12 МБ/)

process.env.CLOUDFLARE_IMAGE_ACCOUNT_ID = 'offline-test'
process.env.CLOUDFLARE_IMAGE_API_TOKEN = 'offline-test'
const provider = load('lib/media/providers/cloudflare-image-prepared.ts')
const savedFetch = globalThis.fetch
const calls = []
globalThis.fetch = async (url, init) => { calls.push({ url, init }); return Response.json({ success: true, result: { image: original.toString('base64') } }) }
try {
  await provider.generatePreparedCloudflareImage({ strictPrompt: 'напиши «Алматы»', negativePrompt: '', modelId: 'flux-klein-4b', editSource: prepared })
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /flux-2-klein-4b$/)
  const form = calls[0].init.body
  assert.ok(form instanceof FormData)
  assert.equal(form.get('prompt'), 'напиши «Алматы»')
  assert.equal(form.get('width'), '1024')
  assert.equal(form.get('height'), '512')
  assert.deepEqual(Buffer.from(await form.get('input_image_0').arrayBuffer()), prepared.bytes)
  await assert.rejects(provider.generatePreparedCloudflareImage({ strictPrompt: 'edit', negativePrompt: '', modelId: 'flux-schnell', editSource: prepared }), /UNSUPPORTED/)
  assert.equal(calls.length, 1)
  await provider.generatePreparedCloudflareImage({ strictPrompt: 'a cat', negativePrompt: '', modelId: 'flux-schnell' })
  assert.equal(JSON.parse(calls[1].init.body).prompt, 'a cat')

  const forbidden = () => { throw new Error('Edit fell into text-only generation') }
  const router = load('lib/media/image-router.ts', {
    './visual-prompt': { buildVisualPrompt: forbidden },
    './providers/pollinations': { generateWithPollinations: forbidden },
    './providers/stability': { generateWithStability: forbidden, stabilityConfigured: () => true },
    './providers/titan-image': { generateAwsImage: forbidden, generateFalImage: forbidden, awsImageConfigured: () => true, falImageConfigured: () => true },
  })
  const request = { prompt: 'Напиши на фото «8К Алматы» и убери машину', editSource: prepared, plan: 'free', modelId: 'flux-schnell' }
  const result = await router.routeImageGeneration(request)
  assert.equal(result.ok, true)
  assert.equal(result.modelId, 'flux-klein-4b')
  assert.ok(result.enhancedPrompt.includes(request.prompt))
  globalThis.fetch = async () => { throw new Error('Offline provider failure') }
  const failure = await router.routeImageGeneration(request)
  assert.equal(failure.ok, false)
  assert.equal(failure.imageUrl, '')
  delete process.env.CLOUDFLARE_IMAGE_API_TOKEN
  assert.equal((await router.routeImageGeneration(request)).ok, false)

  // Exercise the actual credit gate with only the DB and providers replaced.
  Object.assign(process.env, { IMAGE_DAILY_CREDITS: '10', IMAGE_COST_1K: '1', IMAGE_COST_4K: '5', IMAGE_MAX_4K_PER_DAY: '2' })
  let generated = 0, charged = 0, writeAttempts = 0, offline = '', holdRead
  const usage = { image: 0, image4k: 0 }
  let accountPlan = 'free'
  const account = { resolveMediaUser: async () => ({ userId: 'test', plan: accountPlan }) }
  const limits = load('lib/media/limits.ts', {
    '@/lib/server/usage-persistence': {
      getPersistedUsage: async (id, kind) => {
        assert.equal(id, 'test')
        if (offline === kind || offline === 'all') throw new Error('private database detail')
        const count = usage[kind]
        if (kind === 'image' && holdRead) await holdRead()
        return count
      },
      incrementPersistedUsage: async (id, kind, delta) => {
        assert.equal(id, 'test')
        writeAttempts++
        if (offline === 'write' || offline === 'all') throw new Error('private database detail')
        usage[kind] += delta
        charged += delta
      },
    },
  })
  const credits = load('app/api/ai/image/credits/route.ts', {
    '@/lib/media/limits': limits, '@/lib/media/request': account,
  })
  const handler = load('lib/media/generate-photo-route.ts', {
    './asset-store': { mediaAssetExtension: () => 'png' },
    './image-display-preview': { createMalikImageDisplayPreview: async () => null },
    './image-postprocess': { postProcessGeneratedImage: async ({ imageUrl }) => ({ imageUrl }) },
    './image-router': { routeImageGeneration: async (value) => { generated++; assert.ok(value.editSource); assert.equal(value.prompt, request.prompt); return { ok: true, provider: 'cloudflare', modelId: 'flux-klein-4b', imageUrl: 'data:image/png;base64,' + original.toString('base64') } } },
    './limits': limits,
    '../ai/malik-models': { usesMalikFlashBrowser: id => id === 'malik-flash' },
    '../server/malik-flash-media': { runFlashMedia: async () => { generated++; return { ok: true, imageUrl: 'https://malik.test/flash.png' } } },
    './providers/agnes-image': { agnesImageConfigured: () => true, generateWithAgnesImage: forbidden },
    './request': account,
  })
  const post = (body) => handler.handleMalikPhotoGenerationRequest(new Request('https://malik.test/api/ai/image', { method: 'POST', body: JSON.stringify(body) }))
  const missing = await post({ prompt: request.prompt, operation: 'edit' })
  assert.equal(missing.status, 400)
  assert.equal(generated, 0)
  assert.equal(charged, 0)
  const editBody = { prompt: request.prompt, attachments: input.attachments }
  const flashBody = { prompt: 'Нарисуй кота', chatModelId: 'malik-flash' }
  for (offline of ['image', 'image4k']) {
    const badge = await credits.GET(new Request('https://malik.test/api/ai/image/credits'))
    assert.equal(badge.status, 503)
    assert.equal((await badge.json()).error, 'USAGE_STORAGE_UNAVAILABLE')
    for (const body of [{ prompt: 'Нарисуй кота' }, editBody, flashBody]) {
      const failure = await post(body)
      assert.equal(failure.status, 503)
      assert.equal(failure.headers.get('Retry-After'), '30')
      assert.match(failure.headers.get('Cache-Control'), /no-store/)
      const data = await failure.json()
      assert.equal(data.error, 'USAGE_STORAGE_UNAVAILABLE')
      assert.equal(data.retryable, false, 'do not auto-replay a storage outage')
      assert.equal(data.remainingImageCredits, undefined, 'unavailable does not mean zero')
      assert.doesNotMatch(JSON.stringify(data), /private database detail/)
    }
  }
  offline = ''
  usage.image = 10
  const exhausted = await post(editBody)
  assert.equal(exhausted.status, 429)
  assert.equal((await exhausted.json()).error, 'IMAGE_CREDITS_EXHAUSTED')
  usage.image = 0
  usage.image4k = 2
  const capped = await post({ ...flashBody, imageSize: '4K' })
  assert.equal(capped.status, 429)
  assert.equal((await capped.json()).error, 'IMAGE_4K_DAILY_LIMIT_REACHED')
  usage.image4k = 0
  assert.equal(generated, 0, 'no provider calls on a failed credit check')
  assert.equal(writeAttempts, 0, 'no charges on a failed credit check')
  const response = await post(editBody)
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.operation, 'edit')
  assert.equal(payload.originalPrompt, request.prompt)
  assert.equal(charged, 1)
  assert.equal(payload.remainingImageCredits, 9)
  assert.equal(generated, 1)
  console.log('PASS: credit outages, daily/4K caps, and recovery for edits and generation.')

  offline = 'write'
  for (const body of [editBody, flashBody]) {
    const failed = await post(body)
    assert.equal(failed.status, 503)
    const detail = await failed.json()
    assert.equal(detail.error, 'IMAGE_CREDIT_WRITE_UNCONFIRMED')
    assert.equal(detail.retryable, false)
    assert.equal(detail.imageUrl, undefined)
    assert.doesNotMatch(JSON.stringify(detail), /private database detail|не списаны/)
  }
  assert.equal(generated, 3)
  assert.equal(writeAttempts, 3, 'a lost acknowledgement must not trigger another write')
  offline = ''

  // The first request is still reading the last credit. A competing request
  // must not reuse the same balance before the first write completes.
  usage.image = 9
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  holdRead = () => { holdRead = null; started.resolve(); return resume.promise }
  const first = post(flashBody)
  await started.promise
  const competing = await post(flashBody)
  resume.resolve()
  assert.equal(competing.status, 409)
  assert.equal((await first).status, 200)
  assert.equal((await post(flashBody)).status, 429)
  assert.equal(generated, 4)
  assert.equal(usage.image, 10)
  console.log('PASS: failed writes fail closed; one active credit check per account; no double use of the last credit.')

  // An unlimited, server-authorized owner must not be blocked by the usage DB.
  accountPlan = 'owner'
  offline = 'all'
  const ownerBadge = await credits.GET(new Request('https://malik.test/api/ai/image/credits'))
  assert.equal(ownerBadge.status, 200)
  const ownerBalance = await ownerBadge.json()
  assert.equal(ownerBalance.remaining, Number.MAX_SAFE_INTEGER)
  assert.equal(ownerBalance.used, null)
  assert.equal(ownerBalance.used4k, null)
  const writesBeforeOwner = writeAttempts
  const generatedBeforeOwner = generated
  for (const body of [editBody, flashBody, { ...editBody, chatModelId: 'malik-max' }, { ...editBody, chatModelId: 'malik-turbo' }]) {
    const ownerResponse = await post(body)
    assert.equal(ownerResponse.status, 200)
    const ownerImage = await ownerResponse.json()
    assert.equal(ownerImage.remainingImageCredits, Number.MAX_SAFE_INTEGER)
    assert.ok(ownerImage.imageUrl)
  }
  assert.equal(generated, generatedBeforeOwner + 4)
  assert.equal(writeAttempts, writesBeforeOwner + 4, 'never retry an ambiguous owner usage write')
  accountPlan = 'free'
  const spoofed = await post({ ...flashBody, plan: 'owner' })
  assert.equal(spoofed.status, 503, 'request body cannot grant the owner bypass')
  assert.equal(generated, generatedBeforeOwner + 4)
  console.log('PASS: owner image delivery survives usage DB outage; regular users remain fail-closed.')
  console.log('PASS: edit intent, upload validation, original pixels in multipart, aspect ratio, exact lettering, no text-only fallback, API result and usage.')
} finally { globalThis.fetch = savedFetch }
