/**
 * designer-eye on what the board's frames draw: how well it is set (a score among well-set screens), what a designer
 * would change (must, should, could), each shown on the element it is about, and the fixes it can try, undone as
 * easily. Also said in words, for an agent's tool.
 */
import * as React from "react"

import { ReviewPanel, type ReviewFinding } from "@/components/sluurp/review-panel"
import { tr } from "@/i18n"

type Finding = ReviewFinding
type Eye = {
  review: (root: Element, o: { json: true; keepElements: true }) => Finding[]
  designScore: (root: Element, o: { json: true }) => { score: number; elements: number; flagged: number }
  tryFixes: (root: Element) => { list: string[]; undo: () => void }
}

/** What a frame draws: its app's root. */
const rootOf = (f: HTMLIFrameElement) => f.contentDocument?.getElementById("app") ?? f.contentDocument?.getElementById("root") ?? null
/** The board's frames that have drawn something, in the order they stand: row by row from the top, left to right. */
const drawnFrames = () =>
  [...document.querySelectorAll<HTMLIFrameElement>("[data-board] iframe")]
    .filter((f) => rootOf(f)?.childNodes.length)
    .map((f) => ({ f, r: f.getBoundingClientRect() }))
    .sort((a, b) => (Math.abs(a.r.top - b.r.top) > 8 ? a.r.top - b.r.top : a.r.left - b.r.left))
    .map(({ f }) => f)
const nameOf = (f: HTMLIFrameElement) => `${f.contentWindow?.innerWidth ?? f.clientWidth} px`

/** designer-eye, loaded in the frame itself (it measures with the frame's window). */
async function eyeIn(frame: HTMLIFrameElement): Promise<Eye> {
  const w = frame.contentWindow as Window & { __eye?: Promise<Eye> }
  w.__eye ??= (w as unknown as { eval: (s: string) => Promise<Eye> }).eval('import("/sluurp-measure.js")')
  return w.__eye
}

export type Review = { size: string; frame: HTMLIFrameElement; score: number; flagged: number; elements: number; findings: Finding[] }

/** What a phone's frame shows nearer than 12px to the screen's side, when anything does: the one thing a page must leave room for. */
function gutter(frame: HTMLIFrameElement, root: HTMLElement): { finding: Finding; cost: number } | null {
  const w = frame.contentWindow!.innerWidth
  if (w > 600) return null
  const shown = [...root.querySelectorAll<HTMLElement>("*")].filter((el) => {
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) return false
    return [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) || /^(BUTTON|INPUT|SELECT|TEXTAREA|IMG|SVG)$/i.test(el.tagName)
  })
  if (!shown.length) return null
  const left = Math.min(...shown.map((el) => el.getBoundingClientRect().left))
  const right = w - Math.max(...shown.map((el) => el.getBoundingClientRect().right))
  const sides = [left < 12 ? `${Math.round(Math.max(0, left))}px on the left` : "", right < 12 ? `${Math.round(Math.max(0, right))}px on the right` : ""].filter(Boolean)
  if (!sides.length) return null
  const nearest = shown.find((el) => el.getBoundingClientRect().left === left) ?? shown[0]
  return { finding: { check: "Gutter", severity: 3, text: `On a ${w}px screen its content comes to the side: ${sides.join(" and ")}. Leave at least 16px.`, el: nearest }, cost: 15 * sides.length }
}

/** What is drawn, reviewed at each size it is drawn at (frames still drawing waited for, up to 5 s). */
export async function reviewFrames(): Promise<Review[]> {
  const all = () => document.querySelectorAll("[data-board] iframe").length
  for (let waited = 0; (!drawnFrames().length || drawnFrames().length < all()) && waited < 5000; waited += 100) await new Promise((r) => setTimeout(r, 100))
  const out: Review[] = []
  for (const frame of drawnFrames()) {
    const root = rootOf(frame)!
    const eye = await eyeIn(frame)
    const findings = eye.review(root, { json: true, keepElements: true })
    let { score, flagged, elements } = eye.designScore(root, { json: true })
    const edge = gutter(frame, root)
    if (edge) (findings.unshift(edge.finding), (score = Math.max(0, score - edge.cost)))
    if (!findings.length && score < 90 && flagged) findings.push({ check: "Alignment", severity: 2, text: `${flagged} of ${elements} elements sit a little off the lines the others share: their edges or gaps nearly, not quite, match.` })
    out.push({ size: nameOf(frame), frame, score, flagged, elements, findings })
  }
  return out
}

const MARK: Record<number, string> = { 3: "must", 2: "should", 1: "could" }
/** The review in words: for an agent. */
export async function reviewText(): Promise<string> {
  const all = await reviewFrames()
  if (!all.length) return "Nothing is drawn in the Playground."
  return all
    .map((r) => {
      const head = `At ${r.size}: set with care ${r.score}/100 (${r.flagged} of ${r.elements} elements look off their line).`
      return r.findings.length ? `${head}\n${r.findings.map((f) => `${MARK[f.severity]} · ${f.check}: ${f.text}`).join("\n")}` : `${head} Nothing a designer would change.`
    })
    .join("\n\n")
}

/** The panel: the review, its score and findings at each size, fixes previewed and undone; reviewed again as `again` changes. */
export function DesignPanel({ again, onFixInCode }: { again?: unknown; onFixInCode?: (findings: string) => void }) {
  const [result, setResult] = React.useState<Review[] | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [pick, setPick] = React.useState(0)
  const [tried, setTried] = React.useState<{ label: string; text: string }[]>([])
  const undo = React.useRef<(() => void) | null>(null)
  const run = React.useCallback(async () => {
    setBusy(true)
    const seen = new Promise((r) => setTimeout(r, 400))
    try {
      setResult(await reviewFrames())
      await seen
    } finally {
      setBusy(false)
    }
  }, [])
  React.useEffect(() => {
    const t = setTimeout(() => void run(), 700)
    return () => clearTimeout(t)
  }, [again, run])
  const fix = async () => {
    const undos: (() => void)[] = []
    const list: { label: string; text: string }[] = []
    const one = result?.[Math.min(pick, result.length - 1)]?.frame
    for (const f of one ? [one] : drawnFrames()) {
      const done = (await eyeIn(f)).tryFixes(rootOf(f)!)
      list.push(...done.list.map((text) => ({ label: nameOf(f), text })))
      undos.push(done.undo)
    }
    setTried(list)
    undo.current = () => undos.forEach((u) => u())
    await run()
  }
  // The element a finding is about, outlined in its frame while pointed at.
  const point = (f: Finding, on: boolean) => {
    const h = f.el as HTMLElement | undefined
    if (!h?.style) return
    h.style.outline = on ? "2px solid #f43f5e" : ""
    h.style.outlineOffset = on ? "2px" : ""
    if (on) h.scrollIntoView({ block: "nearest" })
  }
  return (
    <ReviewPanel
      reviews={result?.map((r) => ({ label: r.size, score: r.score, findings: r.findings })) ?? null}
      busy={busy}
      selected={pick}
      onSelectedChange={setPick}
      previewed={tried}
      onPreview={fix}
      onUndo={() => (undo.current?.(), (undo.current = null), setTried([]), void run())}
      onReview={run}
      onFixInCode={onFixInCode}
      onPoint={point}
      words={{ preview: tr("Preview fixes"), undo: tr("Undo preview"), fixInCode: tr("Fix in code"), review: tr("Review again"), nothingDrawn: tr("Nothing drawn to review."), nothingToChange: tr("Nothing a designer would change.") }}
    />
  )
}
