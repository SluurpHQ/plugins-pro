/**
 * Frames: device frames on a board without edges, as the Storyboard's Playground and Hawkeye show them. Each frame
 * is moved by its caption and resized by its corner (snapping to a device's size), has its own colour scheme,
 * motion, network and debug tools, and is added from the board's menu. They are kept on the account, shared.
 */
import * as React from "react"
import { effect, signal } from "@sluurp/twist/signals"
import { useSignal } from "@sluurp/react"
import { ChevronDownIcon, EllipsisIcon, LayoutGridIcon, Maximize2Icon, Minimize2Icon, ScanIcon } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuGroup, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuShortcut, ContextMenuTrigger } from "@/components/ui/context-menu"
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Toggle } from "@/components/ui/toggle"
import { InfiniteCanvas, type CanvasHandle } from "@/components/sluurp/infinite-canvas"
import { Tip } from "@/components/sluurp/tip"
import { pref } from "@/prefs"
import { tr } from "@/i18n"
import { DEFAULT_DEVICES, devices, listOf, type Device } from "./devices"

/* ------------------------------------------------------------ light and dark */

/** The frames' look: "page" follows the admin's, "light" or "dark" the other one; a frame's own setting wins. */
export const theme = signal<string | null>("page")
const readDark = () => {
  const set = document.documentElement.dataset.theme
  return set ? set === "dark" : document.documentElement.classList.contains("dark") || matchMedia("(prefers-color-scheme: dark)").matches
}
export const pageDark = signal(readDark())
new MutationObserver(() => pageDark.set(readDark())).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] })
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => pageDark.set(readDark()))
/** Whether a frame is drawn dark: its own setting, else the board's. */
export const frameDark = (own: "light" | "dark" | undefined, board: string | null, page: boolean) => (own ? own === "dark" : board === "dark" || (board === "page" && page))
/** A page light or dark, as a frame renders it: its class and its theme. */
export const lookOf = (doc: Document | null | undefined, on: boolean) => {
  const root = doc?.documentElement
  if (!root) return
  root.classList.toggle("dark", on)
  root.dataset.theme = on ? "dark" : "light"
}

/* ------------------------------------------------------------ a frame */

/** What a frame emulates of its own, as Polypane's panes do: a colour scheme, less motion, a slower network, debug tools. */
export type Emulated = { theme?: "light" | "dark"; still?: boolean; debug?: string[]; touch?: boolean; network?: "fast3g" | "slow3g" }
/** A frame on the board: the device it stands for, where it stands, and the viewport it draws at. */
export type Placed = { id: number; name: string; x: number; y: number; w: number; h: number } & Emulated

/** A frame's debug tools, as Polypane's: how the page is built, and how others see it. */
export const DEBUG_TOOLS: { id: string; label: string; group: "Debug tools" | "Simulators" }[] = [
  { id: "outlines", label: "Layout outlines", group: "Debug tools" },
  { id: "nocss", label: "Disable CSS", group: "Debug tools" },
  { id: "targets", label: "Small tap targets", group: "Debug tools" },
  { id: "noalt", label: "Images without alt", group: "Debug tools" },
  { id: "protanopia", label: "Red-blind (protanopia)", group: "Simulators" },
  { id: "deuteranopia", label: "Green-blind (deuteranopia)", group: "Simulators" },
  { id: "tritanopia", label: "Blue-blind (tritanopia)", group: "Simulators" },
  { id: "achromatopsia", label: "No colour (achromatopsia)", group: "Simulators" },
  { id: "blur", label: "Blurred vision", group: "Simulators" },
  { id: "sun", label: "Bright sunlight", group: "Simulators" },
]

