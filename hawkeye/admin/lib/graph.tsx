/**
 * The page as a graph in place of the frames (they keep running under it): the server's sources on the left, the
 * page's components as a tree in the middle, the person on the right; lines between them moving the way data goes
 * (both ways where it can go back). A component clicked is targeted, its code and data below; held, it is previewed
 * as the page draws it; held longer, pinned: a live window onto the page, on the Graph or on the board beside it.
 */
import * as React from "react"
import { signal } from "@sluurp/twist/signals"
import { useSignal } from "@sluurp/react"
import { LayoutGridIcon, Maximize2Icon, Minimize2Icon, ScalingIcon, ScanIcon, UserIcon, InfoIcon, XIcon } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Toggle } from "@/components/ui/toggle"
import { InfiniteCanvas, type CanvasHandle, type CanvasView } from "@/components/sluurp/infinite-canvas"
import { Tip } from "@/components/sluurp/tip"
import { spring, tween } from "@/lib/tween"
import { notify, say } from "@/session"
import { prefsRead, whenPrefs } from "@/prefs"
import { tr } from "@/i18n"
import { devices, listOf } from "../../../studio/admin/lib/devices"
import { fullScreen } from "../../../studio/admin/lib/frames"
import { treemap } from "../../../studio/admin/lib/treemap"
import {
  CHIP, INDENT, ROW, TOP, RESIZE_GRIPS, boardKept, boardOpen, boardWidth, centre, findPinned, flowBack, flowLocked, flowTrail, graphLayouts, graphOf,
  graphOpen, key, live, onGrid, picked, previewOf, said, shownNow, signedOut, spotOf, targeting, tree,
  type BoardPin, type GEdge, type GNode, type PreviewFrame, type SavedGraph, type SavedPin,
} from "./engine"

type P = { x: number; y: number; w: number; o: number }
/** A preview pinned: its name, what it shows, where it stands on its canvas (the Graph's, or the board's). */
type Pin = { id: string; name: string; el: HTMLElement; left: number; top: number; bare?: boolean; where?: "board"; from?: string }
const PIN_AFTER = 1000

/** A canvas as the pins see it: where it is, how far zoomed, its box and its hands. */
type Cam = { view: React.MutableRefObject<CanvasView>; pane: React.RefObject<HTMLDivElement | null>; hands: React.RefObject<CanvasHandle | null> }

