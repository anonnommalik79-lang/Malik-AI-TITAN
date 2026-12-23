"use client"

import { COPY_FAILED } from "@/lib/ui/chat-clipboard"
import { useChatCopy } from "@/hooks/use-chat-copy"
import { codeFenceStart, codeFenceEnd } from "@/lib/ai/code-fences"
import { createContext, Fragment, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"
import { Archive, Check, Copy, Download, ExternalLink, Eye, FileText, Folder, RefreshCw } from "lucide-react"
import { downloadProjectZip, type ProjectZipFile } from "@/lib/business/project-zip"
import { buildCanvasProjectSrcDoc, buildCanvasSrcDoc, createCanvasBlobUrl } from "@/lib/canvas-preview"
import { INLINE_MATH, TexMath, looksLikeMath } from "./malik-tex"
import { markdownTableCells } from "@/lib/ai/markdown-table"
import { MalikReferenceImages, MalikVisualGallery, ReferencePhotoSources, isSafeVisualUrl, type EditorialPlace, type MalikVisualImage } from "./MalikVisualGallery"
import { MalikAnswerVisual } from "./MalikAnswerVisual"
import { MalikAnswerCards } from "./MalikAnswerCards"
import { answerCardBlockToText, parseAnswerCards, type AnswerCardsBlock } from "@/lib/ai/answer-cards"
import { MalikAnswerChecklist } from "./MalikAnswerChecklist"
import { parseAnswerVisual, inferTableVisual, inferListVisual, inferComparisonTable, wantsAnswerVisuals, wantsAnswerChecklist, type AnswerVisual } from "@/lib/ai/answer-visuals"
import { parseAnswerEntity } from "@/lib/ai/answer-entities"
import { allowsAnswerPhotoHints, isAbstractPhotoSubject, planAnswerVisualSlots, referenceSearchTopic, visualSegmentLabel, type AnswerVisualSegment, type AnswerVisualSlot, type ReferenceVisualPlan } from "@/lib/ai/reference-visual-policy"
import { groundedAnswerPhotoPlans, isPhotoLineup, parseAnswerPhotoHints } from "@/lib/ai/answer-photo-hints"
import { sourceReferencePhoto } from "@/lib/media/source-reference-photos"
import { VISUAL_LIMITS, detectVisualFence, sniffPendingVisual, type VisualFenceHint } from "@/lib/visual/detect"
import { isPendulumSimulationRequest } from "@/lib/visual/intent"
import { MalikVisualEngineBlock, MalikVisualPending } from "./visual-engine/MalikVisualBlock"
import { MalikGenerativeUi } from "./generative-ui/MalikGenerativeUi"
import { UI_FENCE } from "@/lib/generative-ui/protocol"
import { coordinateMapLanguage } from "@/lib/generative-ui/coordinate-map-visual"
import { chartDeclinedByUser, plainVisualReason, visualPhotosAllowed } from "@/lib/generative-ui/presentation-policy"

/**
 * Renders an assistant answer as structured text.
 *
 * Deliberately dependency-free and deliberately not `dangerouslySetInnerHTML`:
 * model output is parsed into React elements and never injected as HTML.
 */

import { citationName, hostOf, safeHttps, subjectCitationUrl, trustedLink, type MalikCitation } from "@/lib/ai/citation-names"
import { answerOutline, faqToDetails, prosConsLabel, weightedMatrix, type WeightedMatrix } from "@/lib/ai/answer-layouts"
import { beforeAfterLabel, diffLineKind, diffStats, heatmapTable, heatShade, isUnifiedDiff, parseTextTree, type Heatmap, type TreeNode } from "@/lib/ai/answer-code-views"
import { parseAnswerQuiz, type AnswerQuiz } from "@/lib/ai/answer-quiz"
import { diffLines } from "@/lib/os/diff"
import { MalikAnswerQuiz } from "./MalikAnswerQuiz"
import { MalikOilReport } from "./MalikOilReport"
import { WebsiteProjectCard } from "./work-code/WebsiteProjectCard"
import { isForgeSiteHtml, SitePublishButton, SitePublishStrip, useSitePublish } from "./SitePublish"

/** Heading and card title say the same words (markup and case aside). */
function sameVisualTitle(heading: string, title?: string) {
  const plain = (value: string) => value.replace(/[*_`#]/gu, "").replace(/\s+/gu, " ").trim().toLowerCase()
  return Boolean(title) && plain(heading) === plain(title || "")
}
export type { MalikCitation } from "@/lib/ai/citation-names"

type Props = { text: string; className?: string; allowImages?: boolean; /** Verified reference photos (catalogues, sources), apart from model-written image URLs. Defaults to allowImages. */ referencePhotos?: boolean; autoPreview?: boolean; /** A finished build: each file shows its bar, its code opens on request. */ collapseCode?: boolean; citations?: MalikCitation[]; /** A public answer page: see SharedPageContext. */ shared?: boolean; visualContext?: { question: string; messageId?: string; previousQuestion?: string; previousAnswer?: string; hasAttachment?: boolean; isLatest?: boolean; streaming?: boolean } }

function ScrollableMarkdownTable({ children, label }: { children: ReactNode; label: string }) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const viewportId = useId()
  const [scroll, setScroll] = useState({ left: 0, maximum: 0 })
  const overflowing = scroll.maximum > 2

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    let frame = 0
    const measure = () => {
      frame = 0
      const maximum = Math.max(0, viewport.scrollWidth - viewport.clientWidth)
      const left = Math.max(0, Math.min(maximum, viewport.scrollLeft))
      setScroll((previous) => previous.left === left && previous.maximum === maximum
        ? previous : { left, maximum })
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure)
    }
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule)
    observer?.observe(viewport)
    if (viewport.firstElementChild) observer?.observe(viewport.firstElementChild)
    viewport.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule, { passive: true })
    measure()
    return () => {
      observer?.disconnect()
      viewport.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [])

  const move = (direction: number) => {
    const viewport = viewportRef.current
    if (!viewport) return
    viewport.scrollBy({
      left: direction * Math.max(160, viewport.clientWidth * 0.8),
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    })
  }

  return (
    <div className="malik-md-table-wrap malik-md-table-responsive">
      <div
        ref={viewportRef}
        id={viewportId}
        className="malik-md-table-scroll"
        role="region"
        aria-label={label}
        tabIndex={overflowing ? 0 : undefined}
      >
        {children}
      </div>
      {overflowing ? (
        <div className="malik-md-table-controls" role="group" aria-label="Прокрутка таблицы">
          <button type="button" onClick={() => move(-1)} disabled={scroll.left <= 2} aria-label="Таблица: прокрутить влево" aria-controls={viewportId}>
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m14 6-6 6 6 6" /></svg>
          </button>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={scroll.maximum > 0 ? Math.round(scroll.left / scroll.maximum * 100) : 0}
            aria-label="Положение прокрутки таблицы"
            aria-controls={viewportId}
            onChange={(event) => viewportRef.current?.scrollTo({ left: scroll.maximum * Number(event.currentTarget.value) / 100, behavior: "auto" })}
          />
          <button type="button" onClick={() => move(1)} disabled={scroll.maximum - scroll.left <= 2} aria-label="Таблица: прокрутить вправо" aria-controls={viewportId}>
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m10 6 6 6-6 6" /></svg>
          </button>
        </div>
      ) : null}
    </div>
  )
}

function isProjectArtifactHref(href: string) {
  return /^\/api\/ai\/project\/artifacts\/[^/]+\/download(?:\?|$)/.test(href)
}

/**
 * A line of text: inline maths ($…$, \(…\)) set as formulas, everything
 * else through the ordinary inline rules. Code spans are left alone, so a
 * `$HOME` in backticks stays code.
 */
/**
 * Web sources for [n] markers, read by the chip itself so inline() keeps its
 * simple signature everywhere it is used.
 */
const CitationContext = createContext<MalikCitation[] | null>(null)

/**
 * A public answer page (/a/<id>) shows text its author published, not text
 * the reader asked for: outside links are marked as user content, links into
 * the app's own API stay plain text, and code is not run in a preview.
 */
const SharedPageContext = createContext(false)

/**
 * «[2][3]» after a claim becomes a small source chip - «Anthropic +1» - that
 * opens the first source, the way ChatGPT shows evidence in the text. A
 * number with no matching source is dropped rather than printed raw.
 */
function CitationChip({ numbers, raw }: { numbers: number[]; raw: string }) {
  const sources = useContext(CitationContext)
  if (!sources) return <>{raw}</>
  const found = numbers.map((number) => sources[number - 1]).filter((source): source is MalikCitation => Boolean(source && safeHttps(source.url)))
  if (!found.length) return null
  const first = found[0]
  const label = citationName(first) + (found.length > 1 ? ` +${found.length - 1}` : "")
  return (
    <a href={safeHttps(first.url)} target="_blank" rel="noreferrer noopener" className="malik-md-cite" title={found.map((source) => source.title || citationName(source)).join("\n")}>
      {label}
    </a>
  )
}

/** A file the chat made for its author; on a public page it is only its name. */
function ProjectArtifactLink({ href, label }: { href: string; label: string }) {
  if (useContext(SharedPageContext)) return <>{label}</>
  return (
    <a
      href={href}
      download
      className="my-1 inline-flex max-w-full items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.045] px-3.5 py-2.5 text-sm font-medium text-zinc-100 no-underline transition hover:border-white/20 hover:bg-white/[0.075]"
      aria-label={`${label}. Скачать ZIP`}
    >
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/10 bg-black/30 text-zinc-300">
        <Archive className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 truncate">{label}</span>
      <Download className="ml-1 h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
    </a>
  )
}

/**
 * A Markdown link in a web answer opens the exact evidence page. A model
 * cannot turn another page on the same host into an active citation.
 */
function MarkdownLink({ href, label }: { href: string; label: string }) {
  const sources = useContext(CitationContext)
  const shared = useContext(SharedPageContext)
  const external = /^https?:\/\//i.test(href)
  if (external && sources?.length && !trustedLink(href, sources)) return <>{label}</>
  if (shared && !external) return <>{label}</>
  return (
    <a href={href} target="_blank" rel={shared ? "nofollow ugc noreferrer noopener" : "noreferrer noopener"} className={external ? "malik-md-link is-external" : "malik-md-link"}>
      {label}{external ? <span className="malik-md-link__arrow" aria-hidden="true">↗</span> : null}
    </a>
  )
}

/** Compact bare URLs without inventing evidence or altering the stored answer. */
function BareAnswerLink({ url }: { url: string }) {
  const sources = useContext(CitationContext)
  const safe = safeHttps(url)
  if (!safe) return <>{url}</>
  const source = sources?.find((item) => trustedLink(safe, [item]))
  if (sources?.length && !source) return <>{url}</>
  const label = source?.title?.trim() || hostOf(safe)
  return <MarkdownLink href={safe} label={label || url} />
}

// Repair only recognizable collapsed Russian calendar dates in plain prose.
// Never guess boundaries in arbitrary words, identifiers, code or formulas.
function answerProse(text: string) {
  return text
    .replace(/(?<![\p{L}\p{N}])([0-3]?\d)[ \u00a0]*(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)[ \u00a0]*((?:19|20)\d{2})(?!\d)/giu, "$1 $2 $3")
    .replace(/((?:19|20)\d{2})г\.(?=\s|[—–,;!?]|$)/gu, "$1 г.")
    .replace(/(\d{4} г\.)([—–])(?=\s|\p{L})/gu, "$1 $2")
}

function citationNumbers(token: string) {
  return [...new Set((token.match(/\d{1,2}/g) || []).map(Number).filter((number) => number > 0))]
}

function inlineMath(text: string, keyPrefix: string): ReactNode[] {
  if (!/[$\\]/.test(text)) return inlineBase(text, keyPrefix)
  const out: ReactNode[] = []
  const parts = text.split(/(`[^`\n]+`)/)
  parts.forEach((part, partIndex) => {
    if (!part) return
    if (part.length > 1 && part.startsWith("`") && part.endsWith("`")) {
      out.push(...inlineBase(part, `${keyPrefix}-c${partIndex}`))
      return
    }
    let last = 0
    let piece = 0
    const pattern = new RegExp(INLINE_MATH.source, "g")
    let match: RegExpExecArray | null
    while ((match = pattern.exec(part)) !== null) {
      const tex = match[1] ?? match[2] ?? match[3] ?? match[4] ?? ""
      if (match[2] !== undefined && !looksLikeMath(tex)) continue
      if (match.index > last) out.push(...inlineBase(part.slice(last, match.index), `${keyPrefix}-${partIndex}-${piece++}`))
      out.push(<TexMath key={`${keyPrefix}-${partIndex}-m${piece++}`} tex={tex} display={match[1] !== undefined || match[4] !== undefined} />)
      last = match.index + match[0].length
    }
    if (last < part.length) out.push(...inlineBase(part.slice(last), `${keyPrefix}-${partIndex}-${piece}`))
  })
  return out.length ? out : [text]
}

/**
 * Markdown emphasis may legitimately wrap a formula: **$x < 3$**.
 * Parse that outer emphasis before splitting maths, otherwise the formula
 * splitter leaves the two ** markers on opposite sides and they leak into UI.
 */
function inline(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = []
  const codeParts = text.split(/(`[^`\n]+`)/)

  codeParts.forEach((part, partIndex) => {
    if (!part) return
    if (part.length > 1 && part.startsWith("`") && part.endsWith("`")) {
      out.push(...inlineBase(part, `${keyPrefix}-code-${partIndex}`))
      return
    }

    const emphasis = /(\*\*|__)([^\n]+?)\1/g
    let last = 0
    let strongIndex = 0
    let match: RegExpExecArray | null

    while ((match = emphasis.exec(part)) !== null) {
      const inner = match[2]
      // Plain bold is already handled by inlineBase. We only intercept the
      // cases that would otherwise be split by the maths parser.
      if (!/[$\\]/.test(inner)) continue
      if (match.index > last) out.push(...inlineMath(part.slice(last, match.index), `${keyPrefix}-${partIndex}-pre-${strongIndex}`))
      out.push(
        <strong key={`${keyPrefix}-${partIndex}-strong-${strongIndex}`} className="malik-md-strong">
          {inlineMath(inner, `${keyPrefix}-${partIndex}-strong-${strongIndex}`)}
        </strong>,
      )
      strongIndex += 1
      last = match.index + match[0].length
    }

    if (last < part.length) out.push(...inlineMath(part.slice(last), `${keyPrefix}-${partIndex}-tail`))
  })

  return out.length ? out : [text]
}

/**
 * `**bold**`, `*italic*`, `_italic_`, `code`, and safe http(s)/same-origin API
 * links. An underscore marks emphasis only outside a word, so snake_case and
 * file_names stay as they are; the chat's own notes («_Остановлено…_») use it.
 */
function inlineBase(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const pattern = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\(((?:https?:\/\/|\/api\/)[^\s)]+)\))|((?:\s?(?:\[\d{1,2}(?:\s*[,;]\s*\d{1,2})*\]|【\d{1,2}(?:\s*[,;]\s*\d{1,2})*】))+(?!\())|((?<![\p{L}\p{N}_])_(?![\s_])[^_\n]+?(?<![\s_])_(?![\p{L}\p{N}_]))|(https?:\/\/[^\s<>"«»]+[^\s<>"«».,;:!?)}\]])/gu

  let last = 0
  let match: RegExpExecArray | null
  let index = 0

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(answerProse(text.slice(last, match.index)))
    const token = match[0]
    const key = `${keyPrefix}-i${index++}`

    if (match[9]) {
      nodes.push(<BareAnswerLink key={key} url={token} />)
    } else if (match[7]) {
      nodes.push(<CitationChip key={key} numbers={citationNumbers(token)} raw={token} />)
    } else if (token.startsWith("`")) {
      nodes.push(<code key={key} className="malik-md-code">{token.slice(1, -1)}</code>)
    } else if (token.startsWith("**") || token.startsWith("__")) {
      nodes.push(<strong key={key} className="malik-md-strong">{answerProse(token.slice(2, -2))}</strong>)
    } else if (token.startsWith("[")) {
      const label = token.slice(1, token.indexOf("]"))
      const href = match[6] || "#"
      if (isProjectArtifactHref(href)) {
        nodes.push(<ProjectArtifactLink key={key} href={href} label={label} />)
      } else {
        nodes.push(<MarkdownLink key={key} href={href} label={label} />)
      }
    } else {
      nodes.push(<em key={key} className="malik-md-em">{token.slice(1, -1)}</em>)
    }

    last = match.index + token.length
  }

  if (last < text.length) nodes.push(answerProse(text.slice(last)))
  return nodes.length ? nodes : [answerProse(text)]
}

type ListItem = { text: string; checked: boolean | null; children: ListBlock[] }
type ListBlock = { ordered: boolean; start: number; items: ListItem[]; indent: number }

type Block =
  | { kind: "p"; lines: string[] }
  | { kind: "h"; level: number; text: string }
  | { kind: "list"; list: ListBlock }
  | { kind: "math"; tex: string }
  | {
      kind: "visual"
      visual: AnswerVisual | null
      pending: boolean
      /** A closed fence that claims an interactive Visual Engine type; validated where it is drawn. */
      engine?: VisualFenceHint & { raw: string }
      /** Still streaming, but its type is already known. */
      pendingEngine?: VisualFenceHint | null
    }
  | { kind: "photos"; subjects: ReturnType<typeof parseAnswerPhotoHints>; lineup: boolean }
  | { kind: "cards"; block: AnswerCardsBlock | null; pending: boolean }
  | { kind: "code"; language: string; filename: string; lines: string[] }
  | { kind: "table"; headers: string[]; rows: string[][] }
  | { kind: "images"; images: MalikVisualImage[] }
  | { kind: "quote"; lines: string[] }
  | { kind: "hr" }
  /** <details><summary>…</summary> … </details>: collapsed detail, rendered as Markdown inside. */
  | { kind: "details"; summary: string; body: string; closed: boolean }
  /** «Плюсы» and «Минусы» lists drawn side by side. */
  | { kind: "proscons"; prosTitle: string; consTitle: string; pros: ListBlock; cons: ListBlock }
  /** ```malik-quiz: a knowledge check graded in the chat. */
  | { kind: "quiz"; quiz: AnswerQuiz | null; pending: boolean }
  /** ```malik-oil-report: the visual oil report, recalculated by the deterministic engine. */
  | { kind: "oil"; raw: string; pending: boolean }
  /** ```malik-ui: a Generative UI composition drawn from safe primitives. */
  | { kind: "ui"; raw: string; closed: boolean }

const LIST_ITEM = /^(\s*)([-*•+]|\d{1,3}[.)])\s+(.*)$/
const DETAILS_OPEN = /^\s*<details(?:\s+open)?\s*>\s*(?:<summary>(.*?)<\/summary>)?\s*$/i
const SUMMARY_LINE = /^\s*<summary>(.*?)<\/summary>\s*$/i