const GAP = 48
let frameIds = 0
/** A number for a new frame, after every frame there is. */
export const nextFrameId = () => ++frameIds
/** A phone, a tablet and a laptop, side by side, to start with. */
const firstFrames = (): Placed[] => {
  let at = 0
  return ["iPhone 16", "iPad mini", "Laptop"].map((name) => {
    const d = DEFAULT_DEVICES.find((x) => x.name === name)!
    const f = { id: ++frameIds, name, x: at, y: 0, w: d.w, h: d.h }
    at += d.w + GAP
    return f
  })
}
/** The board's frames (which, where, how big, their settings), kept on the account under the first admin's key. */
export const savedFrames = pref<Placed[]>("kit.frames", firstFrames())
// Frames read back: new ones numbered after them.
effect(() => {
  const all = savedFrames()
  if (all.length) frameIds = Math.max(frameIds, ...all.map((f) => f.id))
})
/** The frames picked on the board (their ids). */
export const boardSelected = signal<Set<number>>(new Set())
/** The board over the whole window; Escape or its button again leaves. */
export const fullScreen = signal(false)
addEventListener("keydown", (e: KeyboardEvent) => e.key === "Escape" && fullScreen.peek() && !document.querySelector("[role=dialog]") && fullScreen.set(false))

export function FullScreen() {
  const [on] = useSignal(fullScreen)
  return (
    <Tip label={on ? tr("Leave full screen (Esc)") : tr("Full screen")}>
      <Toggle size="sm" className="size-8 px-0" aria-label={tr("Full screen")} pressed={on} onPressedChange={() => fullScreen.set(!on)}>
        {on ? <Minimize2Icon /> : <Maximize2Icon />}
      </Toggle>
    </Tip>
  )
}

/* ------------------------------------------------------------ the board's hands, for what a frame's page says */

let board: CanvasHandle | null = null
/** A point of a frame's page (its clientX, clientY) where it is on this page: its corner, and its pixels at the zoom drawn. */
export function onPage(frame: HTMLIFrameElement, [x, y]: number[]): [number, number] {
  const r = frame.getBoundingClientRect()
  const k = r.width / (frame.contentWindow?.innerWidth || frame.clientWidth || r.width || 1)
  return [r.left + x! * k, r.top + y! * k]
}
/** A middle-button drag begun in a frame: followed on the screen once pressed, since the frame moves with the board. */
let screenFrom: { at: [number, number]; s: [number, number] } | null = null
export const boardHands = {
  press: (frame: HTMLIFrameElement, [x, y, sx, sy]: number[]) => {
    const at = onPage(frame, [x!, y!])
    screenFrom = sx === undefined ? null : { at, s: [sx, sy!] }
    board?.grab(...at)
  },
  drag: (frame: HTMLIFrameElement, [x, y, sx, sy]: number[]) => {
    const f = screenFrom
    if (f && sx !== undefined) board?.move(f.at[0] + (sx - f.s[0]), f.at[1] + (sy! - f.s[1]))
    else board?.move(...onPage(frame, [x!, y!]))
  },
  up: () => ((screenFrom = null), board?.release()),
  wheel: (frame: HTMLIFrameElement, at: number[], dy: number) => {
    const [px, py] = onPage(frame, at)
    const r = board?.el.getBoundingClientRect()
    if (r) board?.zoomBy(dy < 0 ? 1.1 : 1 / 1.1, px - r.left, py - r.top)
  },
  reset: (sx: number, sy: number) => {
    const r = board?.el.getBoundingClientRect()
    if (r) board?.zoomBy(1 / board.view().zoom, sx - r.left, sy - r.top)
  },
}
// What a page in one of the board's frames says of the middle button and the wheel (Sluurp's dev script says it).
addEventListener("message", (e) => {
  const said = e.data
  if (!said || typeof said !== "object") return
  if (!("sluurpMiddle" in said || "sluurpMiddleMove" in said || "sluurpMiddleUp" in said || "sluurpWheel" in said || "sluurpReset" in said)) return
  const frame = [...document.querySelectorAll<HTMLIFrameElement>("[data-board] iframe")].find((f) => f.contentWindow === e.source)
  if (!frame || frame.dataset.ownHands !== undefined) return
  if (said.sluurpMiddle) boardHands.press(frame, said.sluurpMiddle)
  if (said.sluurpMiddleMove) boardHands.drag(frame, said.sluurpMiddleMove)
  if (said.sluurpMiddleUp) boardHands.up()
  if (said.sluurpWheel) boardHands.wheel(frame, said.sluurpWheel.at, said.sluurpWheel.dy)
  if (said.sluurpReset) boardHands.reset(...onPage(frame, said.sluurpReset))
})