export function GraphView() {
  const [g0] = useSignal(tree)
  const [open] = useSignal(graphOpen)
  const [lock] = useSignal(flowLocked)
  const [pk] = useSignal(picked)
  const [full] = useSignal(fullScreen)
  const [bOpen] = useSignal(boardOpen)
  const [bWidth] = useSignal(boardWidth)
  const [hot, setHot] = React.useState<string | null>(null)
  const [again, setAgain] = React.useState(0)
  const [pins, setPins] = React.useState<Pin[]>([])
  const pinsRef = React.useRef(pins)
  pinsRef.current = pins
  const [peeked, setPeeked] = React.useState<{ el: HTMLElement; left: number; top: number; id: string; name: string } | null>(null)
  const [solo, setSolo] = React.useState<"graph" | "board" | null>(null)
  React.useEffect(() => void (!full && setSolo(null)), [full])
  const [fitting, setFitting] = React.useState(true)
  const [boardFitting, setBoardFitting] = React.useState(false)
  const box = React.useRef<HTMLDivElement>(null)
  const graph: Cam = { view: React.useRef({ x: 0, y: 0, zoom: 1 }), pane: React.useRef<HTMLDivElement>(null), hands: React.useRef<CanvasHandle>(null) }
  const board: Cam = { view: React.useRef({ ...boardKept.peek().view, zoom: boardKept.peek().view.z }), pane: React.useRef<HTMLDivElement>(null), hands: React.useRef<CanvasHandle>(null) }
  const [, redraw] = React.useState(0)
  const camOf = (q: { where?: "board" }) => (q.where === "board" ? board : graph)
  const zoomOf = React.useRef(new WeakMap<object, number>()).current
  const pinSize = React.useRef(new WeakMap<object, { w: string; h: string }>()).current
  const overlays = React.useRef(new WeakMap<object, () => void>()).current
  const DEVICES = listOf(devices.peek())

  /** The graph read again when the page's components change, kept when what it would draw is the same. */
  const lastG = React.useRef<{ said: string; g: ReturnType<typeof graphOf> } | null>(null)
  const g = React.useMemo(() => {
    const now = graphOf()
    const s = JSON.stringify([now.nodes.map((n) => [n.id, n.count, n.interactive]), now.sources.map((x) => x.id), now.edges])
    if (lastG.current?.said === s) return lastG.current.g
    lastG.current = { said: s, g: now }
    return now
  }, [g0, again])
  const { nodes, sources, edges, tree: links } = g

  const addressNow = () => {
    if (signedOut.peek()) return "signed-out"
    try {
      const w = live()?.iframe.contentWindow
      return w ? w.location.pathname + w.location.hash : ""
    } catch {
      return ""
    }
  }

  /* ---------------------------------------------- the layout, and where it is kept */

  const parentOf = (id: string) => (id.lastIndexOf(">") > 0 ? id.slice(0, id.lastIndexOf(">")) : null)
  const ancestorsOf = (id: string) => { const out: string[] = []; for (let up = parentOf(id); up; up = parentOf(up)) out.push(up); return out }
  const hasKids = React.useMemo(() => new Set(nodes.map((n) => parentOf(n.id)).filter(Boolean) as string[]), [nodes])
  const unfolded = (id: string, open: Set<string>) => { for (let up = parentOf(id); up; up = parentOf(up)) if (!open.has(up)) return false; return true }
  const widths = React.useMemo(() => {
    const measure = document.createElement("canvas").getContext("2d")!
    measure.font = `500 12px ${getComputedStyle(document.body).fontFamily}`
    return new Map(nodes.map((n) => {
      const w = measure.measureText(n.label).width + (n.part.id ? measure.measureText(` (${n.part.id})`).width : 0)
      return [n.id, Math.min(300, Math.max(CHIP, Math.ceil(w) + (hasKids.has(n.id) ? 22 : 0) + (n.count > 1 ? 26 : 0) + 18))]
    }))
  }, [nodes, hasKids])
  const widthOf = (n: GNode) => Math.ceil((widths.get(n.id) ?? CHIP) / 16) * 16
  /** Where each node goes: all of them, or only a clicked node's flow; the rest where they were, faded out. */
  const layoutFor = (lockId: string | null, open: Set<string>) => {
    const within = (id: string) => !!lockId && id.startsWith(`${lockId}>`) && unfolded(id, new Set([...open, ...ancestorsOf(lockId)]))
    const own = lockId ? [lockId, ...nodes.filter((n) => within(n.id)).map((n) => n.id)] : []
    const keep = lockId ? new Set([...own, ...edges.filter((e) => own.includes(e.from) || own.includes(e.to)).flatMap((e) => [e.from, e.to])]) : null
    const ns = keep ? nodes.filter((n) => keep.has(n.id)) : nodes.filter((n) => unfolded(n.id, open))
    const joins = (id: string) => edges.filter((e) => e.from === id || e.to === id).length
    const ss = (keep ? sources.filter((x) => keep.has(x.id)) : sources).slice().sort((a, b) => joins(b.id) - joins(a.id))
    const base = keep && ns.length ? Math.min(...ns.map((n) => n.depth)) : 0
    const deepest = Math.max(0, ...ns.map((n) => n.depth - base))
    const midX = 256
    const userX = onGrid(Math.max(midX + deepest * INDENT + CHIP, ...ns.map((n) => midX + (n.depth - base) * INDENT + widthOf(n))) + 120)
    const height = Math.max(TOP + ns.length * ROW + 24, TOP + ss.length * 40 + 24, keep ? 120 : 240)
    const at = new Map<string, P>()
    ns.forEach((n, i) => at.set(n.id, { x: midX + (n.depth - base) * INDENT, y: TOP + i * ROW + 14, w: widthOf(n), o: 1 }))
    const gap = ss.length ? (height - TOP - 24) / ss.length : 0
    ss.forEach((x, i) => at.set(x.id, { x: 16, y: onGrid(TOP + gap * (i + 0.5) - 14) + 14, w: 176, o: 1 }))
    at.set("user", { x: userX, y: onGrid(TOP + (height - TOP - 24) / 2 - 14) + 14, w: 112, o: !keep || keep.has("user") ? 1 : 0 })
    // What is folded away sits in the component it is in, unseen; its lines go to that component.
    const shownAs = new Map<string, string>()
    const seen = new Set(ns.map((n) => n.id))
    for (const n of nodes) {
      if (at.has(n.id)) continue
      let up = parentOf(n.id)
      while (up && !seen.has(up)) up = parentOf(up)
      at.set(n.id, { ...(up ? at.get(up)! : { x: midX, y: TOP, w: CHIP }), o: 0 })
      if (up && !keep) shownAs.set(n.id, up)
    }
    for (const x of sources) if (!at.has(x.id)) at.set(x.id, { x: 16, y: TOP, w: 180, o: 0 })
    return { at, w: userX + 140, h: height, shownAs }
  }
  /** Where the person dragged nodes, kept through folding; laying out again starts afresh. */
  const nudged = React.useRef(new Map<string, { dx: number; dy: number }>())
  const aimFor = (lockId: string | null, open: Set<string>) => {
    const l = layoutFor(lockId, open)
    for (const [k, p] of l.at) {
      let dx = 0
      let dy = 0
      for (const [r, d] of nudged.current) if (k === r || k.startsWith(r + ">")) (dx += d.dx), (dy += d.dy)
      if (dx || dy) l.at.set(k, { ...p, x: p.x + dx, y: p.y + dy })
    }
    return l
  }
  const [pos, setPos] = React.useState<Map<string, P>>(new Map())
  const posRef = React.useRef(pos)
  posRef.current = pos
  const [shownAs, setShownAs] = React.useState<Map<string, string>>(new Map())
  const size = React.useRef({ w: 0, h: 0 })
  const [room, setRoom] = React.useState({ w: 400, h: 240 })

  /** Where the view goes to have a graph of this size in it, whole and centred. */
  const fitFor = (w: number, h: number) => {
    const el = graph.pane.current!
    const pad = 24
    const k = Math.max(0.1, Math.min(3, (el.clientWidth - pad * 2) / w, (el.clientHeight - pad * 2) / h))
    return { x: (el.clientWidth - w * k) / 2, y: Math.max(pad, (el.clientHeight - h * k) / 2), zoom: k }
  }
  const fit = () => size.current.w && graph.pane.current && graph.hands.current?.set(fitFor(size.current.w, size.current.h))

  /** The page the Graph is of: each page's Graph kept as it was left (what is unfolded, nodes moved, the view, the pins). */
  const pageKey = React.useRef("")
  const saveBoard = () => {
    const kept = pinsRef.current.filter((q) => q.where === "board" && !q.bare).map((q): BoardPin => {
      const port = portOf(q)
      const be = (q.el as PreviewFrame).__be
      return {
        id: q.id, name: q.name, page: q.from, mark: be?.from.getAttribute("data-src") ?? "",
        spot: be ? (be.from.isConnected ? spotOf(be.from) : (be.from.getAttribute("data-be-spot") ?? undefined)) : undefined,
        left: q.left, top: q.top, zoom: zoomOf.get(q) ?? 1, w: port?.style.width ?? "", h: port?.style.height ?? "", cw: be?.width, ch: be?.height,
        html: q.el.querySelector("div")?.shadowRoot?.innerHTML ?? "", css: `${q.el.style.cssText}\u0001${q.el.querySelector("div")?.style.cssText ?? ""}`,
      }
    })
    const v = board.view.current
    boardKept.change({ view: { x: v.x, y: v.y, z: v.zoom }, pins: kept })
  }
  const saveLayout = () => {
    if (!pageKey.current) return
    const pinned = pinsRef.current.filter((q) => !q.bare && q.where !== "board").map((q): SavedPin => {
      const port = portOf(q)
      const be = (q.el as PreviewFrame).__be
      return { id: q.id.split("~")[0]!, left: q.left, top: q.top, zoom: zoomOf.get(q) ?? 1, w: port?.style.width ?? "", h: port?.style.height ?? "", cw: be?.width, ch: be?.height }
    })
    const v = graph.view.current
    const all: Record<string, SavedGraph> = { ...graphLayouts.peek(), [pageKey.current]: { open: [...graphOpen.peek()], nudged: [...nudged.current], view: fitting ? null : { x: v.x, y: v.y, z: v.zoom }, pins: pinned, at: Date.now() } }
    // The last 50 pages' only: the longest untouched let go.
    for (const k of Object.keys(all).sort((a, b) => (all[b]!.at ?? 0) - (all[a]!.at ?? 0)).slice(50)) delete all[k]
    graphLayouts.change(all)
    saveBoard()
  }

  // A page opened again: as it was left; another address, the one left kept and this one's own pins in place of those.
  React.useEffect(() => {
    if (!nodes.length) return
    const doc0 = nodes[0]!.el.ownerDocument
    const key0 = doc0.location.pathname + doc0.location.hash
    if (!prefsRead()) return whenPrefs(() => setAgain((n) => n + 1))
    if (key0 === pageKey.current) return
    if (pageKey.current) (saveLayout(), setPins((all) => all.filter((q) => q.bare || q.where === "board")))
    pageKey.current = key0
    const known = new Set([...nodes.map((n) => n.id), ...sources.map((x) => x.id), "user"])
    const kept = graphLayouts.peek()[key0]
    if (!kept || ![...kept.open, ...kept.nudged.map(([id]) => id), ...kept.pins.map((q) => q.id)].every((id) => known.has(id))) return
    graphOpen.set(new Set(kept.open.filter((id) => known.has(id))))
    nudged.current = new Map(kept.nudged)
    if (kept.view) (setFitting(false), graph.hands.current?.set({ x: kept.view.x, y: kept.view.y, zoom: kept.view.z }))
    requestAnimationFrame(() => {
      const a = box.current!.getBoundingClientRect()
      const back = kept.pins.flatMap((sp, i) => {
        const n = nodes.find((m) => m.id === sp.id)
        const el = n && previewOf(n.el, Math.max(240, a.width - 24), Math.max(200, a.height - 24), false, sp.cw, sp.ch)
        if (!n || !el) return []
        const q: Pin = { id: i ? `${sp.id}~${i}` : sp.id, name: n.part.id ? `${n.label} (${n.part.id})` : n.label, el, left: sp.left, top: sp.top }
        zoomOf.set(q, sp.zoom)
        if (sp.w) pinSize.set(q, { w: sp.w, h: sp.h })
        return [q]
      })
      setPins((all) => [...all, ...back])
    })
  }, [nodes])

  // A node clicked, or back, or one unfolded: every node springs to where it goes, the lines with them, the view fitting it.
  React.useEffect(() => {
    const aim = aimFor(lock?.id ?? null, open)
    setShownAs(aim.shownAs)
    size.current = { w: aim.w, h: aim.h }
    const from = new Map(posRef.current)
    if (!from.size) {
      setPos(aim.at)
      setRoom({ w: Math.max(aim.w, 400), h: Math.max(aim.h, 240) })
      if (fitting) requestAnimationFrame(fit)
      return
    }
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches
    const order = [...aim.at.entries()].sort((p, q) => p[1].y - q[1].y).map(([id]) => id)
    const holders = order.map((id) => {
      const a = from.get(id) ?? aim.at.get(id)!
      const h = document.createElement("i")
      h.dataset.id = id
      h.style.setProperty("--x", String(a.x))
      h.style.setProperty("--y", String(a.y))
      h.style.setProperty("--o", String(a.o))
      return h
    })
    const read = () => {
      const next = new Map<string, P>()
      for (const h of holders) {
        const id = h.dataset.id!
        next.set(id, { x: Number(h.style.getPropertyValue("--x")), y: Number(h.style.getPropertyValue("--y")), w: aim.at.get(id)!.w, o: Math.max(0, Math.min(1, Number(h.style.getPropertyValue("--o")))) })
      }
      setPos(next)
    }
    const leaving = holders.filter((h) => aim.at.get(h.dataset.id!)!.o < (from.get(h.dataset.id!)?.o ?? 1))
    const coming = holders.filter((h) => aim.at.get(h.dataset.id!)!.o > (from.get(h.dataset.id!)?.o ?? 0))
    const each = still ? 0 : Math.min(0.012, 0.18 / Math.max(1, order.length))
    const running = [
      tween(holders, { "--x": (i: number) => aim.at.get(order[i]!)!.x, "--y": (i: number) => aim.at.get(order[i]!)!.y } as never, {
        duration: still ? 0 : 0.3, ease: spring(0.25), stagger: { each }, onUpdate: read,
        onComplete: () => (setPos(aim.at), setRoom({ w: Math.max(aim.w, 400), h: Math.max(aim.h, 240) })),
      }),
      ...(leaving.length ? [tween(leaving, { "--o": 0 }, { duration: still ? 0 : 0.1, ease: "power1.out" })] : []),
      ...(coming.length ? [tween(coming, { "--o": 1 }, { duration: still ? 0 : 0.18, delay: still ? 0 : 0.14, ease: "power1.out" })] : []),
    ]
    if (fitting) requestAnimationFrame(fit)
    return () => running.forEach((t) => t.kill())
  }, [nodes, lock?.id, open])

  /* ---------------------------------------------- pins */

  const portOf = (q: object) => [...document.querySelectorAll<HTMLElement>("[data-pin]")].find((d) => (d as HTMLElement & { __q?: object }).__q === q)
  const unpin = (q: Pin) => (overlays.get(q)?.(), setPins((all) => all.filter((x) => x !== q)))
  // A menu opened from a pin closes on a press anywhere else, as the page's own menu does.
  React.useEffect(() => {
    const outside = (e: Event) => {
      const inMenu = (e.target as Element | null)?.closest?.("[data-pin]") as (HTMLElement & { __q?: object }) | null
      for (const q of pinsRef.current.filter((q) => q.bare)) if (!inMenu || inMenu.__q !== q) unpin(q)
    }
    for (const type of ["pointerdown", "mousedown"]) window.addEventListener(type, outside, true)
    return () => { for (const type of ["pointerdown", "mousedown"]) window.removeEventListener(type, outside, true) }
  }, [])
  /** Where a new pin goes on a canvas: in rows, each after the last one in the last row while it fits, else a row under them. */
  const spotFor = (where: Pin["where"], w: number) => {
    const c = camOf({ where })
    const pane = c.pane.current!
    const { x, y, zoom: k } = c.view.current
    const r = pane.getBoundingClientRect()
    const toWorld = (b: DOMRect) => ({ l: (b.left - r.left - x) / k, t: (b.top - r.top - y) / k, r: (b.right - r.left - x) / k, b: (b.bottom - r.top - y) / k })
    const placed = pinsRef.current.filter((q) => q.where === where && !q.bare).map((q) => portOf(q)).filter((p): p is HTMLElement => !!p).map((p) => toWorld(p.getBoundingClientRect()))
    const nodesAt = where ? [] : [...pane.querySelectorAll<HTMLElement>("[data-node]")].map((o) => toWorld(o.getBoundingClientRect())).filter((b) => b.r > b.l)
    const startX = nodesAt.length ? onGrid(Math.max(...nodesAt.map((b) => b.r)) + 48) : onGrid((24 - x) / k)
    const startY = nodesAt.length ? onGrid(Math.min(...nodesAt.map((b) => b.t))) : onGrid((24 - y) / k)
    const edge = Math.max((r.width - x) / k - 24, startX + w)
    if (!placed.length) return { left: startX, top: startY }
    const rowTop = Math.max(...placed.map((b) => b.t))
    const row = placed.filter((b) => Math.abs(b.t - rowTop) < 2)
    const next = Math.round(Math.max(...row.map((b) => b.r)) + 16)
    return next + w <= edge ? { left: next, top: Math.round(rowTop) } : { left: startX, top: Math.round(Math.max(...placed.map((b) => b.b)) + 16) }
  }
  /** A pin re-rendered: the field being typed in kept focused, its caret where it was. */
  const swapIn = (q: Pin, fresh: HTMLElement) => {
    const old = (q.el as PreviewFrame).__be
    const typing = q.el.querySelector("div")?.shadowRoot?.activeElement as HTMLInputElement | null | undefined
    const real = typing && old?.origin.get(typing)
    const at = typing && "selectionStart" in typing ? [typing.selectionStart, typing.selectionEnd] : null
    q.el.replaceWith(fresh)
    q.el = fresh
    if (!real) return
    const be = (fresh as PreviewFrame).__be
    const same = [...(fresh.querySelector("div")?.shadowRoot?.querySelectorAll<HTMLInputElement>("input, textarea, [contenteditable]") ?? [])].find((c) => be?.origin.get(c) === real)
    if (!same) return
    same.focus({ preventScroll: true })
    if (at && at[0] != null) try { same.setSelectionRange(at[0]!, at[1]!) } catch {}
  }
  /** A press in a pin is the page's: made on the original, the pin drawn again; what it opened (a menu, a dialog) pinned beside it. */
  const pressIn = (q: Pin, e: MouseEvent) => {
    const be = (q.el as PreviewFrame).__be
    const answers = !!be && e.composedPath().some((t) => (t as Node).nodeType === 1 && be.origin.has(t as Element) && be.origin.get(t as Element)!.isConnected)
    if (!answers) {
      const pressable = e.composedPath().some((t) => (t as Element).matches?.("button, a[href], input, select, textarea, [role=button], [role=link]"))
      if (pressable) say({ kind: "info", message: tr("You can't do this here: this window is for testing purposes.") })
      return
    }
    const target = e.composedPath().find((t) => (t as Node).nodeType === 1 && be.origin.has(t as Element)) as Element | undefined
    const hit = target && be.origin.get(target)
    const real = hit && ((hit.closest("button, a[href], [role], input, select, textarea, label, summary") as Element | null) ?? hit)
    if (!real) return
    const doc = real.ownerDocument
    const before = shownNow(doc)
    // A press in a pin goes nowhere: a link, or the app moving to another screen, said instead, the page left where it was.
    const pw = doc.defaultView
    const was = pw?.location.href
    const noLink = (c: Event) => {
      const a = (c.target as Element).closest?.("a[href]") as HTMLAnchorElement | null
      if (!a || c.defaultPrevented || a.getAttribute("href")?.startsWith("javascript:")) return
      c.preventDefault()
      notify(`${tr("Navigate to")}: ${a.href}`)
    }
    doc.addEventListener("click", noLink)
    setTimeout(() => {
      doc.removeEventListener("click", noLink)
      try {
        if (!pw || !was || pw.location.href === was) return
        notify(`${tr("Navigate to")}: ${pw.location.href}`)
        pw.history.back()
      } catch {}
    }, 600)
    const pressedAt = target!.getBoundingClientRect()
    const realAt = real.getBoundingClientRect()
    const w = doc.defaultView as (Window & typeof globalThis) | null
    if (w) {
      const b = real.getBoundingClientRect()
      const at = { bubbles: true, cancelable: true, composed: true, view: w, button: 0, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }
      const down = { ...at, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true }
      const up = { ...at, buttons: 0, pointerId: 1, pointerType: "mouse", isPrimary: true }
      if (real.dispatchEvent(new w.PointerEvent("pointerdown", down))) real.dispatchEvent(new w.MouseEvent("mousedown", down))
      real.dispatchEvent(new w.PointerEvent("pointerup", up))
      real.dispatchEvent(new w.MouseEvent("mouseup", up))
      real.dispatchEvent(new w.MouseEvent("click", up))
    }
    setTimeout(() => {
      const again = previewOf(be.from, be.roomW, be.roomH, be.overlay, be.width, be.height)
      if (again) swapIn(q, again)
      const opened = [...shownNow(doc)].filter((o) => !before.has(o) && ![...before].some((b) => b.contains(o)))
      let top = opened.find((o) => !opened.some((x) => x !== o && x.contains(o)))
      if (!top) return
      const seen = (el: Element) => {
        const st = doc.defaultView!.getComputedStyle(el)
        return (st.backgroundColor !== "rgba(0, 0, 0, 0)" && st.backgroundColor !== "transparent") || parseFloat(st.borderTopWidth) > 0 || st.boxShadow !== "none"
      }
      while (top.children.length === 1 && !seen(top)) top = top.children[0] as HTMLElement
      const area = box.current!.getBoundingClientRect()
      const shot = previewOf(top, Math.max(320, area.width - 48), Math.max(240, area.height - 72), true)
      const name = top.getAttribute("aria-label") || top.querySelector("h1, h2, h3, [role=heading]")?.textContent?.trim() || top.getAttribute("role") || "popover"
      const shut = () => {
        if (!top!.isConnected) return
        ;(doc.activeElement ?? doc.body).dispatchEvent(new (w?.KeyboardEvent ?? KeyboardEvent)("keydown", { key: "Escape", bubbles: true }))
        if (top!.matches(":popover-open")) (top as HTMLElement).hidePopover?.()
      }
      if (!shot) return shut()
      // A menu over the pin, just under what was pressed in it, as the page opens it; a dialog laid out with the others.
      const bare = !top.matches("[role=dialog], [role=alertdialog]")
      const c = camOf(q)
      const pr = c.pane.current!.getBoundingClientRect()
      const v = c.view.current
      const spot = bare ? null : spotFor(q.where, (parseFloat(shot.style.width) || 432) + 48)
      const placed = top.getBoundingClientRect()
      const k = pressedAt.width && realAt.width ? pressedAt.width / realAt.width : 1
      const sx = pressedAt.left + (placed.left - realAt.left) * k
      const sy = pressedAt.top + (placed.top - realAt.top) * k
      const pin: Pin = {
        id: `${q.id}>${Date.now()}`, name: `${q.name.split(" (")[0]} › ${name}`, el: shot, bare, where: q.where,
        left: bare ? (sx - pr.left - v.x) / v.zoom : (spot?.left ?? q.left + 32),
        top: bare ? (sy - pr.top - v.y) / v.zoom : (spot?.top ?? q.top + 32),
      }
      overlays.set(pin, shut)
      setPins((all) => [...all, pin])
    }, 320)
  }

  /* ---------------------------------------------- the board beside the Graph */

  const boardPorts = () => [...(board.pane.current?.querySelectorAll<HTMLElement>("[data-pin]") ?? [])]
  /** The board's pins all in view, as large as fits (never past 100%). */
  const fitBoard = () => {
    const ps = boardPorts()
    const pane = board.pane.current
    if (!pane || !ps.length) return
    const l = Math.min(...ps.map((p) => p.offsetLeft))
    const t = Math.min(...ps.map((p) => p.offsetTop))
    const r = Math.max(...ps.map((p) => p.offsetLeft + p.offsetWidth))
    const b = Math.max(...ps.map((p) => p.offsetTop + p.offsetHeight))
    const pad = 24
    const k = Math.max(0.1, Math.min(1, (pane.clientWidth - pad * 2) / (r - l), (pane.clientHeight - pad * 2) / (b - t)))
    board.hands.current?.set({ zoom: k, x: (pane.clientWidth - (r - l) * k) / 2 - l * k, y: Math.max(pad, (pane.clientHeight - (b - t) * k) / 2) - t * k })
    saveBoard()
  }
  /** The board's pins laid as the frames are (a treemap), as large as the view allows. */
  const arrangeBoard = () => {
    const ps = boardPorts().filter((p) => (p as HTMLElement & { __q?: Pin }).__q && !(p as HTMLElement & { __q?: Pin }).__q!.bare)
    const pane = board.pane.current
    if (!pane || !ps.length) return
    const laid = treemap(ps.map((p, i) => ({ id: i, w: p.offsetWidth, h: p.offsetHeight })), pane.clientWidth - 48, pane.clientHeight - 48, (k: number) => 16 / k)
    ps.forEach((p, i) => {
      const q = (p as HTMLElement & { __q?: Pin }).__q!
      const [x0, y0] = laid.at.get(i)!
      q.left = x0
      q.top = y0
      Object.assign(p.style, { left: `${x0}px`, top: `${y0}px` })
    })
    setBoardFitting(true)
    fitBoard()
  }
  // The board as it was left: each pin drawn live from the page once its frames have it, else as it was copied.
  React.useEffect(() => whenPrefs(() => requestAnimationFrame(() => {
    const doc = live()?.iframe.contentDocument ?? document
    const a = box.current?.getBoundingClientRect()
    if (!a) return
    const back = boardKept.peek().pins.map((bp): Pin => {
      const on = findPinned(doc, bp.mark || null, bp.spot ?? null)
      let el = on ? previewOf(on, Math.max(240, a.width - 24), Math.max(200, a.height - 24), false, bp.cw, bp.ch) : null
      if (!el) {
        const [outer, inner = ""] = bp.css.split("\u0001")
        el = document.createElement("div")
        el.style.cssText = outer!
        const host = document.createElement("div")
        host.style.cssText = inner
        host.attachShadow({ mode: "open" }).innerHTML = bp.html
        el.append(host)
        const from = doc.createElement("div")
        if (bp.mark) from.setAttribute("data-src", bp.mark)
        if (bp.spot) from.setAttribute("data-be-spot", bp.spot)
        ;(el as PreviewFrame).__be = { from, origin: new WeakMap(), roomW: Math.max(240, a.width - 24), roomH: Math.max(200, a.height - 24), width: bp.cw, height: bp.ch }
      }
      const q: Pin = { id: bp.id, name: bp.name, el, left: bp.left, top: bp.top, where: "board", from: bp.page }
      zoomOf.set(q, bp.zoom)
      if (bp.w) pinSize.set(q, { w: bp.w, h: bp.h })
      return q
    })
    if (back.length) setPins((all) => [...all.filter((q) => q.where !== "board"), ...back])
  })), [])

  /* ---------------------------------------------- nodes */

  const peekTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const pinTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const near = React.useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const e of edges) {
      ;(m.get(e.from) ?? m.set(e.from, new Set()).get(e.from)!).add(e.to)
      ;(m.get(e.to) ?? m.set(e.to, new Set()).get(e.to)!).add(e.from)
    }
    return m
  }, [edges])
  const locked = lock?.id ?? null
  const inLocked = (id: string) => !!locked && (id === locked || id.startsWith(`${locked}>`))
  const at = (id: string) => pos.get(shownAs.get(id) ?? id)
  const touches = (e: GEdge) => {
    if (locked && !hot) return inLocked(e.from) || inLocked(e.to)
    const h = hot ?? locked
    const f = shownAs.get(e.from) ?? e.from
    const t = shownAs.get(e.to) ?? e.to
    return !h || f === h || t === h || (locked === h && (inLocked(e.from) || inLocked(e.to)))
  }
  const moving = (e: GEdge) => !!hot && ((shownAs.get(e.from) ?? e.from) === hot || (shownAs.get(e.to) ?? e.to) === hot)
  const curve = (a: P, b: P, lift = 0) => {
    const x1 = a.x + a.w
    const y1 = a.y + lift
    const x2 = b.x
    const y2 = b.y + lift
    const mx = (x1 + x2) / 2
    return `M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`
  }
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches
  const FLOW: React.CSSProperties = { strokeDasharray: "6 8", ...(still ? {} : { animation: "be-flow 1.1s linear infinite" }) }

  /** A node: pressed and held, previewed as the page draws it; held longer (or Shift), pinned; dragged, moved; double-clicked, its flow alone. */
  const press = (id: string, e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || (e.target as Element).closest?.("[data-fold]")) return
    const root = [...posRef.current.keys()].filter((k) => id === k || id.startsWith(k + ">")).sort((m, n) => m.length - n.length)[0] ?? id
    const sx = e.clientX
    const sy = e.clientY
    const p0 = new Map([...posRef.current].filter(([k]) => k === root || k.startsWith(root + ">")))
    const el = e.currentTarget
    let moved = false
    let showed = false
    const n = nodes.find((m) => m.id === id)
    clearTimeout(peekTimer.current)
    setPeeked(null)
    const quick = e.shiftKey || e.altKey
    if (n)
      peekTimer.current = setTimeout(() => {
        const area = box.current!.getBoundingClientRect()
        const chip = el.getBoundingClientRect()
        const roomW = Math.min(area.width - 24, Math.max(240, area.right - chip.right - 24, chip.left - area.left - 24))
        const roomH = Math.max(200, area.height - 24)
        // A copy the page shows: the first one of its mark may be hidden (a menu closed, the other layout's).
        const nowDoc = n.el.isConnected ? n.el.ownerDocument : (live()?.iframe.contentDocument ?? n.el.ownerDocument)
        const copies = [...nowDoc.querySelectorAll<HTMLElement>(`[data-src="${CSS.escape(key(n.part))}"]`)]
        const visible = (c: HTMLElement) => { const b = c.getBoundingClientRect(); return b.width > 0 && b.height > 0 }
        const seen = n.el.isConnected && visible(n.el) ? n.el : (copies.find(visible) ?? n.el)
        const shot = previewOf(seen, roomW, roomH)
        if (!shot) return
        box.current!.append(shot)
        const w = shot.offsetWidth
        const h = shot.offsetHeight
        shot.remove()
        const px = sx - area.left
        const py = sy - area.top
        const gap = 16
        const x0 = Math.max(12, px + gap + w <= area.width - 12 ? px + gap : px - gap - w)
        const y0 = Math.max(36, Math.min(area.height - h - 12, py + gap + h <= area.height - 12 ? py + gap : py - gap - h))
        showed = true
        const peek = { el: shot, left: x0, top: y0, id, name: n.part.id ? `${n.label} (${n.part.id})` : n.label }
        setPeeked(peek)
        clearTimeout(pinTimer.current)
        pinTimer.current = setTimeout(() => {
          // Another copy of one pinned already: kept too (to try it at other sizes).
          const copies = pinsRef.current.filter((q) => q.id === id || q.id.startsWith(`${id}#`)).length
          const where: Pin["where"] = boardOpen.peek() && board.pane.current?.clientWidth ? "board" : undefined
          const spot = spotFor(where, shot.getBoundingClientRect().width || 320)
          setPins((all) => [...all, { id: copies ? `${id}#${Date.now()}` : id, name: peek.name, el: shot, where, from: where ? addressNow() : undefined, ...spot }])
          setPeeked(null)
        }, quick ? 0 : PIN_AFTER)
      }, quick ? 0 : 280)
    const move = (m: PointerEvent) => {
      const k = graph.view.current.zoom
      let dx = (m.clientX - sx) / k
      let dy = (m.clientY - sy) / k
      const r0 = p0.get(root)
      if (r0 && !m.altKey) (dx = Math.round((r0.x + dx) / 16) * 16 - r0.x), (dy = Math.round((r0.y - 14 + dy) / 16) * 16 - (r0.y - 14))
      if (!moved && Math.hypot(dx, dy) * k < 4) return
      if (!moved) (moved = true), el.setPointerCapture(e.pointerId), clearTimeout(peekTimer.current), clearTimeout(pinTimer.current), setPeeked(null)
      const next = new Map(posRef.current)
      for (const [kk, p] of p0) next.set(kk, { ...p, x: p.x + dx, y: p.y + dy })
      setPos(next)
    }
    const up = () => {
      removeEventListener("pointermove", move)
      removeEventListener("pointerup", up)
      clearTimeout(peekTimer.current)
      clearTimeout(pinTimer.current)
      setPeeked(null)
      if (moved) {
        const now = posRef.current.get(root)!
        const was = p0.get(root)!
        const d = nudged.current.get(root) ?? { dx: 0, dy: 0 }
        nudged.current.set(root, { dx: d.dx + now.x - was.x, dy: d.dy + now.y - was.y })
        saveLayout()
      }
      if (moved || showed) el.addEventListener("click", (c) => c.stopImmediatePropagation(), { capture: true, once: true })
    }
    addEventListener("pointermove", move)
    addEventListener("pointerup", up)
  }
  const Chip = ({ id, children, className, onClick }: { id: string; children: React.ReactNode; className: string; onClick?: () => void }) => {
    const p = pos.get(id)
    if (!p) return null
    const faded = !locked && hot && hot !== id && !near.get(hot)?.has(id)
    return (
      <button
        type="button"
        data-node=""
        className={cn("absolute flex h-7 -translate-y-1/2 items-center gap-2 truncate rounded-md border px-[5px] text-left text-xs [&_svg]:size-3.5 [&_svg]:shrink-0", className, faded && "text-muted-foreground [&>*]:opacity-40", locked === id && "ring-2 ring-[#0d99ff]")}
        style={{ left: p.x, top: p.y, width: p.w, ...(p.o < 1 ? { opacity: p.o } : {}), ...(p.o < 0.5 ? { pointerEvents: "none" } : {}), ...(p.o === 0 ? { visibility: "hidden" } : {}) }}
        onPointerDown={(e) => press(id, e)}
        onPointerEnter={() => setHot(id)}
        onPointerLeave={() => (clearTimeout(peekTimer.current), clearTimeout(pinTimer.current), setPeeked(null))}
        onClick={(e) => !(e.target as Element).closest?.("[data-fold]") && onClick?.()}
        onDoubleClick={(e) => {
          if ((e.target as Element).closest?.("[data-fold]")) return
          // Into a node by a double click: the same again goes back to the flow before; another, its flow.
          if (flowLocked.peek()?.id === id) return flowBack()
          flowTrail.set([...flowTrail.peek(), flowLocked.peek()])
          flowLocked.set({ id, part: onClick ? (picked.peek() ?? undefined) : undefined })
        }}
      >
        {children}
      </button>
    )
  }
  const toggleFold = (id: string) => {
    const next = new Set(graphOpen.peek())
    if (!next.delete(id)) next.add(id)
    graphOpen.set(next)
    saveLayout()
  }
  const paneFull = (which: "graph" | "board") => (
    <Tip label={solo === which ? tr("Leave full screen (Esc)") : tr("Full screen")}>
      <Toggle size="sm" className="size-8 px-0" aria-label={tr("Full screen")} pressed={solo === which} onPressedChange={(on) => (setSolo(on ? which : null), fullScreen.set(on))}>
        {solo === which ? <Minimize2Icon /> : <Maximize2Icon />}
      </Toggle>
    </Tip>
  )
  const [gView, setGView] = React.useState<CanvasView>(graph.view.current)
  const [bView, setBView] = React.useState<CanvasView>(board.view.current)

  return (
    <div ref={box} className="absolute inset-0 z-10 flex overflow-hidden bg-background">
      <style>{"@keyframes be-flow{to{stroke-dashoffset:-28}}@keyframes be-pin{from{transform:scaleX(0)}to{transform:scaleX(1)}}[data-pin-body]{display:flex;flex:none}[data-pin-body]>*{flex:1;border-top-left-radius:0!important;border-top-right-radius:0!important}"}</style>
      <div ref={graph.pane} className="relative min-w-0 flex-1 overflow-hidden rounded-lg" style={solo === "board" ? { display: "none" } : undefined}>
        <InfiniteCanvas
          handleRef={graph.hands}
          className="absolute inset-0"
          onViewChange={(v) => ((graph.view.current = v), setGView(v))}
          onWheelCapture={() => setFitting(false)}
          onPointerUp={saveLayout}
          tools={
            <>
              <Tip label={tr("Fit all in view, and keep them so")}>
                <Toggle size="sm" className="size-8 px-0" aria-label={tr("Fit all in view")} pressed={fitting} onPressedChange={(on) => (setFitting(on), on && fit())}><ScanIcon /></Toggle>
              </Tip>
              <Tip label={tr("Lay out again, as the page is now")}>
                <Button size="icon-sm" variant="ghost" aria-label={tr("Lay out again")} onClick={() => (nudged.current.clear(), setAgain((n) => n + 1), setFitting(true), requestAnimationFrame(fit), saveLayout())}><LayoutGridIcon /></Button>
              </Tip>
              {paneFull("graph")}
            </>
          }
        >
          {nodes.length > 0 && (
            <div className="relative select-none" style={{ height: room.h, minWidth: room.w }} onPointerLeave={() => setHot(null)}>
              <svg className="pointer-events-none absolute inset-0 overflow-visible" width="100%" height="100%" aria-hidden="true">
                {edges.map((e, i) => {
                  const a = at(e.from)
                  const b = at(e.to)
                  if (!a || !b) return null
                  const colour = e.kind === "server" ? "#0d99ff" : "oklch(0.72 0.16 65)"
                  const shown = (full: number, faint: number) => Math.min(a.o, b.o) * (touches(e) ? full : locked ? 0 : faint)
                  return (
                    <React.Fragment key={i}>
                      <path d={curve(a, b, e.both && moving(e) ? -2 : 0)} fill="none" stroke={hot && !touches(e) ? "var(--border)" : colour} strokeWidth={1.5} style={moving(e) ? FLOW : undefined} opacity={shown(1, 0.5)} />
                      {e.both && moving(e) && <path d={curve(a, b, 2)} fill="none" stroke={colour} strokeWidth={1.5} style={{ ...FLOW, animationDirection: "reverse" }} opacity={shown(0.55, 0.08)} />}
                    </React.Fragment>
                  )
                })}
                {links.map(([a, b]) => {
                  const pa = at(a)
                  const pb = at(b)
                  if (!pa || !pb) return null
                  return <path key={`${a}|${b}`} d={`M${pa.x + 14} ${pa.y + 14} V${pb.y} H${pb.x}`} fill="none" stroke="oklch(0.72 0.16 65)" strokeWidth={1} opacity={shownAs.has(a) || shownAs.has(b) ? 0 : Math.min(pa.o, pb.o)} />
                })}
              </svg>
              {sources.map((x) => (
                <Chip key={x.id} id={x.id} className="bg-card">
                  <span className="h-[18px] shrink-0 rounded-sm bg-muted px-1.5 text-[9px] leading-[18px] text-muted-foreground uppercase">{x.kind}</span>
                  <span className="truncate">{x.label}</span>
                </Chip>
              ))}
              {nodes.map((n) => (
                <Chip
                  key={n.id}
                  id={n.id}
                  className={cn("bg-card font-medium hover:border-foreground/40", pk && key(pk) === key(n.part) && "border-primary ring-1 ring-primary")}
                  onClick={() => (targeting.set(true), picked.set({ ...n.part, text: said(n.el) }))}
                >
                  {hasKids.has(n.id) && (
                    <span role="button" data-fold="" aria-label={open.has(n.id) ? tr("Fold") : tr("Unfold")} className="grid size-[18px] shrink-0 place-items-center rounded-sm text-[11px] leading-none text-muted-foreground hover:bg-accent hover:text-foreground" onClick={(e) => (e.stopPropagation(), toggleFold(n.id))}>
                      {open.has(n.id) ? "−" : "+"}
                    </span>
                  )}
                  <span className="truncate">
                    {n.label}
                    {n.part.id && <span className="font-normal text-muted-foreground">{` (${n.part.id})`}</span>}
                  </span>
                  {n.count > 1 && <span className="ml-auto shrink-0 text-muted-foreground">{`×${n.count}`}</span>}
                </Chip>
              ))}
              <Chip id="user" className="justify-center bg-card font-medium"><UserIcon />{tr("User")}</Chip>
            </div>
          )}
        </InfiniteCanvas>
        <div className="pointer-events-none absolute inset-0 z-30 origin-top-left [&>[data-pin]]:pointer-events-auto" style={{ transform: `translate(${gView.x}px,${gView.y}px) scale(${gView.zoom})` }}>
          {pins.filter((q) => q.where !== "board").map((q) => (
            <PinView key={q.id} q={q} cam={camOf(q)} other={camOf({ where: "board" })} zoomOf={zoomOf} pinSize={pinSize} devices={DEVICES} onClose={() => unpin(q)} onPress={pressIn} swapIn={swapIn}
              onMoved={(to) => (to ? Object.assign(q, to) : null, setPins((all) => [...all]), saveLayout())} addressNow={addressNow} overlays={overlays} onGone={() => setPins((all) => all.filter((x) => x !== q))} />
          ))}
        </div>
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Resize the board")}
        className="w-2 shrink-0 cursor-col-resize"
        style={solo ? { display: "none" } : undefined}
        onDoubleClick={() => boardOpen.change(!boardOpen.peek())}
        onPointerDown={(e) => {
          const x0 = e.clientX
          const w0 = boardOpen.peek() ? boardWidth.peek() : 0
          e.currentTarget.setPointerCapture(e.pointerId)
          const move = (m: PointerEvent) => {
            const w = w0 - (m.clientX - x0)
            if (w < 120) return boardOpen.change(false)
            boardOpen.change(true)
            boardWidth.change(Math.max(240, Math.min((box.current?.clientWidth ?? 800) - 252, w)))
          }
          const up = () => (removeEventListener("pointermove", move), removeEventListener("pointerup", up))
          addEventListener("pointermove", move)
          addEventListener("pointerup", up)
        }}
      />
      <div ref={board.pane} className="relative shrink-0 overflow-hidden rounded-lg" style={solo === "board" ? { flex: 1 } : solo === "graph" ? { display: "none" } : { width: bOpen ? bWidth : 0, maxWidth: "calc(100% - 252px)" }}>
        <InfiniteCanvas
          handleRef={board.hands}
          className="absolute inset-0"
          defaultView={board.view.current}
          onViewChange={(v) => ((board.view.current = v), setBView(v))}
          onWheelCapture={() => setBoardFitting(false)}
          onPointerUp={saveBoard}
          tools={
            <>
              <Tip label={tr("Fit all in view, and keep them so")}>
                <Toggle size="sm" className="size-8 px-0" aria-label={tr("Fit all in view")} pressed={boardFitting} onPressedChange={(on) => (setBoardFitting(on), on && fitBoard())}><ScanIcon /></Toggle>
              </Tip>
              <Tip label={tr("Arrange the pins")}>
                <Button size="icon-sm" variant="ghost" aria-label={tr("Arrange")} onClick={arrangeBoard}><LayoutGridIcon /></Button>
              </Tip>
              {paneFull("board")}
            </>
          }
        />
        <div className="pointer-events-none absolute inset-0 z-30 origin-top-left [&>[data-pin]]:pointer-events-auto" style={{ transform: `translate(${bView.x}px,${bView.y}px) scale(${bView.zoom})` }}>
          {pins.filter((q) => q.where === "board").map((q) => (
            <PinView key={q.id} q={q} cam={camOf(q)} other={camOf({})} zoomOf={zoomOf} pinSize={pinSize} devices={DEVICES} onClose={() => unpin(q)} onPress={pressIn} swapIn={swapIn}
              onMoved={(to) => (to ? Object.assign(q, to) : null, setPins((all) => [...all]), saveLayout())} addressNow={addressNow} overlays={overlays} onGone={() => setPins((all) => all.filter((x) => x !== q))} />
          ))}
        </div>
      </div>
      {peeked && (
        <div className="pointer-events-none absolute z-50 overflow-hidden rounded-md border bg-popover animate-in fade-in-0" style={{ left: peeked.left, top: peeked.top }}>
          <Mount el={peeked.el} />
          <div className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-[#0d99ff]" style={{ animation: `be-pin ${PIN_AFTER - 280}ms linear forwards` }} />
        </div>
      )}
    </div>
  )
}