/** «Плюсы» + list, then «Минусы» + list (a heading or a bold line each) become one side-by-side block. */
function groupProsCons(blocks: Block[]): Block[] {
  const label = (block: Block | undefined) => block?.kind === "h" ? prosConsLabel(block.text)
    : block?.kind === "p" && block.lines.length === 1 ? prosConsLabel(block.lines[0]) : null
  const title = (block: Block) => block.kind === "h" ? block.text : block.kind === "p" ? block.lines[0] : ""
  const result: Block[] = []
  for (let index = 0; index < blocks.length; index++) {
    const first = label(blocks[index])
    const second = label(blocks[index + 2])
    const firstList = blocks[index + 1]
    const secondList = blocks[index + 3]
    if (first && second && first !== second && firstList?.kind === "list" && secondList?.kind === "list"
      && (blocks[index].kind !== "h" || blocks[index + 2].kind !== "h" || (blocks[index] as { level: number }).level === (blocks[index + 2] as { level: number }).level)) {
      const prosAt = first === "pros" ? index : index + 2
      const consAt = first === "pros" ? index + 2 : index
      result.push({
        kind: "proscons",
        prosTitle: title(blocks[prosAt]).replace(/^[*_]+|[*_:：]+$/g, "").trim(),
        consTitle: title(blocks[consAt]).replace(/^[*_]+|[*_:：]+$/g, "").trim(),
        pros: (blocks[prosAt + 1] as Extract<Block, { kind: "list" }>).list,
        cons: (blocks[consAt + 1] as Extract<Block, { kind: "list" }>).list,
      })
      index += 3
      continue
    }
    result.push(blocks[index])
  }
  return result
}

function indentOf(value: string) {
  return value.replace(/\t/g, "    ").length
}

function taskState(text: string): { text: string; checked: boolean | null } {
  const match = /^\[([ xX])\]\s+(.*)$/.exec(text)
  return match ? { text: match[2], checked: match[1] !== " " } : { text, checked: null }
}

/**
 * A list with its nesting: indented items become a sub-list of the item
 * above them, numbered lists keep their starting number (a list split by a
 * blank line no longer restarts at 1), and "- [x]" becomes a checked box.
 */