/* ------------------------------------------------------------ the board */

/** How a frame's page is to be rendered: its own settings. */
export type Look = { theme?: Placed["theme"]; still?: boolean; network?: Placed["network"]; debug?: string[]; touch: boolean }

/** The dots' spacing on the board: frames dragged land on them. */
const DOT = 16
const snap = (v: number) => Math.round(v / DOT) * DOT

/**
 * The Playground's and Hawkeye's board of device frames: dragged, zoomed, frames moved and resized, picked by a
 * marquee or their name, added from its menu where it was right-clicked, taken away with Delete (Ctrl Z brings them
 * back). `frameOf` draws what is in each frame.
 */
export function Frames({ frameOf }: { frameOf: (frame: Placed, look: Look) => React.ReactNode }) {
  const [placed] = useSignal(savedFrames)
  const [selected] = useSignal(boardSelected)
  const [kept] = useSignal(devices)
  const DEVICES = listOf(kept)
  const canvas = React.useRef<CanvasHandle>(null)
  const [zoom, setZoom] = React.useState(1)
  const [fitting, setFitting] = React.useState(true)
  const [marquee, setMarquee] = React.useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [hovered, setHovered] = React.useState<number | null>(null)
  const clicked = React.useRef<[number, number] | null>(null)
  const undone = React.useRef<Placed[][]>([])
  const set = (all: Placed[]) => savedFrames.change(all)
  const change = (id: number, to: Partial<Placed>) => set(savedFrames.peek().map((f) => (f.id === id ? { ...f, ...to } : f)))
  const remove = (ids: Set<number>) => {
    undone.current.push(savedFrames.peek())
    set(savedFrames.peek().filter((f) => !ids.has(f.id)))
    boardSelected.set(new Set())
  }

  /** Every frame in view: down to 10% at most, centred both ways, the top row's captions counted in. */
  const fit = React.useCallback(() => {
    const c = canvas.current
    const all = savedFrames.peek()
    if (!c || !all.length) return
    const pad = 32
    const [x0, y0] = [Math.min(...all.map((f) => f.x)), Math.min(...all.map((f) => f.y)) - 24]
    const [x1, y1] = [Math.max(...all.map((f) => f.x + f.w)), Math.max(...all.map((f) => f.y + f.h))]
    const k = Math.max(0.1, Math.min(1, (c.el.clientWidth - pad * 2) / (x1 - x0), (c.el.clientHeight - pad * 2) / (y1 - y0)))
    c.set({ zoom: k, x: (c.el.clientWidth - (x1 - x0) * k) / 2 - x0 * k, y: Math.max(pad, (c.el.clientHeight - (y1 - y0) * k) / 2) - y0 * k })
  }, [])
  /** Side by side, the widest first, their tops on one line; more rows only when one shows them much smaller. */
  const arrange = () => {
    const c = canvas.current
    const all = [...savedFrames.peek()].sort((a, b) => b.w - a.w || b.h - a.h)
    if (!c || !all.length) return
    const [vw, vh] = [c.el.clientWidth - 64, c.el.clientHeight - 64]
    const pack = (limit: number) => {
      const rows: Placed[][] = [[]]
      let sum = 0
      for (const f of all) {
        if (sum > 0 && sum + f.w > limit) (rows.push([]), (sum = 0))
        rows[rows.length - 1]!.push(f)
        sum += f.w + GAP
      }
      const width = Math.max(...rows.map((r) => r.reduce((n, f) => n + f.w + GAP, -GAP)))
      const height = rows.reduce((n, r) => n + Math.max(...r.map((f) => f.h)) + GAP, -GAP)
      return { rows, fits: Math.min(1, vw / width, vh / height) }
    }
    const tried = [...new Set(all.map((_, i) => all.slice(0, i + 1).reduce((n, f) => n + f.w + GAP, -GAP)))].map(pack)
    const best = Math.max(...tried.map((t) => t.fits))
    const found = tried.filter((t) => t.fits >= best * 0.75).sort((a, b) => a.rows.length - b.rows.length || b.fits - a.fits)[0]!
    const at = new Map<number, [number, number]>()
    let y = 0
    for (const row of found.rows) {
      let x = 0
      for (const f of row) (at.set(f.id, [x, y]), (x += f.w + GAP))
      y += Math.max(...row.map((f) => f.h)) + GAP + 24
    }
    set(savedFrames.peek().map((f) => (at.has(f.id) ? { ...f, x: at.get(f.id)![0], y: at.get(f.id)![1] } : f)))
    setFitting(true)
    requestAnimationFrame(fit)
  }
  /** Another frame, a device's: where the board was right-clicked, else to the right of the rest. */
  const add = (d: Device) => {
    const all = savedFrames.peek()
    const [x, y] = clicked.current ?? [all.length ? Math.max(...all.map((f) => f.x + f.w)) + GAP : 0, all.length ? Math.min(...all.map((f) => f.y)) : 0]
    set([...all, { id: ++frameIds, name: d.name, x: snap(x), y: snap(y), w: d.w, h: d.h }])
    if (!clicked.current) requestAnimationFrame(arrange)
  }

  // Fitting: fitted again as the board changes size or frames come and go; off once zoomed or moved by hand.
  React.useEffect(() => {
    board = canvas.current
    const el = canvas.current?.el
    if (!el) return
    const watch = new ResizeObserver(() => fittingRef.current && fit())
    watch.observe(el)
    return () => {
      watch.disconnect()
      if (board === canvas.current) board = null
    }
  }, [fit])
  const fittingRef = React.useRef(fitting)
  fittingRef.current = fitting
  React.useEffect(() => void (fitting && requestAnimationFrame(fit)), [placed.length, fitting, fit])
  // Delete or Backspace takes the picked frames away; Ctrl Z (⌘ Z) brings them back.
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!canvas.current?.el.isConnected || (e.target as HTMLElement)?.closest?.("textarea,input,[contenteditable]")) return
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && undone.current.length) {
        e.preventDefault()
        set(undone.current.pop()!)
      } else if ((e.key === "Delete" || e.key === "Backspace") && boardSelected.peek().size) remove(boardSelected.peek())
    }
    addEventListener("keydown", key)
    return () => removeEventListener("keydown", key)
  })

  /** A left press on the empty board draws a marquee; the frames it touches are picked. A press that does not move clears. */
  const press = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("figure")) return
    const view = e.currentTarget
    const box = view.getBoundingClientRect()
    const [sx, sy] = [e.clientX - box.left, e.clientY - box.top]
    const before = e.shiftKey ? new Set(boardSelected.peek()) : new Set<number>()
    let drawn = false
    const move = (m: PointerEvent) => {
      const [mx, my] = [m.clientX - box.left, m.clientY - box.top]
      const r = { x: Math.min(sx, mx), y: Math.min(sy, my), w: Math.abs(mx - sx), h: Math.abs(my - sy) }
      drawn = true
      setMarquee(r)
      const { x, y, zoom: k } = canvas.current!.view()
      const [cx0, cy0, cx1, cy1] = [(r.x - x) / k, (r.y - y) / k, (r.x + r.w - x) / k, (r.y + r.h - y) / k]
      const hit = new Set(before)
      for (const f of savedFrames.peek()) if (f.x < cx1 && f.x + f.w > cx0 && f.y < cy1 && f.y + f.h > cy0) hit.add(f.id)
      boardSelected.set(hit)
    }
    const up = () => {
      removeEventListener("pointermove", move)
      removeEventListener("pointerup", up)
      if (!drawn && !e.shiftKey) boardSelected.set(new Set())
      setMarquee(null)
    }
    addEventListener("pointermove", move)
    addEventListener("pointerup", up)
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={<div className="absolute inset-0" />}
        onContextMenu={(e) => {
          const c = canvas.current
          if (!c) return
          const r = c.el.getBoundingClientRect()
          const { x, y, zoom: k } = c.view()
          clicked.current = [(e.clientX - r.left - x) / k, (e.clientY - r.top - y) / k]
        }}
      >
        <InfiniteCanvas
          handleRef={canvas}
          data-board=""
          className="absolute inset-0"
          onViewChange={(v) => (setZoom(v.zoom), void 0)}
          onWheelCapture={() => setFitting(false)}
          onPress={press}
          overlay={marquee && <div aria-hidden="true" className="pointer-events-none absolute z-10 rounded-sm border border-primary bg-primary/10" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
          tools={
            <>
              <Tip label={tr("Fit all in view, and keep them so")}>
                <Toggle size="sm" className="size-8 px-0" aria-label={tr("Fit all in view")} pressed={fitting} onPressedChange={(on) => (setFitting(on), on && fit())}>
                  <ScanIcon />
                </Toggle>
              </Tip>
              <Tip label={tr("Arrange the frames")}>
                <Button size="icon-sm" variant="ghost" aria-label={tr("Arrange the frames")} onClick={arrange}><LayoutGridIcon /></Button>
              </Tip>
              <FullScreen />
            </>
          }
        >
          {placed.map((f) => (
            <FrameBox
              key={f.id}
              f={f}
              zoom={zoom}
              devices={DEVICES}
              picked={selected.has(f.id)}
              hovered={hovered === f.id}
              onHover={(on) => setHovered(on ? f.id : (h) => (h === f.id ? null : h))}
              onChange={(to) => change(f.id, to)}
              onRemove={() => remove(new Set([f.id]))}
              onMoved={() => setFitting(false)}
              frameOf={frameOf}
            />
          ))}
        </InfiniteCanvas>
      </ContextMenuTrigger>
      <ContextMenuContent className="max-h-96 overflow-y-auto">
        <ContextMenuGroup>
          <ContextMenuLabel>{tr("Add a frame")}</ContextMenuLabel>
          {DEVICES.map((d) => (
            <ContextMenuItem key={d.name} onClick={() => add(d)}>
              {d.name}
              <ContextMenuShortcut>{`${d.w} × ${d.h}`}</ContextMenuShortcut>
            </ContextMenuItem>
          ))}
        </ContextMenuGroup>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => (setFitting(true), fit())}>{tr("Fit all in view")}</ContextMenuItem>
        <ContextMenuItem onClick={arrange}>{tr("Arrange the frames")}</ContextMenuItem>
        <ContextMenuItem onClick={() => canvas.current?.zoomBy(1 / (canvas.current?.view().zoom ?? 1))}>{tr("Zoom to 100%")}</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => (boardSelected.set(new Set()), set(firstFrames()), setFitting(true))}>{tr("Reset the frames")}</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function FrameBox({ f, zoom, devices, picked, hovered, onHover, onChange, onRemove, onMoved, frameOf }: {
  f: Placed; zoom: number; devices: Device[]; picked: boolean; hovered: boolean
  onHover: (on: boolean) => void; onChange: (to: Partial<Placed>) => void; onRemove: () => void; onMoved: () => void
  frameOf: (frame: Placed, look: Look) => React.ReactNode
}) {
  // What the frame's page is rendered with, kept the same object while those settings stay: a drag does not draw it again.
  const touch = /iPhone|iPad|Pixel|Galaxy/.test(f.name) || f.w < 1100
  const look = React.useMemo<Look>(() => ({ theme: f.theme, still: f.still, network: f.network, debug: f.debug, touch }), [f.theme, f.still, f.network, f.debug?.join(), touch])
  const inside = React.useMemo(() => frameOf(f, look), [f.id, look, frameOf])
  /** Its caption pressed: it is picked (Shift adds); dragged, every frame picked moves with it, snapping to the dots. */
  const grab = (e: React.PointerEvent) => {
    e.stopPropagation()
    if (e.button !== 0) return
    const [cx, cy] = [e.clientX, e.clientY]
    if (e.shiftKey) boardSelected.set(new Set([...boardSelected.peek(), f.id]))
    else if (!boardSelected.peek().has(f.id)) boardSelected.set(new Set([f.id]))
    const from = new Map(savedFrames.peek().filter((p) => boardSelected.peek().has(p.id)).map((p) => [p.id, { x: p.x, y: p.y }]))
    const board = (e.currentTarget as HTMLElement).closest("[data-board]") as HTMLElement | null
    let moved = false
    const move = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - cx, m.clientY - cy) < 4) return
      if (!moved) (board?.classList.add("[&_iframe]:pointer-events-none"), onMoved())
      moved = true
      const here = from.get(f.id)!
      const sx = snap(here.x + (m.clientX - cx) / zoom) - here.x
      const sy = snap(here.y + (m.clientY - cy) / zoom) - here.y
      savedFrames.change(savedFrames.peek().map((p) => (from.has(p.id) ? { ...p, x: from.get(p.id)!.x + sx, y: from.get(p.id)!.y + sy } : p)))
    }
    const up = () => {
      removeEventListener("pointermove", move)
      removeEventListener("pointerup", up)
      board?.classList.remove("[&_iframe]:pointer-events-none")
    }
    addEventListener("pointermove", move)
    addEventListener("pointerup", up)
  }
  /** The corner resizes it: near a device's size (14 screen px each way) it snaps to it and is named so; else Custom. */
  const resize = (e: React.PointerEvent) => {
    e.stopPropagation()
    if (e.button !== 0) return
    const [cx, cy, w0, h0] = [e.clientX, e.clientY, f.w, f.h]
    const board = (e.currentTarget as HTMLElement).closest("[data-board]") as HTMLElement | null
    board?.classList.add("[&_iframe]:pointer-events-none")
    onMoved()
    const move = (m: PointerEvent) => {
      const [w, h] = [Math.max(240, Math.round(w0 + (m.clientX - cx) / zoom)), Math.max(200, Math.round(h0 + (m.clientY - cy) / zoom))]
      const d = devices.filter((d) => Math.abs(d.w - w) * zoom < 14 && Math.abs(d.h - h) * zoom < 14).sort((a, b) => Math.hypot(a.w - w, a.h - h) - Math.hypot(b.w - w, b.h - h))[0]
      onChange(d ? { name: d.name, w: d.w, h: d.h } : { name: tr("Custom"), w: snap(w), h: snap(h) })
    }
    const up = () => {
      removeEventListener("pointermove", move)
      removeEventListener("pointerup", up)
      board?.classList.remove("[&_iframe]:pointer-events-none")
    }
    addEventListener("pointermove", move)
    addEventListener("pointerup", up)
  }
  const toggleDebug = (id: string) => {
    const next = new Set(f.debug ?? [])
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange({ debug: [...next] })
  }
  return (
    <figure data-frame={f.id} className="group/frame absolute" style={{ left: f.x, top: f.y, width: f.w }} onPointerDown={(e) => e.button !== 1 && e.stopPropagation()}>
      {/* The caption moves it; its size is said there; its menu has its own settings. Drawn the same size at any zoom. */}
      <figcaption
        className="absolute inset-x-0 bottom-full mb-[calc(5px*var(--k))] flex min-w-0 cursor-move items-center gap-[calc(6px*var(--k))] overflow-hidden text-[calc(10px*var(--k))] leading-[1.5] whitespace-nowrap text-muted-foreground tabular-nums select-none [&_svg]:size-[calc(10px*var(--k))]"
        onPointerDown={grab}
      >
        <span className="flex min-w-0 items-center gap-[calc(2px*var(--k))] rounded-[calc(5px*var(--k))] bg-foreground/5 px-[calc(5px*var(--k))] py-[calc(1px*var(--k))] font-medium text-foreground">
          <span className="flex shrink-0" onPointerDown={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger render={<button type="button" aria-label={tr("Device")} className="flex shrink-0 rounded-[calc(3px*var(--k))] hover:bg-foreground/10" />}>
                <ChevronDownIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="max-h-96 overflow-y-auto">
                <DropdownMenuRadioGroup value={f.name} onValueChange={(name) => { const d = devices.find((x) => x.name === name); if (d) onChange({ name: d.name, w: d.w, h: d.h }) }}>
                  {devices.map((d) => (
                    <DropdownMenuRadioItem key={d.name} value={d.name}>{d.name}<DropdownMenuShortcut>{`${d.w} × ${d.h}`}</DropdownMenuShortcut></DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
          <Tip label={`${f.name} (${f.w} × ${f.h})`}>
            <span className="min-w-0 truncate">
              {f.name}
              {f.w * zoom >= 200 && <span className="font-normal text-muted-foreground tabular-nums">{` (${f.w} × ${f.h})`}</span>}
            </span>
          </Tip>
        </span>
        <span className="ml-auto flex shrink-0 items-center" onPointerDown={(e) => e.stopPropagation()}>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button type="button" aria-label={tr("Frame settings")} className={cn("grid h-[calc(17px*var(--k))] w-[calc(20px*var(--k))] place-items-center rounded-[calc(5px*var(--k))] bg-foreground/5 hover:bg-foreground/10 hover:text-foreground", (f.debug?.length || f.theme || f.still || f.network) && "text-foreground")} />
              }
            >
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-[70vh] overflow-y-auto">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{tr("Colour scheme")}</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={f.theme ?? ""} onValueChange={(v) => onChange({ theme: (v || undefined) as Placed["theme"] })}>
                  <DropdownMenuRadioItem value="" closeOnClick={false}>{tr("As the page")}</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="light" closeOnClick={false}>{tr("Light")}</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="dark" closeOnClick={false}>{tr("Dark")}</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                <DropdownMenuCheckboxItem checked={!!f.still} closeOnClick={false} onCheckedChange={() => onChange({ still: !f.still })}>{tr("Reduced motion")}</DropdownMenuCheckboxItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>{tr("Network")}</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={f.network ?? ""} onValueChange={(v) => onChange({ network: (v || undefined) as Placed["network"] })}>
                  <DropdownMenuRadioItem value="" closeOnClick={false}>{tr("No throttling")}</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="fast3g" closeOnClick={false}>{tr("Fast 3G")}</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="slow3g" closeOnClick={false}>{tr("Slow 3G")}</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
              {(["Debug tools", "Simulators"] as const).map((group) => (
                <React.Fragment key={group}>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{tr(group)}</DropdownMenuLabel>
                    {DEBUG_TOOLS.filter((t) => t.group === group).map((t) => (
                      <DropdownMenuCheckboxItem key={t.id} checked={(f.debug ?? []).includes(t.id)} closeOnClick={false} onCheckedChange={() => toggleDebug(t.id)}>{tr(t.label)}</DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuGroup>
                </React.Fragment>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onRemove}>{tr("Remove frame")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </figcaption>
      {/* The frame the pointer is over, ringed in amber, over a picked one's colour: where one is working. */}
      <div
        onPointerEnter={(e) => !e.buttons && onHover(true)}
        onPointerLeave={() => onHover(false)}
        className={cn("relative overflow-hidden rounded-md bg-background shadow-md", hovered ? "ring-[calc(2px*var(--k))] ring-amber-400" : picked ? "ring-[calc(2px*var(--k))] ring-primary" : "ring-[calc(1px*var(--k))] ring-foreground/30")}
        style={{ width: f.w, height: f.h }}
      >
        {inside}
      </div>
      {/* The corner resizes it: an L hugging the corner, outside the frame's clipped box. */}
      <div
        aria-hidden="true"
        className="absolute right-[calc(-3px*var(--k))] bottom-[calc(-3px*var(--k))] z-10 size-[calc(12px*var(--k))] cursor-nwse-resize rounded-br-[calc(6px+3px*var(--k))] border-r-[calc(2px*var(--k))] border-b-[calc(2px*var(--k))] border-foreground/60 opacity-0 transition-opacity group-hover/frame:opacity-100"
        onPointerDown={resize}
      />
    </figure>
  )
}