/** A DOM element made outside React, put in place. */
function Mount({ el }: { el: HTMLElement }) {
  const at = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    at.current?.replaceChildren(el)
  }, [el])
  return <div ref={at} className="contents" />
}

/**
 * A pinned preview: a window onto the page, with a header it is dragged by (onto the other canvas too, or copied
 * with Alt), its scale, its size by any edge (snapping to a device), and what is pressed, typed or hovered in it
 * done on the page, which it then shows again.
 */
function PinView({ q, cam, other, zoomOf, pinSize, devices, onClose, onPress, swapIn, onMoved, addressNow, overlays, onGone }: {
  q: Pin; cam: Cam; other: Cam; zoomOf: WeakMap<object, number>; pinSize: WeakMap<object, { w: string; h: string }>
  devices: { name: string; w: number; h: number }[]; onClose: () => void; onPress: (q: Pin, e: MouseEvent) => void
  swapIn: (q: Pin, fresh: HTMLElement) => void; onMoved: (to?: Partial<Pin>) => void; addressNow: () => string
  overlays: WeakMap<object, () => void>; onGone: () => void
}) {
  const port = React.useRef<HTMLDivElement>(null)
  const head = React.useRef<HTMLDivElement>(null)
  const scroller = React.useRef<HTMLDivElement>(null)
  const body = React.useRef<HTMLDivElement>(null)
  const [sized, setSized] = React.useState("")
  const z = () => zoomOf.get(q) ?? 1
  /** What it shows filling the window, zoomed with it. */
  const refit = () => {
    const p = port.current
    const s = scroller.current
    const b = body.current
    if (!p || !s || !b) return
    const k = z()
    if (head.current) head.current.style.zoom = String(k)
    p.style.borderRadius = `${6 * k}px`
    b.style.zoom = String(k)
    b.style.minWidth = `${s.clientWidth / k}px`
    b.style.minHeight = `${s.clientHeight / k}px`
    s.style.background = q.el.style.background
  }
  React.useLayoutEffect(() => {
    const p = port.current!
    ;(p as HTMLElement & { __q?: object }).__q = q
    const kept = pinSize.get(q)
    if (kept) Object.assign(p.style, { width: kept.w, height: kept.h, maxWidth: "none", maxHeight: "none" })
    refit()
    const watch = new ResizeObserver(refit)
    if (scroller.current) watch.observe(scroller.current)
    return () => watch.disconnect()
  }, [])
  // What it shows: re-rendered as the page changes there (not for Hawkeye's own marks), a moment after the last change.
  React.useEffect(() => {
    const b = body.current!
    b.replaceChildren(q.el)
    const realOf = (e: Event) => {
      const be = (q.el as PreviewFrame).__be
      const t = e.composedPath().find((x) => (x as Node).nodeType === 1 && !!be?.origin.has(x as Element)) as Element | undefined
      return t && { copy: t as HTMLInputElement, real: be!.origin.get(t) as HTMLInputElement }
    }
    const click = (e: MouseEvent) => onPress(q, e)
    // A window onto the page, as a portal is: typed here, typed there; changed there, drawn again here.
    const input = (e: Event) => {
      const got = realOf(e)
      if (!got || !("value" in got.real)) return
      if (got.copy.type === "checkbox" || got.copy.type === "radio") got.real.checked = got.copy.checked
      else got.real.value = got.copy.value
      got.real.dispatchEvent(new Event("input", { bubbles: true }))
      got.real.dispatchEvent(new Event("change", { bubbles: true }))
    }
    const keydown = (e: KeyboardEvent) => {
      const got = realOf(e)
      if (!got || !/^(Arrow\w+|Enter|Escape|Tab|Home|End|PageUp|PageDown)$/.test(e.key)) return
      const w = got.real.ownerDocument.defaultView as (Window & typeof globalThis) | null
      if (!w) return
      const passed = got.real.dispatchEvent(new w.KeyboardEvent("keydown", { key: e.key, code: e.code, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, bubbles: true, cancelable: true }))
      if (!passed || e.key === "Tab") e.preventDefault()
    }
    b.addEventListener("click", click)
    b.addEventListener("input", input)
    b.addEventListener("keydown", keydown)
    let later: ReturnType<typeof setTimeout> | undefined
    const again = () => {
      clearTimeout(later)
      later = setTimeout(() => {
        const be = (q.el as PreviewFrame).__be
        if (!be) return
        let from = be.from
        if (!from.isConnected && overlays.has(q)) return (overlays.delete(q), onGone())
        if (!from.isConnected) {
          const mark = from.getAttribute("data-src")
          const now = mark ? [...be.from.ownerDocument.querySelectorAll<HTMLElement>(`[data-src="${CSS.escape(mark)}"]`)].find((c) => c.getBoundingClientRect().width > 0) : undefined
          if (!now) return
          from = now
        }
        const fresh = previewOf(from, be.roomW, be.roomH, be.overlay, be.width, be.height)
        if (fresh && q.el.isConnected) swapIn(q, fresh)
      }, 120)
    }
    const ours = (n: unknown) => !!(n as { hasAttribute?: (a: string) => boolean }).hasAttribute?.("data-be-probe")
    const watch = new MutationObserver((records) => {
      const real = records.some((r) =>
        r.type === "attributes"
          ? !r.attributeName?.startsWith("data-be") && !(r.target as Element).closest?.("[data-be-probe]")
          : r.type === "childList"
            ? ![...r.addedNodes, ...r.removedNodes].every(ours) && !(r.target as Element).closest?.("[data-be-probe]")
            : !r.target.parentElement?.closest("[data-be-probe]"),
      )
      if (real) again()
    })
    const doc = (q.el as PreviewFrame).__be?.from.ownerDocument
    if (doc?.body) watch.observe(doc.body, { subtree: true, childList: true, attributes: true, characterData: true })
    return () => {
      watch.disconnect()
      clearTimeout(later)
      b.removeEventListener("click", click)
      b.removeEventListener("input", input)
      b.removeEventListener("keydown", keydown)
    }
  }, [q])

  /** Dragged by its header: on the canvas's 16 px grid (Alt: free), or with Alt pressed at the start, a copy. Let go over the other canvas, it is that one's. */
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest("button")) return
    const h = e.currentTarget
    const panel = port.current!
    h.setPointerCapture(e.pointerId)
    const sx = e.clientX
    const sy = e.clientY
    const l0 = q.left
    const t0 = q.top
    let lastX = sx
    let lastY = sy
    const pane = cam.pane.current!
    pane.style.overflow = "visible"
    pane.style.zIndex = "30"
    const move = (m: PointerEvent) => {
      const k = cam.view.current.zoom
      lastX = m.clientX
      lastY = m.clientY
      let l = l0 + (m.clientX - sx) / k
      let t = t0 + (m.clientY - sy) / k
      if (!m.altKey) (l = Math.round(l / 16) * 16), (t = Math.round(t / 16) * 16)
      q.left = l
      q.top = t
      Object.assign(panel.style, { left: `${l}px`, top: `${t}px` })
    }
    const up = () => {
      h.removeEventListener("pointermove", move)
      h.removeEventListener("pointerup", up)
      pane.style.overflow = ""
      pane.style.zIndex = ""
      const r = other.pane.current?.getBoundingClientRect()
      if (r && r.width > 40 && lastX >= r.left && lastX <= r.right && lastY >= r.top && lastY <= r.bottom) {
        const b = panel.getBoundingClientRect()
        const v = other.view.current
        const to: Pin["where"] = q.where === "board" ? undefined : "board"
        return onMoved({ left: onGrid((b.left - r.left - v.x) / v.zoom), top: onGrid((b.top - r.top - v.y) / v.zoom), where: to, from: to === "board" ? (q.from ?? addressNow()) : q.from })
      }
      onMoved()
    }
    h.addEventListener("pointermove", move)
    h.addEventListener("pointerup", up)
  }
  /** Its scale: dragged right, larger; left, smaller, the window and all it shows in proportion. */
  const scale = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const b = e.currentTarget
    const sx = e.clientX
    const z0 = z()
    const p = port.current!
    const w0 = p.offsetWidth
    const h0 = p.offsetHeight
    Object.assign(p.style, { width: `${w0}px`, height: `${h0}px`, maxWidth: "none", maxHeight: "none" })
    b.setPointerCapture(e.pointerId)
    const move = (m: PointerEvent) => {
      const k = Math.min(4, Math.max(0.3, z0 * Math.exp((m.clientX - sx) * 0.006)))
      zoomOf.set(q, k)
      Object.assign(p.style, { width: `${((w0 - 2) * k) / z0 + 2}px`, height: `${((h0 - 2) * k) / z0 + 2}px` })
      refit()
    }
    const up = () => (b.removeEventListener("pointermove", move), b.removeEventListener("pointerup", up), pinSize.set(q, { w: p.style.width, h: p.style.height }), onMoved())
    b.addEventListener("pointermove", move)
    b.addEventListener("pointerup", up)
  }
  /** Resized by any edge or corner, near a device's size snapping to it; what it shows laid out again at the width it has. */
  const resize = (dx: number, dy: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const grip = e.currentTarget
    const p = port.current!
    grip.setPointerCapture(e.pointerId)
    const k = cam.view.current.zoom
    const r0 = { width: p.offsetWidth, height: p.offsetHeight }
    const [x0, y0, left0, top0] = [e.clientX, e.clientY, q.left, q.top]
    const zz = z()
    const headH = 28 * zz
    const pad = (q.el as PreviewFrame).__be?.overlay ? 48 : 24
    let queued = 0
    let laid = ""
    const relayout = () => {
      const be = (q.el as PreviewFrame).__be
      const inner = p.clientWidth / zz - pad
      const tall = (scroller.current?.clientHeight ?? p.clientHeight - headH) / zz - pad
      const at = `${Math.round(inner)}x${Math.round(tall)}`
      if (!be || at === laid) return
      laid = at
      const fresh = previewOf(be.from, be.roomW, be.roomH, be.overlay, inner, tall)
      if (fresh) swapIn(q, fresh)
    }
    const move = (m: PointerEvent) => {
      let w = dx ? Math.max(160, r0.width + (dx * (m.clientX - x0)) / k) : r0.width
      let h = dy ? Math.max(80, r0.height + (dy * (m.clientY - y0)) / k) : r0.height
      let cw = (w - 2) / zz - pad
      let ch = (h - 2 - headH) / zz - pad
      const d = devices.filter((d) => Math.abs(d.w - cw) * zz * k < 14 && Math.abs(d.h - ch) * zz * k < 14).sort((a, b) => Math.hypot(a.w - cw, a.h - ch) - Math.hypot(b.w - cw, b.h - ch))[0]
      if (d) ([cw, ch] = [d.w, d.h]), (w = (cw + pad) * zz + 2), (h = (ch + pad) * zz + headH + 2)
      else (cw = Math.round(cw)), (ch = Math.round(ch))
      Object.assign(p.style, { width: `${w}px`, height: `${h}px`, maxWidth: "none", maxHeight: "none" })
      if (dx < 0) (q.left = left0 + (r0.width - w)), (p.style.left = `${q.left}px`)
      if (dy < 0) (q.top = top0 + (r0.height - h)), (p.style.top = `${q.top}px`)
      setSized(`${d ? d.name : tr("Custom")} ${cw}×${ch}`)
      queued ||= requestAnimationFrame(() => ((queued = 0), relayout()))
    }
    const up = () => {
      grip.removeEventListener("pointermove", move)
      grip.removeEventListener("pointerup", up)
      cancelAnimationFrame(queued)
      relayout()
      pinSize.set(q, { w: p.style.width, h: p.style.height })
      onMoved()
    }
    grip.addEventListener("pointermove", move)
    grip.addEventListener("pointerup", up)
  }
  const drawn = (q.el as PreviewFrame).__be?.drawn
  const sizeSaid = sized || (drawn ? `${Math.round(drawn[0])}×${Math.round(drawn[1])}` : "")
  return (
    <div
      ref={port}
      data-pin=""
      className={cn("group/pin absolute flex w-max flex-col", q.bare ? "z-40 overflow-visible" : "z-30 overflow-hidden rounded-md border border-foreground/25 bg-popover shadow-lg")}
      style={{ left: q.left, top: q.top }}
      onPointerDown={(e) => (e.currentTarget.style.zIndex = String(Date.now() % 100000))}
    >
      <div ref={head} className={cn("flex h-7 shrink-0 cursor-grab items-center gap-2 border-b px-[5px] text-xs font-medium select-none active:cursor-grabbing", q.bare && "hidden")} onPointerDown={drag}>
        <span className="min-w-0 flex-1 truncate">{sizeSaid ? `${q.name} (${sizeSaid})` : q.name}</span>
        {q.where === "board" && q.from && (
          <Tip label={q.from === "signed-out" ? tr("From the site signed out") : tr("From {0}; click to open it", q.from)}>
            <button type="button" aria-label={tr("Where it is from")} className="grid size-[18px] shrink-0 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-3"
              onClick={() => {
                const w = live()?.iframe.contentWindow
                if (!w || !q.from || q.from === "signed-out") return
                const u = new URL(q.from, w.location.href)
                if (u.pathname === w.location.pathname) w.location.hash = u.hash
                else w.location.href = u.href
              }}>
              <InfoIcon />
            </button>
          </Tip>
        )}
        <Tip label={tr("Drag to scale this window; double-click for 100%")}>
          <button type="button" aria-label={tr("Scale")} className="grid size-[18px] shrink-0 cursor-ew-resize touch-none place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-3"
            onDoubleClick={() => {
              const p = port.current!
              const z0 = z()
              if (p.style.width) Object.assign(p.style, { width: `${(p.offsetWidth - 2) / z0 + 2}px`, height: `${(p.offsetHeight - 2) / z0 + 2}px` })
              zoomOf.set(q, 1)
              refit()
            }}
            onPointerDown={scale}>
            <ScalingIcon />
          </button>
        </Tip>
        <Button size="icon" variant="ghost" className="size-[18px] rounded-sm [&_svg]:size-3" aria-label={tr("Close")} onClick={onClose}><XIcon /></Button>
      </div>
      <div ref={scroller} className={cn("flex min-h-0 flex-1", q.bare ? "overflow-visible" : "overflow-x-hidden overflow-y-auto")}>
        <div ref={body} data-pin-body="" />
      </div>
      {!q.bare && RESIZE_GRIPS.map(([dx, dy, cls]) => <div key={`${dx}${dy}`} className={`absolute z-10 touch-none ${cls}`} aria-hidden="true" onPointerDown={resize(dx, dy)} />)}
    </div>
  )
}