function parseList(lines: string[], start: number): { block: ListBlock; next: number } {
  const first = LIST_ITEM.exec(lines[start])!
  const root: ListBlock = { ordered: /\d/.test(first[2]), start: /\d/.test(first[2]) ? Number.parseInt(first[2], 10) || 1 : 1, items: [], indent: indentOf(first[1]) }
  const stack: ListBlock[] = [root]
  let lastItem: ListItem | null = null
  let index = start
  while (index < lines.length) {
    const line = lines[index]
    const match = LIST_ITEM.exec(line)
    if (!match) {
      if (!line.trim()) {
        // A blank line inside a list: it continues when the next line is
        // another item or an indented continuation.
        let ahead = index + 1
        while (ahead < lines.length && !lines[ahead].trim()) ahead += 1
        const nextLine = lines[ahead] || ""
        const nextItem = LIST_ITEM.exec(nextLine)
        if (nextItem && (indentOf(nextItem[1]) > root.indent || /\d/.test(nextItem[2]) === root.ordered)) {
          index = ahead
          continue
        }
        break
      }
      if (lastItem && /^\s{2,}\S/.test(line) && !/^\s*```/.test(line)) {
        lastItem.text = `${lastItem.text} ${line.trim()}`
        index += 1
        continue
      }
      break
    }
    const indent = indentOf(match[1])
    const ordered = /\d/.test(match[2])
    while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop()
    let top = stack[stack.length - 1]
    if (indent >= top.indent + 2 && lastItem) {
      const child: ListBlock = { ordered, start: ordered ? Number.parseInt(match[2], 10) || 1 : 1, items: [], indent }
      lastItem.children.push(child)
      stack.push(child)
      top = child
    } else if (stack.length === 1 && indent <= root.indent && ordered !== root.ordered) {
      // A different kind of list at the top level starts a new block.
      break
    }
    const task = taskState(match[3])
    const item: ListItem = { text: task.text, checked: task.checked, children: [] }
    top.items.push(item)
    lastItem = item
    index += 1
  }
  return { block: root, next: index }
}

function tableCells(line: string) {
  return markdownTableCells(line)
}

function isTableSeparator(line: string) {
  const cells = tableCells(line)
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell))
}

function isTableStart(lines: string[], index: number) {
  return Boolean(lines[index]?.includes("|") && lines[index + 1]?.includes("|") && isTableSeparator(lines[index + 1]))
}

/**
 * While an answer streams, a table's header line arrives before the line
 * that makes it a table: shown alone it is raw «| a | b |» text that snaps
 * into a table a moment later. The trailing header (with a separator still
 * being written) waits until the separator is complete. Code is left alone.
 */
function withoutPendingTable(text: string) {
  const lines = text.split("\n")
  let start = lines.length
  while (start > 0 && /^\s*\|/.test(lines[start - 1])) start -= 1
  const run = lines.length - start
  if (!run || run > 2 || (run === 2 && isTableSeparator(lines[start + 1]))) return text
  let open = ""
  for (const line of lines.slice(0, start)) {
    if (open) { if (codeFenceEnd(line, open)) open = ""; continue }
    open = codeFenceStart(line)?.marker || ""
  }
  if (open) return text
  return lines.slice(0, start).join("\n")
}

const LANGUAGE_EXTENSIONS: Record<string, string> = {
  bash: "sh", c: "c", cpp: "cpp", csharp: "cs", css: "css", csv: "csv", dockerfile: "Dockerfile",
  go: "go", html: "html", java: "java", javascript: "js", js: "js", json: "json", jsx: "jsx",
  kotlin: "kt", markdown: "md", md: "md", mermaid: "mmd", php: "php", powershell: "ps1",
  python: "py", py: "py", react: "tsx", ruby: "rb", rust: "rs", shell: "sh", sh: "sh", sql: "sql",
  swift: "swift", text: "txt", ts: "ts", tsx: "tsx", typescript: "ts", xml: "xml", yaml: "yaml", yml: "yml",
}

function sanitizeArtifactFilename(value: string) {
  const raw = String(value || "")
    .trim()
    .replace(/^(?:filename|file|path)\s*=\s*/i, "")
    .replace(/^[`"']+|[`"',;]+$/g, "")
    .replace(/\\/g, "/")
  const safeParts = raw.split("/")
    .map((part) => part.trim().replace(/\.\.+/g, ".").replace(/[^\p{L}\p{N}._@+ -]/gu, "-"))
    .filter((part) => part && part !== "." && part !== "..")
  return safeParts.join("/").slice(0, 180)
}

function languageFromFilename(filename: string) {
  const extension = filename.split(".").pop()?.toLowerCase() || ""
  const entry = Object.entries(LANGUAGE_EXTENSIONS).find(([, ext]) => ext.toLowerCase() === extension)
  return entry?.[0] || "text"
}

function parseFenceInfo(line: string) {
  const raw = line.trim()
  if (!raw) return { language: "", filename: "" }
  const [first = "", ...rest] = raw.split(/\s+/)
  if (/^(?:filename|file|path)=/i.test(first)) {
    const filename = sanitizeArtifactFilename([first, ...rest].join(" "))
    return { language: languageFromFilename(filename), filename }
  }
  const colon = first.match(/^([\w+.-]+):(.+\.[\w-]+)$/)
  if (colon) return { language: colon[1].toLowerCase(), filename: sanitizeArtifactFilename(colon[2]) }
  if (/^[\w./@+ -]+\.[a-z0-9]{1,12}$/i.test(first) && !rest.length) {
    const filename = sanitizeArtifactFilename(first)
    return { language: languageFromFilename(filename), filename }
  }
  const language = first.replace(/[^\w+.-]/g, "").toLowerCase()
  const filename = sanitizeArtifactFilename(rest.join(" "))
  return { language, filename }
}

function filenameHint(value: string) {
  const match = String(value || "").match(/(?:^|[`\s])([\w@+./ -]+\.[a-z0-9]{1,12})(?:$|[`\s])/i)
  return sanitizeArtifactFilename(match?.[1] || "")
}

function defaultCodeFilename(language: string, index: number) {
  const normalized = language.toLowerCase()
  if (normalized === "html" && index === 0) return "index.html"
  if (normalized === "css" && index <= 1) return "styles.css"
  if (["javascript", "js"].includes(normalized) && index <= 2) return "script.js"
  if (normalized === "json") return index ? `data-${index + 1}.json` : "data.json"
  if (normalized === "csv") return index ? `data-${index + 1}.csv` : "data.csv"
  if (normalized === "mermaid") return index ? `diagram-${index + 1}.mmd` : "diagram.mmd"
  const extension = LANGUAGE_EXTENSIONS[normalized] || "txt"
  if (extension === "Dockerfile") return index ? `Dockerfile.${index + 1}` : "Dockerfile"
  return `file-${index + 1}.${extension}`
}

function normalizeCodeFilenames(blocks: Block[]) {
  const used = new Set<string>()
  let codeIndex = 0
  return blocks.map((block) => {
    if (block.kind !== "code") return block
    let filename = sanitizeArtifactFilename(block.filename) || defaultCodeFilename(block.language, codeIndex)
    const original = filename
    let suffix = 2
    while (used.has(filename.toLowerCase())) {
      const dot = original.lastIndexOf(".")
      filename = dot > 0 ? `${original.slice(0, dot)}-${suffix}${original.slice(dot)}` : `${original}-${suffix}`
      suffix += 1
    }
    used.add(filename.toLowerCase())
    codeIndex += 1
    return { ...block, filename }
  })
}

/** A verified photo line becomes a gallery tile, never raw model-supplied HTML. */
function parseImageLine(line: string): MalikVisualImage | null {
  const match = /^\s*!\[([^\]\n]{0,140})\]\((https:\/\/[^\s)]+)(?:\s+"([^"\n]{0,100})")?\)\s*$/.exec(line)
  if (!match || !isSafeVisualUrl(match[2])) return null
  return { alt: match[1].trim() || "Изображение", url: match[2], credit: match[3]?.trim() }
}

const EMPTY_IMAGE_LINE = /^\s*!\[[^\]\n]*\]\(\s*\)\s*$/u

/**
 * Providers occasionally finish an otherwise-correct answer with one orphan
 * formatting delimiter (for example "$)$" or "answer$$."). Never mutate code
 * fences and never touch a still-streaming answer; completed prose should not
 * expose parser syntax to the user.
 */
function normalizeCompletedFormatting(source: string) {
  let marker = ""
  return String(source || "").replace(/\r\n?/g, "\n").split("\n").map((line) => {
    if (marker) {
      if (codeFenceEnd(line, marker)) marker = ""
      return line
    }
    marker = codeFenceStart(line)?.marker || ""
    if (marker) return line

    let next = line.replace(/\$(?:\\)?([)\]}.,;:!?])\$/g, "$1")
    const displayMarkers = Array.from(next.matchAll(/\$\$/g))
    if (displayMarkers.length % 2 === 1 && !next.trimStart().startsWith("$$")) {
      const lastMarker = displayMarkers[displayMarkers.length - 1]?.index ?? -1
      if (lastMarker >= 0 && /^[\s.,;:!?)}\]]*$/.test(next.slice(lastMarker + 2))) {
        next = next.slice(0, lastMarker) + next.slice(lastMarker + 2)
      }
    }
    return next
  }).join("\n")
}

function parseBlocks(source: string): Block[] {
  const lines = String(source || "").replace(/\r\n?/g, "\n").split("\n")
  const blocks: Block[] = []
  let index = 0
  let pendingFilename = ""

  while (index < lines.length) {
    const line = lines[index]
    const openFence = codeFenceStart(line)
    if (openFence) {
      const fence = parseFenceInfo(openFence.info)
      const body: string[] = []
      index += 1
      while (index < lines.length && !codeFenceEnd(lines[index], openFence.marker)) {
        body.push(lines[index])
        index += 1
      }
      const closed = index < lines.length
      index += 1
      if (fence.language === "malik-visual") {
        const raw = body.join("\n")
        if (!closed) {
          blocks.push({ kind: "visual", visual: null, pending: true, pendingEngine: sniffPendingVisual(raw) })
        } else {
          const visual = parseAnswerVisual(raw)
          const engine = visual ? null : detectVisualFence(raw)
          blocks.push({ kind: "visual", visual, pending: false, engine: engine ? { ...engine, raw } : undefined })
        }
        pendingFilename = ""
        continue
      }
      if (fence.language === UI_FENCE) {
        blocks.push({ kind: "ui", raw: body.join("\n"), closed })
        pendingFilename = ""
        continue
      }
      if (fence.language === "malik-cards") {
        blocks.push({ kind: "cards", block: closed ? parseAnswerCards(body.join("\n")) : null, pending: !closed })
        pendingFilename = ""
        continue
      }
      if (fence.language === "malik-quiz") {
        blocks.push({ kind: "quiz", quiz: closed ? parseAnswerQuiz(body.join("\n")) : null, pending: !closed })
        pendingFilename = ""
        continue
      }
      if (fence.language === "malik-oil-report") {
        blocks.push({ kind: "oil", raw: closed ? body.join("\n") : "", pending: !closed })
        pendingFilename = ""
        continue
      }
      if (fence.language === "malik-photos") {
        blocks.push({ kind: "photos", subjects: closed ? parseAnswerPhotoHints(body.join("\n")) : [], lineup: closed && isPhotoLineup(body.join("\n")) })
        pendingFilename = ""
        continue
      }
      blocks.push({ kind: "code", language: fence.language || languageFromFilename(fence.filename), filename: fence.filename || pendingFilename, lines: body })
      pendingFilename = ""
      continue
    }

    if (!line.trim()) {
      index += 1
      continue
    }

    if (EMPTY_IMAGE_LINE.test(line)) { index += 1; continue }

    // <details> blocks (also what FAQ sections become): the body is Markdown,
    // never HTML. Nested blocks and code fences are respected.
    const details = DETAILS_OPEN.exec(line)
    if (details) {
      let depth = 1
      let fenced = false
      const body: string[] = []
      let summary = details[1] ? details[1].trim() : ""
      index += 1
      while (index < lines.length) {
        const current = lines[index]
        if (/^\s*```/.test(current)) fenced = !fenced
        if (!fenced && DETAILS_OPEN.test(current)) depth += 1
        if (!fenced && /^\s*<\/details>\s*$/i.test(current)) {
          depth -= 1
          if (!depth) break
        }
        if (!summary && !body.some((item) => item.trim()) && SUMMARY_LINE.test(current)) summary = SUMMARY_LINE.exec(current)![1].trim()
        else body.push(current)
        index += 1
      }
      const closed = index < lines.length
      index += 1
      blocks.push({ kind: "details", summary: summary.replace(/<[^>]*>/g, "") || "Подробнее", body: body.join("\n").trim(), closed })
      continue
    }

    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      blocks.push({ kind: "hr" })
      index += 1
      continue
    }

    // Display maths: $$ … $$ or \[ … \], on one line or several. An unclosed
    // block (the answer is still streaming) stays text until it closes.
    const trimmed = line.trim()
    if (trimmed.startsWith("$$") || trimmed.startsWith("\\[")) {
      const close = trimmed.startsWith("$$") ? "$$" : "\\]"
      const opening = trimmed.slice(2)
      const sameLineClose = opening.indexOf(close)
      if (sameLineClose >= 0) {
        const formula = opening.slice(0, sameLineClose).trim()
        const remainder = opening.slice(sameLineClose + close.length)
        if (formula) blocks.push({ kind: "math", tex: formula })
        else blocks.push({ kind: "p", lines: [trimmed.slice(0, sameLineClose + 4)] })
        // A closing delimiter can share the line with prose or the next
        // formula. Do not consume that text as part of the equation.
        if (remainder.trim()) lines[index] = remainder.trimStart()
        else index += 1
        continue
      }
      const body = [opening]
      let end = index + 1
      while (end < lines.length && !lines[end].includes(close)) {
        body.push(lines[end])
        end += 1
      }
      if (end < lines.length) {
        const closing = lines[end].indexOf(close)
        body.push(lines[end].slice(0, closing))
        blocks.push({ kind: "math", tex: body.join("\n").trim() })
        const remainder = lines[end].slice(closing + close.length)
        if (remainder.trim()) { lines[end] = remainder.trimStart(); index = end }
        else index = end + 1
        continue
      }
      // Not closed yet (still streaming): the rest is shown as it is.
      blocks.push({ kind: "p", lines: lines.slice(index).filter((item) => item.trim()) })
      index = lines.length
      continue
    }

    const firstImage = parseImageLine(line)
    if (firstImage) {
      const images: MalikVisualImage[] = [firstImage]
      index += 1
      while (index < lines.length) {
        const next = parseImageLine(lines[index])
        if (!next) break
        images.push(next)
        index += 1
      }
      blocks.push({ kind: "images", images })
      continue
    }

    if (isTableStart(lines, index)) {
      const headers = tableCells(lines[index])
      const rows: string[][] = []
      index += 2
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        const cells = tableCells(lines[index])
        rows.push(headers.map((_, cellIndex) => cells[cellIndex] || ""))
        index += 1
      }
      blocks.push({ kind: "table", headers, rows })
      continue
    }

    const heading = line.match(/^\s*(#{1,6})\s+(.*)$/)
    if (heading) {
      blocks.push({ kind: "h", level: heading[1].length, text: heading[2].trim() })
      pendingFilename = filenameHint(heading[2])
      index += 1
      continue
    }

    if (LIST_ITEM.test(line)) {
      const parsed = parseList(lines, index)
      blocks.push({ kind: "list", list: parsed.block })
      index = Math.max(index + 1, parsed.next)
      continue
    }

    if (/^\s*>\s?/.test(line)) {
      const body: string[] = []
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        body.push(lines[index].replace(/^\s*>\s?/, ""))
        index += 1
      }
      blocks.push({ kind: "quote", lines: body })
      continue
    }

    const paragraph: string[] = []
    while (
      index < lines.length
      && lines[index].trim()
      && !/^\s*(#{1,6}\s|[-*•+]\s|\d+[.)]\s|>|```|\$\$|\\\[)/.test(lines[index])
      && !DETAILS_OPEN.test(lines[index])
      && !isTableStart(lines, index)
      && !parseImageLine(lines[index])
      && !EMPTY_IMAGE_LINE.test(lines[index])
    ) {
      paragraph.push(lines[index])
      index += 1
    }
    // Every pass must consume at least one line, whatever the line is.
    if (!paragraph.length) {
      paragraph.push(lines[index])
      index += 1
    }
    blocks.push({ kind: "p", lines: paragraph })
  }

  return groupProsCons(normalizeCodeFilenames(blocks))
}

const CODE_KEYWORDS = new Set([
  "async", "await", "break", "case", "catch", "class", "const", "continue", "def", "default", "delete",
  "do", "else", "export", "extends", "false", "finally", "for", "from", "function", "if", "import",
  "in", "interface", "let", "new", "null", "return", "static", "super", "switch", "this", "throw",
  "true", "try", "type", "typeof", "undefined", "var", "void", "while", "yield",
])

function coloredCodeLine(line: string, language: string, key: string): ReactNode[] {
  const markup = /^(html|xml|svg|jsx|tsx)$/.test(language) && /^\s*<[/!?a-z]/i.test(line)
  const pythonOrShell = /^(python|py|bash|sh|shell|zsh)$/.test(language)
  const tokenPattern = markup
    ? /(<!--[\s\S]*?-->|<\/?[A-Za-z][\w:-]*|<!DOCTYPE|\/?>|[\w:-]+(?=\s*=)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/gi
    : /(\/\/.*$|\/\*.*?\*\/|#[0-9a-fA-F]{3,8}\b|#[^\n]*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$-]*\b)/g
  const nodes: ReactNode[] = []
  let previous = 0
  let match: RegExpExecArray | null
  let part = 0
  while ((match = tokenPattern.exec(line)) !== null) {
    if (match.index > previous) nodes.push(line.slice(previous, match.index))
    const token = match[0]
    let tone = ""
    if (markup) {
      if (token.startsWith("<") || token === ">" || token === "/>") tone = "tag"
      else if (/^["']/.test(token)) tone = "string"
      else tone = "attribute"
    } else if (token.startsWith("//") || token.startsWith("/*") || (pythonOrShell && token.startsWith("#"))) {
      tone = "comment"
    } else if (/^["'`]/.test(token)) {
      tone = "string"
    } else if (/^#[0-9a-fA-F]{3,8}$/.test(token) || /^\d/.test(token)) {
      tone = "number"
    } else if (CODE_KEYWORDS.has(token)) {
      tone = "keyword"
    } else if (/^\s*\(/.test(line.slice(tokenPattern.lastIndex))) {
      tone = "function"
    } else if (/^\s*:/.test(line.slice(tokenPattern.lastIndex))) {
      tone = "attribute"
    }
    nodes.push(tone ? <span className={`malik-md-token-${tone}`} key={`${key}-${part++}`}>{token}</span> : token)
    previous = tokenPattern.lastIndex
  }
  if (previous < line.length) nodes.push(line.slice(previous))
  return nodes.length ? nodes : [line]
}

function highlightedCode(code: string, language: string) {
  const lines = code.split("\n")
  const baseLanguage = language.toLowerCase()
  let embeddedLanguage = baseLanguage
  return lines.map((line, index) => {
    if (baseLanguage === "html" && /<\/\s*(?:style|script)\s*>/i.test(line)) embeddedLanguage = "html"
    const currentLanguage = embeddedLanguage
    const content = coloredCodeLine(line, currentLanguage, `line-${index}`)
    if (baseLanguage === "html" && /<\s*style\b[^>]*>/i.test(line)) embeddedLanguage = "css"
    if (baseLanguage === "html" && /<\s*script\b[^>]*>/i.test(line)) embeddedLanguage = "javascript"
    return (
      <span className="malik-md-code-line" key={index}>
        <span className="malik-md-code-line-number" aria-hidden="true">{index + 1}</span>
        <span className="malik-md-code-line-text">{content || " "}</span>
      </span>
    )
  })
}

function artifactMime(filename: string) {
  const extension = filename.split(".").pop()?.toLowerCase()
  if (extension === "html") return "text/html;charset=utf-8"
  if (extension === "css") return "text/css;charset=utf-8"
  if (["js", "mjs", "cjs", "jsx"].includes(extension || "")) return "text/javascript;charset=utf-8"
  if (["json", "jsonl"].includes(extension || "")) return "application/json;charset=utf-8"
  if (extension === "csv") return "text/csv;charset=utf-8"
  if (extension === "svg") return "image/svg+xml;charset=utf-8"
  if (["yaml", "yml"].includes(extension || "")) return "application/yaml;charset=utf-8"
  if (extension === "xml") return "application/xml;charset=utf-8"
  return "text/plain;charset=utf-8"
}

function downloadTextArtifact(filename: string, content: string) {
  const blob = new Blob([content], { type: artifactMime(filename) })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename.split("/").pop() || "malik-ai-file.txt"
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

function codeFilesFrom(blocks: Block[]): ProjectZipFile[] {
  return blocks.flatMap((block) => block.kind === "code" && block.language !== "malik-project"
    ? [{ name: block.filename, content: block.lines.join("\n") }]
    : [])
}

function isPreviewableCode(language: string, code: string) {
  const normalized = String(language || "").toLowerCase()
  if (["html", "htm", "svg", "jsx", "tsx", "react"].includes(normalized)) return true
  return /<!doctype html|<(?:html|body|main|section|div|svg|canvas)[\s>]|export\s+default\s+(?:function|class)|\breturn\s*\(\s*</i.test(code)
}

/** A unified diff, line by line: added, removed, hunk headers and file headers. */
function diffCode(code: string) {
  return code.split("\n").map((line, index) => {
    const kind = diffLineKind(line)
    return <span className={`malik-md-code-line is-${kind}`} key={index}>
      <span className="malik-md-code-line-number" aria-hidden="true">{kind === "add" ? "+" : kind === "del" ? "−" : ""}</span>
      <span className="malik-md-code-line-text">{kind === "add" || kind === "del" ? line.slice(1) || " " : line || " "}</span>
    </span>
  })
}

function FileTree({ nodes, level }: { nodes: TreeNode[]; level: number }) {
  return <ul className="malik-md-tree-list" role={level === 1 ? undefined : "group"}>
    {nodes.map((node, index) => <li key={`${node.name}-${index}`} role="treeitem" aria-level={level} aria-expanded={node.directory ? true : undefined}>
      {node.directory && node.children.length
        ? <details open className="malik-md-tree-dir">
            <summary><Folder aria-hidden="true" /><span>{node.name}/</span>{node.comment ? <em>{node.comment}</em> : null}</summary>
            <FileTree nodes={node.children} level={level + 1} />
          </details>
        : <span className="malik-md-tree-file">{node.directory ? <Folder aria-hidden="true" /> : <FileText aria-hidden="true" />}<span>{node.name}{node.directory ? "/" : ""}</span>{node.comment ? <em>{node.comment}</em> : null}</span>}
    </li>)}
  </ul>
}

/** «Было» → «Стало»: the changes between two versions of the same code, computed here. */
function CodeChanges({ before, after }: { before: string; after: string }) {
  const result = useMemo(() => diffLines(before, after), [before, after])
  if (!result.added && !result.removed) return null
  // Unchanged runs longer than a few lines fold to a marker; changes keep two lines of context.
  const keep = result.lines.map((line, index) => line.type !== "same"
    || result.lines.slice(Math.max(0, index - 2), index + 3).some((near) => near.type !== "same"))
  const rows: ReactNode[] = []
  let skipped = 0
  result.lines.forEach((line, index) => {
    if (!keep[index]) { skipped += 1; return }
    if (skipped) { rows.push(<span key={`gap-${index}`} className="malik-md-code-line is-hunk"><span className="malik-md-code-line-number" aria-hidden="true" /><span className="malik-md-code-line-text">… {skipped} без изменений …</span></span>); skipped = 0 }
    const kind = line.type === "add" ? "add" : line.type === "remove" ? "del" : "same"
    rows.push(<span key={index} className={`malik-md-code-line is-${kind}`}>
      <span className="malik-md-code-line-number" aria-hidden="true">{kind === "add" ? "+" : kind === "del" ? "−" : ""}</span>
      <span className="malik-md-code-line-text">{line.text || " "}</span>
    </span>)
  })
  if (skipped) rows.push(<span key="gap-end" className="malik-md-code-line is-hunk"><span className="malik-md-code-line-number" aria-hidden="true" /><span className="malik-md-code-line-text">… {skipped} без изменений …</span></span>)
  return <details className="malik-md-details malik-md-changes" data-malik-code-changes>
    <summary className="malik-md-details-summary">Что изменилось: +{result.added} −{result.removed} строк</summary>
    <pre className="malik-md-pre is-diff"><code>{rows}</code></pre>
  </details>
}

/** A table the answer calls a heatmap: each number gets a grey of its size. */
function HeatmapTable({ headers, rows, heatmap, label, renderCell }: { headers: string[]; rows: string[][]; heatmap: Heatmap; label: string; renderCell: (cell: string, id: string) => ReactNode }) {
  const format = (value: number) => value.toLocaleString("ru-RU", { maximumFractionDigits: 2 })
  return <figure className="malik-md-heatmap" data-malik-heatmap>
    <ScrollableMarkdownTable label={label}>
      <table className="malik-md-table">
        <thead><tr>{headers.map((header, column) => <th scope="col" key={column}>{renderCell(header, `hm-h${column}`)}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, rowIndex) => <tr key={rowIndex}>
            {row.map((cell, column) => {
              const value = heatmap.values[rowIndex]?.[column]
              return column === 0
                ? <th scope="row" key={column}>{renderCell(cell, `hm-r${rowIndex}-c${column}`)}</th>
                : <td key={column} className={value === null || value === undefined ? undefined : "is-heat"} style={value === null || value === undefined ? undefined : heatShade(value, heatmap)}>{renderCell(cell, `hm-r${rowIndex}-c${column}`)}</td>
            })}
          </tr>)}
        </tbody>
      </table>
    </ScrollableMarkdownTable>
    <figcaption className="malik-md-heatmap-legend">
      <span>{format(heatmap.min)}</span><i aria-hidden="true" /><span>{format(heatmap.max)}</span>
      <em>темнее — меньше, светлее — больше</em>
    </figcaption>
  </figure>
}

function CodeBlock({ language, filename, code, previewFiles, autoPreview = false, collapsed = false }: { language: string; filename: string; code: string; previewFiles: ProjectZipFile[]; autoPreview?: boolean; collapsed?: boolean }) {
  const { copy, result } = useChatCopy()
  const copied = result?.ok === true
  const [codeShown, setCodeShown] = useState(!collapsed)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewKey, setPreviewKey] = useState(0)
  const shared = useContext(SharedPageContext)
  const previewable = !shared && isPreviewableCode(language, code)
  const previewSrcDoc = previewable
    ? /\.html?$/i.test(filename) && previewFiles.length > 1
      ? buildCanvasProjectSrcDoc(previewFiles, filename)
      : buildCanvasSrcDoc(code)
    : ""
  useEffect(() => {
    if (autoPreview && previewable && previewSrcDoc) setPreviewOpen(true)
  }, [autoPreview, previewable, previewSrcDoc])
  // A Malik game reports from inside the preview whether it really runs in
  // this browser: the browser check its proof passport could not do on the server.
  const previewFrame = useRef<HTMLIFrameElement>(null)
  const [browserCheck, setBrowserCheck] = useState<{ status: "booted" | "running" | "error"; frames?: number; message?: string } | null>(null)
  useEffect(() => {
    setBrowserCheck(null)
    if (!previewOpen) return
    const onMessage = (event: MessageEvent) => {
      if (!previewFrame.current || event.source !== previewFrame.current.contentWindow) return
      const data = event.data as { type?: unknown; frames?: unknown; playFrames?: unknown; message?: unknown } | null
      if (!data || typeof data.type !== "string") return
      if (data.type === "malik-game-error") setBrowserCheck({ status: "error", message: String(data.message || "").slice(0, 200) })
      else if (data.type === "malik-game-ready") setBrowserCheck({ status: "running", frames: Number(data.playFrames || data.frames) || undefined })
      else if (data.type === "malik-game-booted") setBrowserCheck((current) => current?.status === "running" || current?.status === "error" ? current : { status: "booted" })
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [previewOpen, previewKey, previewSrcDoc])
  const lineCount = Math.max(1, code.split("\n").length)
  // A patch shows what changed; a drawn project tree becomes folders.
  const diff = useMemo(() => isUnifiedDiff(language, code) ? diffStats(code) : null, [language, code])
  const tree = useMemo(() => diff || !/^(?:|text|txt|plaintext|tree|bash|sh|shell|md|markdown)$/i.test(language) ? null : parseTextTree(code), [diff, language, code])
  const [treeAsText, setTreeAsText] = useState(false)
  // A Malik Site Forge page can be published by link straight from the answer.
  const publishable = !shared && isForgeSiteHtml(code)
  const site = useSitePublish(publishable ? code : "")

  const openPreviewInNewTab = () => {
    if (!previewSrcDoc) return
    const url = createCanvasBlobUrl(previewSrcDoc)
    window.open(url, "_blank", "noopener,noreferrer")
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }

  return (
    <>
      <div className={"malik-md-codeblock" + (previewOpen ? " has-live-preview" : "")}>
        <div className="malik-md-codebar">
          <span title={filename}>{tree ? "Структура проекта" : filename || language || "code"}{diff ? <em className="malik-md-diffstat"> +{diff.added} −{diff.removed}</em> : null}</span>
          <div className="malik-md-codebar-actions">
            {tree ? (
              <button type="button" onClick={() => setTreeAsText((value) => !value)} aria-pressed={treeAsText}>
                {treeAsText ? <Folder aria-hidden="true" /> : <FileText aria-hidden="true" />}
                {treeAsText ? "Деревом" : "Текстом"}
              </button>
            ) : null}
            {collapsed ? (
              <button type="button" className={codeShown ? "is-active" : undefined} onClick={() => setCodeShown((value) => !value)} aria-expanded={codeShown} aria-label={codeShown ? "Скрыть код" : "Показать код"}>
                <FileText aria-hidden="true" />
                {codeShown ? "Скрыть код" : "Код"}
              </button>
            ) : null}
            {previewable ? (
              <button
                type="button"
                className={previewOpen ? "is-active" : undefined}
                onClick={() => setPreviewOpen((value) => !value)}
                aria-expanded={previewOpen}
                aria-label={previewOpen ? "Скрыть предпросмотр" : "Открыть предпросмотр"}
              >
                <Eye aria-hidden="true" />
                {previewOpen ? "Скрыть" : "Предпросмотр"}
              </button>
            ) : null}
            {publishable ? <SitePublishButton state={site.state} onPublish={() => void site.publish()} /> : null}
            <button type="button" onClick={() => downloadTextArtifact(filename, code)} aria-label={"Скачать " + filename}>
              <Download aria-hidden="true" />
              Скачать
            </button>
            <button type="button" onClick={() => void copy("code", code)} aria-label={copied ? "Скопировано" : "Копировать код"}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied ? "Скопировано" : "Копировать"}
            </button>
          </div>
        </div>
        <span role="status" className={result?.ok === false ? "block px-3 py-1 text-xs" : "sr-only"}>{result ? copied ? "Скопировано" : COPY_FAILED : ""}</span>
        {publishable ? <SitePublishStrip state={site.state} onUnpublish={(id) => void site.unpublish(id)} onClose={site.reset} /> : null}
        {!codeShown ? null : tree && !treeAsText
          ? <div className="malik-md-tree" role="tree" aria-label="Структура проекта"><FileTree nodes={tree} level={1} /></div>
          : <pre className={"malik-md-pre" + (diff ? " is-diff" : "")} data-language={language || undefined} data-filename={filename}>
              <code>{diff ? diffCode(code) : highlightedCode(code, language)}</code>
            </pre>}
      </div>

      {previewOpen && previewSrcDoc ? (
        <section className="malik-md-live-preview" aria-label="Предпросмотр результата кода">
          <div className="malik-md-live-preview__bar">
            <div className="malik-md-live-preview__title">
              <span className="malik-md-live-preview__mark" aria-hidden="true" />
              <strong>LIVE PREVIEW</strong>
              <span title={filename}>{filename || "generated artifact"}</span>
            </div>
            <div className="malik-md-live-preview__actions">
              <button type="button" onClick={() => setPreviewKey((value) => value + 1)} aria-label="Обновить предпросмотр">
                <RefreshCw aria-hidden="true" />
                Обновить
              </button>
              <button type="button" onClick={openPreviewInNewTab} aria-label="Открыть предпросмотр в новой вкладке">
                <ExternalLink aria-hidden="true" />
                Открыть
              </button>
            </div>
          </div>
          <div className="malik-md-live-preview__stage">
            <iframe
              ref={previewFrame}
              key={"preview-" + previewKey}
              srcDoc={previewSrcDoc}
              title={"Предпросмотр " + (filename || "кода")}
              // Pointer lock lets 3D games look with the mouse; still no same-origin access.
              sandbox="allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock"
            />
          </div>
          <div className="malik-md-live-preview__report" role="status" data-browser-check={browserCheck?.status || undefined}>
            <span className="malik-md-live-preview__report-label">ОТЧЁТ</span>
            <strong>Предпросмотр</strong>
            {browserCheck?.status === "running"
              ? <span>✅ Проверено в вашем браузере: игра запущена{browserCheck.frames ? `, ${browserCheck.frames} кадров` : ""} без ошибок</span>
              : browserCheck?.status === "error"
                ? <span>❌ Ошибка в вашем браузере: {browserCheck.message || "игра остановилась"}. Напишите «исправь игру».</span>
                : browserCheck?.status === "booted"
                  ? <span>Меню игры загрузилось в вашем браузере · нажмите «Играть», чтобы проверить запуск</span>
                  : <span>{lineCount} строк · изолированный sandbox · работу кода проверьте в окне выше</span>}
          </div>
        </section>
      ) : null}
    </>
  )
}

function MarkdownList({ list, keyPrefix, visualSlots, isLatest = false }: { list: ListBlock; keyPrefix: string; visualSlots?: Map<string, AnswerVisualSlot>; isLatest?: boolean }) {
  const items = list.items.map((item, itemIndex) => {
    const key = `${keyPrefix}-${itemIndex}`
    return (
      <li key={key} className={item.checked === null ? undefined : "malik-md-task"}>
        {item.checked === null ? null : <span className={`malik-md-check${item.checked ? " is-checked" : ""}`} aria-label={item.checked ? "выполнено" : "не выполнено"} role="img">{item.checked ? "✓" : ""}</span>}
        {visualSlots?.has(key) ? <MalikReferenceImages question="" planOverride={visualSlots.get(key)!.plan} row isLatest={isLatest}>{inline(item.text, key)}</MalikReferenceImages> : inline(item.text, key)}
        {item.children.map((child, childIndex) => <MarkdownList key={`${key}-c${childIndex}`} list={child} keyPrefix={`${key}-c${childIndex}`} />)}
      </li>
    )
  })
  return list.ordered
    ? <ol className="malik-md-ol" start={list.start !== 1 ? list.start : undefined}>{items}</ol>
    : <ul className="malik-md-ul">{items}</ul>
}

let outlineNavigationInstalled = false

/**
 * One document-level handler for every contents link. The chat may show an
 * answer as a copy of its DOM (an export, a print view), where React handlers and ids do
 * not survive; the link finds its section in the nearest visible copy instead.
 */
function installOutlineNavigation() {
  if (outlineNavigationInstalled || typeof document === "undefined") return
  outlineNavigationInstalled = true
  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[data-malik-toc-target]") : null
    if (!link) return
    event.preventDefault()
    const key = link.getAttribute("data-malik-toc-target") || ""
    let target: HTMLElement | undefined
    for (let scope = link.parentElement; scope && !target; scope = scope.parentElement) {
      target = Array.from(scope.querySelectorAll<HTMLElement>("[data-malik-section]"))
        .find((node) => node.getAttribute("data-malik-section") === key && node.getClientRects().length > 0)
    }
    if (!target) return
    target.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" })
    target.focus({ preventScroll: true })
  })
}

/** «Содержание»: links that scroll to each section of a long answer (no URL change). */
function AnswerOutline({ entries, idFor }: { entries: NonNullable<ReturnType<typeof answerOutline>>; idFor: (position: number) => string }) {
  useEffect(installOutlineNavigation, [])
  return <nav className="malik-md-toc" aria-label="Содержание ответа">
    <p className="malik-md-toc-title">Содержание</p>
    <ol className="malik-md-toc-list">
      {entries.map((entry) => (
        <li key={entry.position} className={`is-depth-${entry.depth}`}>
          <a href="#" data-malik-toc-target={idFor(entry.position)}>{entry.text}</a>
        </li>
      ))}
    </ol>
  </nav>
}

/** A decision matrix whose weighted totals are computed here, not taken from the model. */
function DecisionMatrixTable({ headers, rows, matrix, label, renderCell }: { headers: string[]; rows: string[][]; matrix: WeightedMatrix; label: string; renderCell: (cell: string, id: string) => ReactNode }) {
  const modelRow = matrix.modelTotals?.row
  const format = (value: number) => value.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const winner = matrix.options.find((option) => option.column === matrix.winner)
  return <figure className="malik-md-matrix" data-malik-decision-matrix>
    <ScrollableMarkdownTable label={label}>
      <table className="malik-md-table">
        <thead>
          <tr>{headers.map((header, column) => <th scope="col" key={column} className={column === matrix.winner ? "is-winner" : undefined}>{renderCell(header, `m-h${column}`)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => rowIndex === modelRow ? null : (
            <tr key={rowIndex}>{row.map((cell, column) => <td key={column} className={column === matrix.winner ? "is-winner" : undefined}>{renderCell(cell, `m-r${rowIndex}-c${column}`)}</td>)}</tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="malik-md-matrix-total">
            {headers.map((_, column) => {
              if (column === 0) return <th scope="row" key={column}>Взвешенный итог</th>
              if (column === matrix.weightColumn) return <td key={column}>100%</td>
              const option = matrix.options.find((item) => item.column === column)
              return <td key={column} className={column === matrix.winner ? "is-winner" : undefined}>{option ? format(option.total) : ""}</td>
            })}
          </tr>
        </tfoot>
      </table>
    </ScrollableMarkdownTable>
    <figcaption className="malik-md-matrix-note">
      {winner ? <>Лучший по весам: <strong>{winner.name}</strong>. </> : <>Варианты набрали одинаковый итог. </>}
      Итог посчитан Malik AI: Σ (вес × оценка), веса приведены к 100%.
      {matrix.modelTotals?.mismatch ? <> Итог в ответе модели был посчитан неверно и заменён.</> : null}
    </figcaption>
  </figure>
}

function AnswerEntityCard({ text, description = "" }: { text: string; description?: string }) {
  const entity = parseAnswerEntity(text)
  const [failed, setFailed] = useState(false)
  if (!entity) return null
  const details = [entity.description, description].filter(Boolean).join(" ")
  return <div data-malik-answer-entity className="my-5 flex items-start gap-4">
    <a href={entity.href} target="_blank" rel="noopener noreferrer" aria-label={"Официальный сайт " + entity.name} className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-white sm:h-20 sm:w-20">
      {failed ? <span className="text-2xl font-semibold text-black">{entity.name[0]}</span> : <img src={entity.icon} alt={entity.name} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="h-12 w-12 object-contain sm:h-14 sm:w-14" onError={() => setFailed(true)} />}
    </a>
    <div className="min-w-0"><a href={entity.href} target="_blank" rel="noopener noreferrer" className="text-lg font-semibold text-white">{entity.name}</a>
      {details ? <p className="mt-1 text-base leading-7 text-zinc-100">{inline(details, "entity-" + entity.name)}</p> : null}
    </div>
  </div>
}

/** Match full subject names, not substrings (iPhone 16 must not match iPhone 16 Pro). */
function hasVisualSubject(content: string, topic: string): boolean {
  const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase().replace(/[\u0060*_]/gu, "").replace(/\s+/gu, " ").trim()
  const haystack = normalize(content)
  const needle = normalize(topic)
  if (!needle) return false
  let offset = haystack.indexOf(needle)
  while (offset >= 0) {
    const before = haystack[offset - 1] || ""
    const after = haystack[offset + needle.length] || ""
    if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return true
    offset = haystack.indexOf(needle, offset + 1)
  }
  return false
}

/** A single-person/product request gets the hero. Collections stay compact rows. */
function subjectsWord(count: number) {
  const n = count % 100, last = n % 10
  return n > 10 && n < 20 ? "объектов" : last === 1 ? "объект" : last >= 2 && last <= 4 ? "объекта" : "объектов"
}

function isMultiSubjectVisualQuestion(question: string): boolean {
  return /(?:список|перечисли|все(?:х|ми)?\b|нескольк|сравни|сравнение|участник[ио]|спикер[ыо]|кто\s+(?:будет|был|приехал|выступал)|какие\s+(?:люди|модели|виды)|\b(?:list|all|compare|versus|speakers|participants|attendees|several|multiple|top\s+\d+)\b)/iu.test(question)
}

export function MalikMarkdown({ text, className, allowImages = true, referencePhotos, autoPreview = false, collapseCode = false, citations, shared = false, visualContext }: Props) {
  // `allowImages` governs image URLs the model wrote itself (![](…)); a chat
  // keeps those off. Reference photos are found by the app in catalogues and
  // the answer's own sources, so the chat turns them on separately.
  const question = visualContext?.question || ""
  const hasAttachment = Boolean(visualContext?.hasAttachment)
  const plainVisual = Boolean(question && plainVisualReason(question))
  const noCharts = useMemo(() => chartDeclinedByUser(question), [question])
  const canShowPhotos = !coordinateMapLanguage(question) && visualPhotosAllowed(question, hasAttachment)
  const photosOn = (referencePhotos ?? allowImages) && canShowPhotos
  const streaming = Boolean(visualContext?.streaming)
  // FAQ sections fold into questions only once the answer is complete, so a
  // streaming answer never hides the text that is arriving.
  const normalizedText = useMemo(() => streaming ? withoutPendingTable(text) : faqToDetails(normalizeCompletedFormatting(text)), [text, streaming])
  const blocks = useMemo(() => parseBlocks(normalizedText), [normalizedText])
  const previousQuestion = visualContext?.previousQuestion || ""
  const previousAnswer = visualContext?.previousAnswer || ""
  const structuredPhotos = useMemo(() => {
    const result = new Map<number, Array<{ plan: ReferenceVisualPlan; caption: string }>>()
    if (!photosOn || !allowsAnswerPhotoHints(question, hasAttachment)) return result
    blocks.forEach((block, position) => {
      let subjects: Array<{ name: string; caption: string }> = []
      if (block.kind === "table") {
        const column = block.headers.findIndex((header) => /модел|ноутбук|товар|назван|product|model|name|device|телефон/iu.test(header))
        if (column >= 0) subjects = block.rows.map((row) => ({ name: visualSegmentLabel(row[column] || ""), caption: row.map((cell, index) => index === column ? "" : `${block.headers[index]}: ${cell}`).filter(Boolean).join(" · ") }))
      } else if (block.kind === "visual" && block.visual && (block.visual.type === "bars" || block.visual.type === "metrics")) {
        const visual = block.visual
        subjects = visual.items.map((item) => ({ name: visualSegmentLabel(item.label), caption: `${item.value.toLocaleString("ru-RU")} ${visual.unit || ""}${item.detail ? " · " + item.detail : ""}`.trim() }))
      }
      const photos = subjects.flatMap(({ name, caption }) => {
        const plan: ReferenceVisualPlan = { topic: name, queries: [referenceSearchTopic(name)], explicit: true, entity: true, layout: "landscape" }
        return name.length >= 3 && sourceReferencePhoto(plan, citations) ? [{ plan, caption }] : []
      }).slice(0, 3)
      if (photos.length) result.set(position, photos)
    })
    return result
  }, [blocks, question, hasAttachment, citations, photosOn])
  const checklistPosition = useMemo(() => {
    if (!wantsAnswerChecklist(question) || blocks.some((block) => block.kind === "visual" && block.visual?.type === "checklist")) return -1
    let selected = -1
    blocks.forEach((block, index) => {
      if (block.kind === "list" && block.list.items.length <= 20 && block.list.items.every((item) => !item.children.length)
        && (selected < 0 || block.list.items.length > (blocks[selected] as Extract<Block, { kind: "list" }>).list.items.length)) selected = index
    })
    return selected
  }, [blocks, question])
  const fallbackVisualSlots = useMemo(() => {
    // Structured visualizations already carry their own evidence and image semantics.
    // Never add decorative reference photos beside charts/flows/cards, and never
    // override an explicit malik-photos fence with a guessed comparison lineup.
    // A model photo fence covers its own subjects only: other named subjects
    // of the same answer still get their photos (never a guessed collection).
    const fenced = blocks.some((block) => block.kind === "photos" && block.subjects.length > 0)
    if (!photosOn || blocks.some((block) =>
      (block.kind === "photos" && block.lineup) ||
      (block.kind === "cards" && Boolean(block.block)) ||
      block.kind === "ui" ||
      (block.kind === "visual" && block.visual?.type === "flow")
    )) return new Map<string, AnswerVisualSlot>()
    // Event lineups need explicit subject metadata: a guessed portrait is not attendance evidence.
    if (!question || /(?:спикер|выступ|участни|приехал|присутств|speaker|attend|participant|lineup)/iu.test(question)) return new Map<string, AnswerVisualSlot>()
    // An answer that asks back or talks about making a picture has no subject to show.
    if (/(?:уточните|уточни(?!\p{L})|промпт|prompt|сгенерировать\s+изображени|не\s+могу\s+сгенерировать)/iu.test(text.slice(0, 600))) return new Map<string, AnswerVisualSlot>()
    // A chart or a dates/pricing card does not disable photos in other sections.
    // Only subjects already illustrated by a card own their image slot.
    const illustrated = blocks.flatMap((block) => {
      if (block.kind !== "cards" || !block.block) return []
      const cards = block.block.type === "hero" ? [block.block.item]
        : ["cards", "options", "pricing"].includes(block.block.type) ? (block.block as Extract<AnswerCardsBlock, { type: "cards" | "options" | "pricing" }>).items : []
      return cards.filter((card) => card.image !== undefined || allowsAnswerPhotoHints(question, hasAttachment) && !isAbstractPhotoSubject(card.title)).map((card) => card.title)
    })
    const segments: AnswerVisualSegment[] = []
    blocks.forEach((block, position) => {
      // The last streamed block can still change its subject; anchor only settled blocks.
      if (streaming && position === blocks.length - 1) return
      const key = `b${position}`
      if (block.kind === "h" && !parseAnswerEntity(block.text)) segments.push({ key, text: block.text, kind: "heading" })
      if (block.kind === "p" && !parseAnswerEntity(block.lines.join(" "))) segments.push({ key, text: block.lines.join(" "), kind: "paragraph" })
      if (block.kind === "list") block.list.items.forEach((item, index) => segments.push({ key: `${key}-${index}`, text: item.text, kind: "item" }))
    })
    return new Map(planAnswerVisualSlots(question, segments, previousQuestion, hasAttachment, previousAnswer)
      .filter((slot) => !(fenced && slot.plan.subjects?.length))
      .filter((slot) => !illustrated.some((name) => hasVisualSubject(slot.plan.topic, name) || hasVisualSubject(name, slot.plan.topic)))
      .map((slot) => [slot.key, slot]))
  }, [blocks, question, previousQuestion, previousAnswer, hasAttachment, streaming, photosOn])
  const photoPlans = useMemo(() => {
    const plans = new Map<number, ReturnType<typeof groundedAnswerPhotoPlans>>()
    if (!photosOn) return plans
    // A verified full product collection keeps every exact model, including >12 items.
    if ([...fallbackVisualSlots.values()].some((slot) => slot.plan.subjects?.length)) return plans
    const seen = new Set<string>()
    blocks.forEach((block, position) => {
      if (block.kind !== "photos") return
      const grounded = groundedAnswerPhotoPlans(block.subjects, question, text, hasAttachment, previousQuestion).filter((plan) => {
        const name = plan.topic.toLowerCase()
        if (seen.has(name) || seen.size >= 12) return false
        seen.add(name)
        return true
      })
      if (grounded.length) plans.set(position, grounded)
    })
    return plans
  }, [blocks, fallbackVisualSlots, question, previousQuestion, text, hasAttachment, photosOn])
  const hintedAnchors = useMemo(() => {
    const slots = new Map<string, AnswerVisualSlot>()
    const consumed = new Set<number>()
    const unanchored = new Map<number, ReferenceVisualPlan[]>()
    const occupied = new Set<string>()
    photoPlans.forEach((plans, position) => {
      // A lineup is shown together, side by side, where the model put it.
      const block = blocks[position]
      if (block?.kind === "photos" && block.lineup) { unanchored.set(position, plans); return }
      const remaining: ReferenceVisualPlan[] = []
      for (const plan of plans) {
        const candidates: Array<{ key: string; position: number; priority: number }> = []
        // A fence belongs to its nearby item/heading, never an arbitrary earlier mention.
        for (let index = position - 1; index >= Math.max(0, position - 4); index--) {
          const block = blocks[index]
          if (block.kind === "photos" || block.kind === "visual" || block.kind === "hr") break
          if (block.kind === "h" && hasVisualSubject(block.text, plan.topic) && !parseAnswerEntity(block.text)) {
            candidates.push({ key: `b${index}`, position: index, priority: 0 })
          }
          if (block.kind === "list") block.list.items.forEach((item, itemIndex) => {
            if (hasVisualSubject(item.text, plan.topic) && !item.children.length) {
              candidates.push({ key: `b${index}-${itemIndex}`, position: index, priority: 1 })
            }
          })
          if (block.kind === "p" && hasVisualSubject(block.lines.join(" "), plan.topic)) {
            candidates.push({ key: `b${index}`, position: index, priority: 2 })
          }
        }
        // Headings own their descriptions; list items own their own photos.
        candidates.sort((a, b) => a.priority - b.priority || b.position - a.position)
        const target = candidates.find((candidate) => !occupied.has(candidate.key))
        if (!target) { remaining.push(plan); continue }
        occupied.add(target.key)
        slots.set(target.key, { key: target.key, plan, row: true })
      }
      if (remaining.length) unanchored.set(position, remaining)
      else consumed.add(position)
    })
    return { slots, consumed, unanchored }
  }, [blocks, photoPlans])
  const visualSlots = useMemo(() => {
    const slots = new Map(hintedAnchors.slots)
    const hinted = [...photoPlans.values()].flat()
    for (const [key, slot] of fallbackVisualSlots) {
      if (slots.has(key) || hinted.some((plan) => plan.queries.some((query) => slot.plan.queries.includes(query))
        || hasVisualSubject(slot.plan.topic, plan.topic) || hasVisualSubject(plan.topic, slot.plan.topic))) continue
      slots.set(key, slot)
    }
    return slots
  }, [hintedAnchors, photoPlans, fallbackVisualSlots])
  const photoCount = [...visualSlots.values()].reduce((total, slot) => total + (slot.plan.subjects?.length || 1), 0)
    + [...hintedAnchors.unanchored.values()].reduce((total, plans) => total + plans.length, 0)
  const singleVisualSubject = photoCount === 1 && !isMultiSubjectVisualQuestion(question)
  const headerPhotos = useMemo(() => {
    if (!photosOn) return []
    const plans = [...visualSlots.values()].map((slot) => slot.plan).concat([...hintedAnchors.unanchored.values()].flat())
    const unique = [...new Map(plans.map((plan) => [plan.topic.toLowerCase(), plan])).values()]
    if (unique.some((plan) => plan.kind === "tutorial" || plan.subjects?.length)) return []
    if (singleVisualSubject) return unique.slice(0, 1)
    // A normal multi-subject photo fence is a set of captioned rows, NOT
    // a head-to-head lineup. Only the explicit layout:"lineup" opts in.
    if (blocks.some((block) => block.kind === "photos" && block.subjects.length > 0)
      && !blocks.some((block) => block.kind === "photos" && block.lineup)) return []
    const comparison = /(?:сравни|сравнение|\b(?:compare|versus|vs)\b|салыстыр)/iu.test(question)
      || blocks.some((block) => block.kind === "photos" && block.lineup)
    return comparison && unique.length >= 2 && unique.length <= 4 ? unique : []
  }, [photosOn, visualSlots, hintedAnchors, singleVisualSubject, question, blocks])
  const headerTopics = useMemo(() => new Set(headerPhotos.map((plan) => plan.topic.toLowerCase())), [headerPhotos])
  const inlineVisualSlots = useMemo(() => new Map([...visualSlots].filter(([, slot]) => !headerTopics.has(slot.plan.topic.toLowerCase()))), [visualSlots, headerTopics])
  const photoDescriptions = useMemo(() => {
    const descriptions = new Map<number, Array<{ position: number; lines: string[] }>>()
    const owned = new Set<number>()
    blocks.forEach((block, position) => {
      if (block.kind !== "h" || parseAnswerEntity(block.text) || !inlineVisualSlots.has(`b${position}`)) return
      const paragraphs: Array<{ position: number; lines: string[] }> = []
      for (let next = position + 1; next < blocks.length; next++) {
        const candidate = blocks[next]
        // The model can place its photo metadata before, between or after prose.
        if (candidate.kind === "photos" && hintedAnchors.consumed.has(next)) continue
        if (candidate.kind !== "p" || inlineVisualSlots.has(`b${next}`)) break
        paragraphs.push({ position: next, lines: candidate.lines })
        owned.add(next)
      }
      descriptions.set(position, paragraphs)
    })
    return { descriptions, owned }
  }, [blocks, inlineVisualSlots, hintedAnchors])
  // Several photographed subjects read as one gallery: a wide 01, then pairs
  // side by side (02 + 03), a wide 04… numbered, each with its source. A pair
  // forms only when nothing else stands between the two subjects, so the text
  // keeps its order. Places are kept stable while the answer streams: the
  // newest subject is wide until its partner arrives, then only its class changes.
  const editorial = useMemo(() => {
    const places = new Map<number, EditorialPlace>()
    const none = { places, title: -1, lede: -1, freed: new Set<number>() }
    if (singleVisualSubject) return none
    const subjectHeadings = blocks.flatMap((block, position) => {
      const slot = inlineVisualSlots.get(`b${position}`)
      return block.kind === "h" && slot && slot.plan.kind !== "tutorial" && !slot.plan.subjects?.length ? [position] : []
    })
    // The answer's opening heading above deeper subject headings is its title,
    // never a photographed subject of its own.
    const opening = blocks[0]
    const titled = opening?.kind === "h" && !parseAnswerEntity(opening.text)
      && subjectHeadings.filter((position) => position > 0 && (blocks[position] as Extract<Block, { kind: "h" }>).level > opening.level).length >= 2
    const headings = titled ? subjectHeadings.filter((position) => position > 0) : subjectHeadings
    if (headings.length < 2) return none
    const adjacent = (from: number, to: number) => {
      for (let index = from + 1; index < to; index++) {
        const block = blocks[index]
        if (photoDescriptions.owned.has(index)) continue
        if (block.kind === "photos" && !hintedAnchors.unanchored.get(index)?.some((plan) => !headerTopics.has(plan.topic.toLowerCase()))) continue
        return false
      }
      return true
    }
    // Half a column suits a caption of a sentence or two, not a long section.
    const short = (position: number) => (photoDescriptions.descriptions.get(position) || []).reduce((total, paragraph) => total + paragraph.lines.join(" ").length, 0) <= 420
    let number = 0
    let wideNext = true
    for (let index = 0; index < headings.length; index++) {
      const position = headings[index]
      const partner = headings[index + 1]
      if (!wideNext && partner !== undefined && short(position) && short(partner) && adjacent(position, partner)) {
        places.set(position, { number: ++number, wide: false, left: true })
        places.set(partner, { number: ++number, wide: false, left: false })
        index += 1
        wideNext = true
        continue
      }
      places.set(position, { number: ++number, wide: true, left: false })
      wideNext = false
    }
    // A title heading and its one-line lead open the gallery, as a cover.
    const firstPlace = headings[0]
    const title = opening?.kind === "h" && firstPlace > 0 && !parseAnswerEntity(opening.text) && (titled || !inlineVisualSlots.has("b0")) ? 0 : -1
    const lede = title === 0 && blocks[1]?.kind === "p" && firstPlace > 1 && !inlineVisualSlots.has("b1") ? 1 : -1
    // Paragraphs under the title are its lead and intro, not a photo caption.
    const freed = new Set(title === 0 ? (photoDescriptions.descriptions.get(0) || []).map((paragraph) => paragraph.position) : [])
    return { places, title, lede, freed }
  }, [blocks, inlineVisualSlots, singleVisualSubject, photoDescriptions, hintedAnchors, headerTopics])
  const dataVisuals = useMemo(() => {
    const visuals = new Map<number, AnswerVisual>()
    if (!wantsAnswerVisuals(question)) return visuals
    blocks.forEach((block, position) => {
      if (block.kind === "visual" && block.visual && visuals.size < 2 && !(noCharts && (block.visual.type === "bars" || block.visual.type === "composition"))) visuals.set(position, block.visual)
    })
    // An answer with its own interactive blocks needs no inferred chart beside them.
    if (visuals.size || streaming || blocks.some((block) => (block.kind === "visual" && block.engine) || block.kind === "ui")) return visuals
    let title = ""
    blocks.forEach((block, position) => {
      if (block.kind === "h") title = block.text
      if (visuals.size >= 2) return
      const visual = block.kind === "table" ? inferTableVisual(block.headers, block.rows, question, title)
        : block.kind === "list" ? inferListVisual(block.list.items.map((item) => item.text), question, title) : null
      if (visual && !(noCharts && (visual.type === "bars" || visual.type === "composition"))) visuals.set(position, visual)
    })
    return visuals
  }, [blocks, question, streaming, noCharts])
  // Interactive blocks: honour «без графиков», and cap how many one answer draws.
  const pendulumAllowed = useMemo(() => isPendulumSimulationRequest(question), [question])
  const engineBlocks = useMemo(() => {
    const allowed = new Set<number>()
    if (!wantsAnswerVisuals(question)) return allowed
    blocks.forEach((block, position) => {
      if (block.kind === "visual" && block.engine && !(noCharts && block.engine.type === "chart") && allowed.size < VISUAL_LIMITS.blocksPerAnswer && (block.engine.model !== "simple-pendulum" || pendulumAllowed)) allowed.add(position)
    })
    return allowed
  }, [blocks, question, pendulumAllowed, noCharts])
  // Long answers with several sections get a contents list that scrolls to them.
  const outlineId = useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const outline = useMemo(() => streaming || shared ? null : answerOutline(
    blocks.flatMap((block, position) => block.kind === "h" && !parseAnswerEntity(block.text) ? [{ position, level: block.level, text: block.text }] : []),
    normalizedText.length,
  ), [blocks, normalizedText, streaming, shared])
  const sectionId = (position: number) => `malik-s-${outlineId}-${position}`
  // «Было» / «Стало» code blocks of the same language get the changes between them.
  const codeChanges = useMemo(() => {
    const pairs = new Map<number, { before: string; after: string }>()
    const labelBefore = (position: number) => {
      for (let index = position - 1; index >= Math.max(0, position - 2); index--) {
        const block = blocks[index]
        if (block.kind === "h") return beforeAfterLabel(block.text)
        if (block.kind === "p") return beforeAfterLabel(block.lines.join(" "))
        if (block.kind !== "hr") return null
      }
      return null
    }
    let before: { position: number; code: string; language: string } | null = null
    blocks.forEach((block, position) => {
      if (block.kind !== "code") return
      const label = labelBefore(position)
      if (label === "before") before = { position, code: block.lines.join("\n"), language: block.language }
      else if (label === "after" && before && before.language === block.language && position - before.position <= 4) {
        pairs.set(position, { before: before.code, after: block.lines.join("\n") })
        before = null
      }
    })
    return pairs
  }, [blocks])
  const codeFiles = codeFilesFrom(blocks)
  const primaryPreviewFilename = codeFiles.find((file) => /\.html?$/i.test(file.name))?.name
    || codeFiles.find((file) => isPreviewableCode(languageFromFilename(file.name), file.content))?.name

  const downloadAll = () => {
    if (codeFiles.length === 1) {
      downloadTextArtifact(codeFiles[0].name, codeFiles[0].content)
      return
    }
    if (codeFiles.length > 1) downloadProjectZip("malik-ai-files.zip", codeFiles)
  }

  return (
    <SharedPageContext.Provider value={shared}>
    <CitationContext.Provider value={citations?.length ? citations : null}>
    <ReferencePhotoSources.Provider value={citations || []}>
    <div dir={/[\u0600-\u06ff]/.test(question) && text.includes("Malik Oil AI") ? "rtl" : "auto"} className={["malik-md", editorial.places.size ? "is-editorial" : "", className || ""].filter(Boolean).join(" ")}>
      {headerPhotos.length ? <section className="malik-answer-photo-header" data-malik-photo-header aria-label="Фотографии из источников">
        {headerPhotos.length === 1
          ? <MalikReferenceImages question={question} planOverride={headerPhotos[0]} hero cover isLatest={visualContext?.isLatest} />
          : <div className={`malik-answer-lineup is-${headerPhotos.length}`} data-malik-photo-lineup>
            {headerPhotos.map((plan) => <MalikReferenceImages key={plan.topic} question="" planOverride={plan} compact lineup isLatest={visualContext?.isLatest} />)}
          </div>}
      </section> : null}
      {outline ? <AnswerOutline entries={outline} idFor={sectionId} /> : null}
      {codeFiles.length > 1 ? (
        <div className="malik-md-artifact-toolbar" role="group" aria-label="Файлы ответа">
          <span><Archive aria-hidden="true" /> {codeFiles.length} файлов готовы</span>
          <button type="button" onClick={downloadAll}>
            <Download aria-hidden="true" /> Скачать все ZIP
          </button>
        </div>
      ) : null}
      {blocks.map((block, position) => {
        const key = `b${position}`
        const previous = blocks[position - 1]
        // A card right under a heading with the same words does not repeat it.
        const captionFits = (title?: string) => !(previous?.kind === "h" && sameVisualTitle(previous.text, title))
        const next = blocks[position + 1]
        const slot = inlineVisualSlots.get(key)
        const dataVisual = dataVisuals.get(position)
        const sourcedPhotos = structuredPhotos.get(position)?.filter(({ plan }) => ![...photoPlans.values()].flat().some((hint) => hint.topic === plan.topic)
          && ![...visualSlots.values()].some((slot) => slot.plan.topic === plan.topic)).map(({ plan, caption }) => (
          <MalikReferenceImages key={plan.topic} question={question} planOverride={plan} row isLatest={visualContext?.isLatest}>
            <p className="malik-md-p">{inline(caption, `${key}-${plan.topic}-caption`)}</p>
          </MalikReferenceImages>
        ))
        if (plainVisual && (block.kind === "photos" || block.kind === "ui" || block.kind === "visual")) return null
        if (block.kind === "photos") {
          if (hintedAnchors.consumed.has(position)) return null
          const plans = hintedAnchors.unanchored.get(position)?.filter((plan) => !headerTopics.has(plan.topic.toLowerCase()))
          if (!plans?.length) return null
          if (block.lineup && plans.length >= 2) {
            return <section key={key} data-malik-photo-lineup className={`malik-answer-lineup is-${Math.min(plans.length, 4)}`} aria-label="Сравниваемые варианты">
              {plans.slice(0, 4).map((plan) => <MalikReferenceImages key={plan.topic} question="" planOverride={plan} compact lineup isLatest={visualContext?.isLatest} />)}
            </section>
          }
          // Even an unanchored model hint is a captioned subject row, never a bottom photo grid.
          return <section key={key} data-malik-photo-hints className="my-5 space-y-4" aria-label="Фотографии по теме ответа">
            {plans.map((plan) => <MalikReferenceImages key={plan.topic} question="" planOverride={plan} row={!singleVisualSubject} hero={singleVisualSubject} isLatest={visualContext?.isLatest} />)}
          </section>
        }
        if (block.kind === "ui") return <MalikGenerativeUi key={key} raw={block.raw} closed={block.closed} streaming={streaming} sources={citations} userText={visualContext?.question || undefined} allowReferencePhotos={photosOn} stateKey={visualContext?.messageId ? `${visualContext.messageId}:${key}` : undefined} renderMarkdown={(markdown) => <MalikMarkdown text={markdown} citations={citations} allowImages={false} referencePhotos={false} />} />
        if (block.kind === "cards") {
          if (plainVisual) return block.block ? <p className="malik-md-p whitespace-pre-line" key={key}>{inline(answerCardBlockToText(block.block), key)}</p> : null
          if (block.block) return <MalikAnswerCards key={key} block={block.block} sources={citations} question={question} previousQuestion={previousQuestion} hasAttachment={hasAttachment} allowReferencePhotos={photosOn} autoPhotos={photosOn && allowsAnswerPhotoHints(question, hasAttachment, previousQuestion)} />
          return streaming ? <p key={key} className="malik-md-p" role="status">Собираю карточки…</p> : null
        }
        if (block.kind === "visual" && (block.engine || block.pendingEngine)) {
          if (block.engine) return engineBlocks.has(position) ? <MalikVisualEngineBlock key={key} raw={block.engine.raw} sources={citations} omitCharts={noCharts} stateKey={visualContext?.messageId ? `${visualContext.messageId}:${key}` : undefined} /> : null
          return streaming && block.pendingEngine && !(noCharts && block.pendingEngine.type === "chart") && (block.pendingEngine.model !== "simple-pendulum" || pendulumAllowed) ? <MalikVisualPending key={key} type={block.pendingEngine.type} title={block.pendingEngine.title} /> : null
        }
        if (block.kind === "visual") {
          if (dataVisual) return <Fragment key={key}><MalikAnswerVisual visual={dataVisual} showTitle={captionFits(dataVisual.title)} stateKey={visualContext?.messageId ? `${visualContext.messageId}:${key}` : undefined} />{sourcedPhotos}</Fragment>
          return streaming && !(noCharts && (block.visual?.type === "bars" || block.visual?.type === "composition")) ? <p key={key} className="malik-md-p" role="status">Подготавливаю визуализацию…</p> : null
        }
        // The photo row already owns these paragraphs, including across metadata.
        if (photoDescriptions.owned.has(position) && !editorial.freed.has(position)) return null
        // Compact entity rows retain the model's own description, not canned copy.
        if (block.kind === "p" && previous?.kind === "h" && parseAnswerEntity(previous.text)) {
          // The heading row already includes this paragraph.
          return null
        }
        if (block.kind === "h" && parseAnswerEntity(block.text)) {
          return <AnswerEntityCard key={key} text={block.text} description={next?.kind === "p" ? next.lines.join(" ") : ""} />
        }
        if (block.kind === "p" && parseAnswerEntity(block.lines.join("\n"))) return <AnswerEntityCard key={key} text={block.lines.join("\n")} />

        if (block.kind === "images") return allowImages && canShowPhotos ? <MalikVisualGallery key={key} images={block.images} /> : null

        if (block.kind === "details") {
          // Still arriving: shown open, so the text being written stays visible.
          return <details key={key} className="malik-md-details" open={streaming && !block.closed ? true : undefined}>
            <summary className="malik-md-details-summary">{inline(block.summary, `${key}-summary`)}</summary>
            <div className="malik-md-details-body">
              <MalikMarkdown text={block.body} allowImages={allowImages} referencePhotos={photosOn} citations={citations} shared={shared} visualContext={visualContext ? { ...visualContext, messageId: visualContext.messageId ? `${visualContext.messageId}:${key}` : undefined } : undefined} />
            </div>
          </details>
        }

        if (block.kind === "proscons") {
          return <section key={key} className="malik-md-proscons" aria-label={`${block.prosTitle} и ${block.consTitle}`}>
            {([["pros", block.prosTitle, block.pros, "+"], ["cons", block.consTitle, block.cons, "−"]] as const).map(([side, title, list, mark]) => (
              <div key={side} className={`malik-md-proscons-side is-${side}`}>
                <p className="malik-md-proscons-title"><span aria-hidden="true">{mark}</span> {inline(title, `${key}-${side}-title`)}</p>
                <ul className="malik-md-proscons-list">
                  {list.items.map((item, itemIndex) => <li key={itemIndex}><span className="malik-md-proscons-mark" aria-hidden="true">{mark}</span><span>{inline(item.text, `${key}-${side}-${itemIndex}`)}</span></li>)}
                </ul>
              </div>
            ))}
          </section>
        }

        if (block.kind === "code") {
          if (block.language === "malik-project") {
            try {
              const id = JSON.parse(block.lines.join("\n")).id
              if (typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return <WebsiteProjectCard key={key} id={id} active={Boolean(visualContext?.isLatest)} shared={shared} />
            } catch { /* An incomplete streamed fence is not executable. */ }
            return <p key={key} className="malik-md-p" role="status">Открываю сохранённый проект…</p>
          }
          const changes = codeChanges.get(position)
          return <Fragment key={key}>
            <CodeBlock language={block.language} filename={block.filename} code={block.lines.join("\n")} previewFiles={codeFiles} autoPreview={autoPreview && block.filename === primaryPreviewFilename} collapsed={collapseCode} />
            {changes && !streaming ? <CodeChanges before={changes.before} after={changes.after} /> : null}
          </Fragment>
        }

        if (block.kind === "oil") {
          if (!block.pending) return <MalikOilReport key={key} raw={block.raw} />
          return streaming ? <p key={key} className="malik-md-p" role="status">Malik Oil AI…</p> : null
        }

        if (block.kind === "quiz") {
          if (block.quiz) return <MalikAnswerQuiz key={key} quiz={block.quiz} stateKey={visualContext?.messageId ? `${visualContext.messageId}:${key}` : undefined} />
          return streaming ? <p key={key} className="malik-md-p" role="status">Собираю тест…</p> : null
        }

        if (block.kind === "table") {
          const matrix = weightedMatrix(block.headers, block.rows)
          const heatmap = matrix ? null : heatmapTable(block.headers, block.rows, previous?.kind === "h" ? previous.text : "")
          if (heatmap) return <Fragment key={key}><HeatmapTable headers={block.headers} rows={block.rows} heatmap={heatmap} label={previous?.kind === "h" ? previous.text : "Тепловая карта"} renderCell={(cell, id) => inline(cell, id)} />{sourcedPhotos}</Fragment>
          if (matrix) return <Fragment key={key}><DecisionMatrixTable headers={block.headers} rows={block.rows} matrix={matrix} label={previous?.kind === "h" ? previous.text : "Матрица решений"} renderCell={(cell, id) => inline(cell, id)} />{sourcedPhotos}</Fragment>
          const comparison = inferComparisonTable(block.headers, block.rows, question, previous?.kind === "h" ? previous.text : "")
          if (comparison) return <Fragment key={key}><MalikAnswerVisual visual={comparison} showTitle={captionFits(comparison.title)} />{sourcedPhotos}</Fragment>
          return (
            <Fragment key={key}>
              {dataVisual ? <MalikAnswerVisual visual={dataVisual} showTitle={captionFits(dataVisual.title)} /> : null}
            <ScrollableMarkdownTable label={previous?.kind === "h" ? previous.text : "Таблица ответа"}>
              <table className="malik-md-table">
                <thead>
                  <tr>{block.headers.map((header, cellIndex) => <th scope="col" key={`${key}-h${cellIndex}`}>{inline(header, `${key}-h${cellIndex}`)}</th>)}</tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={`${key}-r${rowIndex}`}>
                      {row.map((cell, cellIndex) => <td key={`${key}-r${rowIndex}-c${cellIndex}`}>{inline(cell, `${key}-r${rowIndex}-c${cellIndex}`)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollableMarkdownTable>
            {sourcedPhotos}
            </Fragment>
          )
        }

        if (block.kind === "h") {
          // The checklist carries this exact heading inside its own header.
          if (next?.kind === "list" && checklistPosition === position + 1) return null
          const level = Math.min(block.level + 1, 6)
          const Tag = `h${level}` as "h2" | "h3" | "h4" | "h5" | "h6"
          const subject = visualSegmentLabel(block.text)
          const href = !/\[[^\]]*\]/u.test(block.text)
            ? subjectCitationUrl(subject, citations) || subjectCitationUrl(referenceSearchTopic(subject), citations) : ""
          const isTitle = editorial.title === position
          const heading = <Tag data-malik-section={outline?.some((entry) => entry.position === position) ? sectionId(position) : undefined} tabIndex={outline ? -1 : undefined} className={`malik-md-h malik-md-h${block.level}${isTitle ? " malik-editorial-title" : ""}`}>{href
            ? <a href={href} target="_blank" rel="noreferrer noopener" className="malik-md-link is-subject">{inline(block.text, key)}</a>
            : inline(block.text, key)}</Tag>
          if (isTitle) return <Fragment key={key}><p className="malik-editorial-eyebrow">Фотогалерея · {editorial.places.size} {subjectsWord(editorial.places.size)}</p>{heading}</Fragment>
          const place = editorial.places.get(position)
          if (slot && place) return <MalikReferenceImages key={key} question={question} planOverride={slot.plan} editorial={place} heading={heading} isLatest={visualContext?.isLatest}>
            {photoDescriptions.descriptions.get(position)?.map((paragraph) => <p key={paragraph.position} className="malik-md-p">{inline(paragraph.lines.join(" "), `b${paragraph.position}-description`)}</p>)}
          </MalikReferenceImages>
          return slot ? <MalikReferenceImages key={key} question={question} planOverride={slot.plan} row={slot.row || !singleVisualSubject} hero={singleVisualSubject} isLatest={visualContext?.isLatest}>
            {heading}{photoDescriptions.descriptions.get(position)?.map((paragraph) => <p key={paragraph.position} className="malik-md-p">{inline(paragraph.lines.join(" "), `b${paragraph.position}-description`)}</p>)}
          </MalikReferenceImages> : <Fragment key={key}>{heading}</Fragment>
        }

        if (block.kind === "list") {
          if (wantsAnswerVisuals(question) && block.list.items.length <= 20 && (checklistPosition === position || block.list.items.every((item) => item.checked !== null && !item.children.length))) {
            const items = block.list.items.map((item) => {
              const heading = /^\*\*([^*]+)\*\*\s*[:—–-]?\s*([\s\S]*)$/u.exec(item.text)
                || /^([^:—–\n]{3,100})\s*[:—–]\s+([\s\S]+)$/u.exec(item.text)
              return { label: heading ? heading[1] : item.text, detail: heading?.[2] || undefined, checked: item.checked === true }
            })
            return <MalikAnswerChecklist key={key} title={previous?.kind === "h" && (checklistPosition === position || /чек|checklist|тізім/iu.test(previous.text)) ? previous.text : "Чек-лист"} items={items} stateKey={visualContext?.messageId ? `${visualContext.messageId}:${key}` : undefined} renderLabel={(label, index) => inline(label, `${key}-task-${index}`)} />
          }
          return <Fragment key={key}>{dataVisual ? <MalikAnswerVisual visual={dataVisual} showTitle={captionFits(dataVisual.title)} /> : null}<MarkdownList list={block.list} keyPrefix={key} visualSlots={inlineVisualSlots} isLatest={visualContext?.isLatest} /></Fragment>
        }

        if (block.kind === "math") return <TexMath key={key} tex={block.tex} display />

        if (block.kind === "quote") {
          return <blockquote key={key} className="malik-md-quote">{inline(block.lines.join(" "), key)}</blockquote>
        }

        if (block.kind === "hr") return <hr key={key} className="malik-md-hr" />

        const paragraph = (
          <p className={editorial.lede === position ? "malik-md-p malik-editorial-lede" : "malik-md-p"}>
            {block.lines.map((line, lineIndex) => (
              <Fragment key={`${key}-${lineIndex}`}>
                {lineIndex > 0 ? <br /> : null}
                {inline(line, `${key}-${lineIndex}`)}
              </Fragment>
            ))}
          </p>
        )
        return slot ? <MalikReferenceImages key={key} question={question} planOverride={slot.plan} row={slot.row || !singleVisualSubject} hero={singleVisualSubject} isLatest={visualContext?.isLatest}>{paragraph}</MalikReferenceImages> : <Fragment key={key}>{paragraph}</Fragment>
      })}
    </div>
    </ReferencePhotoSources.Provider>
    </CitationContext.Provider>
    </SharedPageContext.Provider>
  )
}
