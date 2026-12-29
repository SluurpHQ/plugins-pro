/**
 * Hawkeye: the whole site on one canvas, a page at a time in a frame per device, to find your way around the code
 * that renders it. Click a part to see the code that wrote it and the data it shows; double-click to see that part
 * on its own, then deeper, as in Illustrator's isolation mode; Escape or Back goes back out, to the whole site.
 */
import * as React from "react"
import { effect, signal } from "@sluurp/twist/signals"
import { useSignal } from "@sluurp/react"
import { ChevronLeftIcon, Code2Icon, Columns3Icon, CrosshairIcon, FileTextIcon, MonitorIcon, NetworkIcon, RotateCwIcon, SlidersHorizontalIcon, SmartphoneIcon, TabletIcon } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Toggle } from "@/components/ui/toggle"
import { Tip } from "@/components/sluurp/tip"
import { HeaderSlot } from "@/header-slot"
import { useFrames } from "@/agent/hands"
import { handTools, obj, str, num, type Tool } from "@/agent/bridge"
import { prefsRead } from "@/prefs"
import { tr } from "@/i18n"
import { Frames, fullScreen, type Look, type Placed } from "../../studio/admin/lib/frames"
import {
  all, applyLook, attach, back, flowBack, flowLocked, frames, graphLayouts, graphShown, headers, lastScreen, levels, live, multi, onKey, page, pages, panelHeight,
  picked, shown, signedOut, sources, tab, targeting, wantDark, width,
} from "./lib/engine"
import { CodePane, DataPane } from "./lib/panes"
import { FrameMeter } from "./lib/frame-meter"
import { GraphView } from "./lib/graph"
import { SourcePane } from "./lib/source-pane"

export const title = "Hawkeye"
export const icon = CrosshairIcon

const SIGNED_OUT = "signed-out"
/** The screen the frames are on, and the site's screens found as it runs (where it links, where it has been). */
const here = signal("")
const screens = signal<string[]>([])
const seen = new Set<string>()
const look = () => {
  const w = live()?.iframe.contentWindow
  let doc: Document | null = null
  try {
    doc = w?.document ?? null
  } catch {}
  if (!w || !doc) return
  const at = w.location.pathname + w.location.hash
  seen.add(at)
  for (const a of doc.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    try {
      const u = new URL(a.getAttribute("href")!, w.location.href)
      if (u.origin === w.location.origin && !u.pathname.startsWith("/_/")) seen.add(u.pathname + u.hash)
    } catch {}
  }
  for (const k of Object.keys(graphLayouts.peek())) seen.add(k)
  const list = [...seen].sort()
  if (here.peek() !== at) {
    here.set(at)
    if (prefsRead() && lastScreen.peek() !== at) lastScreen.change(at)
  }
  if (list.join(" ") !== screens.peek().join(" ")) screens.set(list)
}
/** The frames signed out (named so, reloaded), or signed in again, at `to` if given. */
const signOutFrames = (v: boolean, to?: string) => {
  signedOut.set(v)
  for (const f of frames()) {
    f.iframe.name = v ? "sluurp-signed-out" : ""
    try {
      const w = f.iframe.contentWindow!
      if (to) w.location.href = new URL(to, w.location.href).href
      w.location.reload()
    } catch {}
  }
}
const goTo = (to: string) => {
  const w = live()?.iframe.contentWindow
  if (!w) return
  const u = new URL(to, w.location.href)
  if (u.pathname === w.location.pathname) w.location.hash = u.hash
  else w.location.href = u.href
}

/** For outside agents (MCP): the site's screens and frames, and a person's hands on them. */
export const tools: Tool[] = [
  { name: "list_screens", description: "The site's screens Hawkeye has found (where it links, where it has been), and Signed out; and the one the frames are on.", input: obj(), run: () => (look(), JSON.stringify({ on: signedOut.peek() ? SIGNED_OUT : here.peek(), screens: [SIGNED_OUT, ...screens.peek()] }, null, 1)) },
  {
    name: "go_to_screen", description: "Take the frames to a screen of the site (an address like /#/school), or signed-out to see it as somebody not signed in.",
    input: obj({ address: str("The address, or signed-out") }, ["address"]),
    run: async (i: { address: string }) => {
      if (i.address === SIGNED_OUT) signOutFrames(true)
      else if (signedOut.peek()) signOutFrames(false, i.address)
      else goTo(i.address)
      await new Promise((r) => setTimeout(r, 1500))
      look()
      return `on ${signedOut.peek() ? SIGNED_OUT : here.peek()}`
    },
  },
  { name: "list_frames", description: "Hawkeye's frames of the site: id, width, height, and whether it is a copy of a wider one.", input: obj(), run: () => JSON.stringify(frames().map((f, i) => ({ id: i, w: f.iframe.clientWidth, h: f.iframe.clientHeight, copy: !!f.mirror })), null, 1) },
  { name: "read_frame", description: "What a frame of the site shows, as text.", input: obj({ frame: num("The frame's id; the widest if left out") }), run: (i: { frame?: number }) => ((i.frame === undefined ? live()?.iframe : frames()[i.frame]?.iframe)?.contentDocument?.body?.innerText ?? "no such frame").slice(0, 20000) },
  ...handTools(),
]

/** How it is looked at, in the address (#/hawkeye?page=/about&view=graph&width=390&tab=data): read once, then written. */
const linked = (() => {
  const q = new URLSearchParams(/^#\/hawkeye\/?\?(.*)$/.exec(location.hash)?.[1] ?? "")
  if (q.get("view") === "graph") graphShown.set(true)
  const w = q.get("width")
  if (w) (multi.set(false), width.set(w))
  if (q.get("tab") === "data") tab.set("data")
  return { page: q.get("page") }
})()

/** A frame of the board: a page of the site, cut to the part looked into, centred; light or dark as the frame says. */
function SiteFrame({ f, look: own }: { f: Placed; look?: Look }) {
  const [p] = useSignal(page)
  const iframe = React.useRef<HTMLIFrameElement>(null)
  const [crop, setCrop] = React.useState<DOMRect | null>(null)
  React.useEffect(() => {
    const el = iframe.current!
    const cropSignal = signal<DOMRect | null>(null)
    all.push({ iframe: el, crop: cropSignal } as never)
    // The crop is a signal of the engine's (where the part looked into is): followed here as it changes.
    const off = effect(() => setCrop(cropSignal()))
    const loaded = () => ((el.dataset.seen = ""), attach(el), applyLook(el.contentDocument, wantDark(own?.theme)))
    el.addEventListener("load", loaded)
    return () => (off(), el.removeEventListener("load", loaded))
  }, [])
  React.useEffect(() => applyLook(iframe.current?.contentDocument, wantDark(own?.theme)), [own?.theme])
  const W = iframe.current?.parentElement?.clientWidth || f.w
  const H = iframe.current?.parentElement?.clientHeight || f.h
  const style: React.CSSProperties = !crop || !crop.width
    ? { width: "100%", height: "100%", left: 0, top: 0 }
    : { width: W, height: H, left: (W - crop.width) / 2 - crop.left, top: Math.max(0, (H - crop.height) / 2) - crop.top }
  return (
    <div className="relative size-full overflow-hidden">
      <iframe ref={iframe} src={p?.url ?? "about:blank"} name={signedOut.peek() ? "sluurp-signed-out" : ""} title={f.name} className="absolute border-0 bg-background" style={style} />
      {crop && !crop.width && <p className="absolute inset-0 grid place-items-center bg-background text-xs text-muted-foreground">{tr("Not on this device")}</p>}
    </div>
  )
}

export default function Hawkeye() {
  const [p] = useSignal(page)
  const [list] = useSignal(screens)
  const [at] = useSignal(here)
  const [out] = useSignal(signedOut)
  const [graph] = useSignal(graphShown)
  const [many] = useSignal(multi)
  const [w] = useSignal(width)
  const [t] = useSignal(tab)
  const [aiming] = useSignal(targeting)
  const [lv] = useSignal(levels)
  const [pk] = useSignal(picked)
  const [lock] = useSignal(flowLocked)
  const [full] = useSignal(fullScreen)
  const [panel] = useSignal(panelHeight)
  const unfolded = React.useRef(320)
  const lastPress = React.useRef(0)

  React.useEffect(() => {
    fetch("/_/design-files", { headers: headers() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return
        pages.set(d.pages)
        if (!page.peek()) page.set(d.pages.find((x: { url: string }) => x.url === linked.page) ?? d.pages.find((x: { url: string }) => x.url === "/") ?? d.pages[0] ?? null)
      })
    addEventListener("keydown", onKey)
    // Alt alone opens the browser's menu (Firefox): not here, where Alt is held while dragging.
    const noMenu = (e: KeyboardEvent) => e.key === "Alt" && e.preventDefault()
    addEventListener("keydown", noMenu)
    addEventListener("keyup", noMenu)
    const looking = setInterval(look, 1000)
    useFrames(() => frames().map((f, i) => ({ id: i, iframe: f.iframe })))
    return () => {
      removeEventListener("keydown", onKey)
      removeEventListener("keydown", noMenu)
      removeEventListener("keyup", noMenu)
      clearInterval(looking)
      useFrames(null as never)
    }
  }, [])
  // Changes of the source are read again, not kept from before.
  React.useEffect(() => sources.clear(), [p])
  // How it is looked at, written into the address as it changes.
  React.useEffect(() => {
    const q = new URLSearchParams()
    if (p && p.url !== "/") q.set("page", p.url)
    if (graph) q.set("view", "graph")
    else if (!many) q.set("width", w)
    if (t !== "code") q.set("tab", t)
    const query = q.toString().replace(/%2F/g, "/")
    history.replaceState(history.state, "", `#/hawkeye${query ? `?${query}` : ""}`)
  }, [p, graph, many, w, t])

  const px = w === "full" ? 0 : Number(w)
  const frameOf = React.useCallback((f: Placed, l: Look) => <SiteFrame f={f} look={l} />, [])
  const followed = shown()?.def ?? shown()?.file ?? p?.file

  /** The panel's edge, dragged: taller or shorter; pressed twice, folded to its row of tabs, and open again as it was. */
  const resize = (e: React.PointerEvent<HTMLDivElement>) => {
    const now = performance.now()
    if (now - lastPress.current < 350) {
      lastPress.current = 0
      if (panelHeight.peek() > 36) (unfolded.current = panelHeight.peek()), panelHeight.change(28)
      else panelHeight.change(Math.max(120, unfolded.current))
      return
    }
    lastPress.current = now
    e.preventDefault()
    const cover = Object.assign(document.createElement("div"), { className: "fixed inset-0 z-[100] cursor-row-resize touch-none select-none" })
    document.body.append(cover)
    const [from, start] = [e.clientY, panelHeight.peek()]
    const move = (m: PointerEvent) => {
      const want = start + from - m.clientY
      if (want < 80 && start > 44) unfolded.current = start
      panelHeight.change(want < 80 ? 28 : Math.max(120, Math.min(innerHeight - 200, want)))
    }
    const up = () => (cover.remove(), removeEventListener("pointermove", move), removeEventListener("pointerup", up))
    addEventListener("pointermove", move)
    addEventListener("pointerup", up)
  }
  const tabLabel = (Icon: React.ComponentType<{ className?: string }>, word: string) => (
    <span className="flex items-center gap-1.5">
      <Icon className="size-3.5" />
      <span className="sr-only @2xl:not-sr-only">{word}</span>
    </span>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <HeaderSlot fill>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
          {list.length > 0 && (
            <Select
              value={out ? SIGNED_OUT : at}
              onValueChange={(v) => (v === SIGNED_OUT ? signOutFrames(true) : signedOut.peek() ? signOutFrames(false, v as string) : goTo(v as string))}
              items={[{ value: SIGNED_OUT, label: tr("Signed out") }, ...list.map((a) => ({ value: a, label: a }))]}
            >
              <SelectTrigger className="w-40 sm:w-48" aria-label={tr("Screen")}><SelectValue /></SelectTrigger>
              <SelectContent><SelectGroup>
                <SelectItem value={SIGNED_OUT}>{tr("Signed out")}</SelectItem>
                {list.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
              </SelectGroup></SelectContent>
            </Select>
          )}
          <FrameMeter />
        </div>
      </HeaderSlot>
      <div className="flex min-h-0 flex-1 flex-col p-2 md:p-3">
        <div className={cn("min-h-48 min-w-0 flex-1 overflow-hidden bg-background", full ? "fixed inset-0 z-40" : graph ? "relative" : "relative rounded-lg border")}>
          {graph && <GraphView />}
          <div className="contents" style={graph ? { visibility: "hidden" } : undefined}>
            {many ? (
              <Frames frameOf={frameOf} />
            ) : (
              // One frame, the live site: a width chosen resizes it, never loads another.
              <div className="flex size-full justify-center overflow-auto bg-muted/40">
                <div className={px ? "my-4 h-[calc(100%-2rem)] shrink-0 overflow-hidden rounded-md shadow-lg ring-1 ring-foreground/10" : "size-full"} style={px ? { width: px } : undefined}>
                  <SiteFrame f={{ id: 0, name: tr("Full width"), x: 0, y: 0, w: px || 1280, h: 800 }} />
                </div>
              </div>
            )}
          </div>
        </div>
        <div role="separator" aria-orientation="horizontal" aria-label={tr("Resize")} className="group flex h-2 shrink-0 cursor-row-resize touch-none items-center justify-center" onPointerDown={resize}>
          <span className="h-1 w-8 rounded-full bg-border opacity-0 transition-opacity group-hover:opacity-100" />
        </div>
        <div className="flex shrink-0 flex-col gap-2 overflow-hidden" style={{ height: panel }}>
          <div className="@container flex h-7 shrink-0 items-center justify-between gap-1 overflow-x-auto select-none @xl:gap-2">
            <div className="flex min-w-9 flex-[0_1_12rem] items-center gap-1 @xl:flex-1 @xl:basis-0">
              <Tip label={tr("Back out (Esc)")}>
                <Button size="icon-xs" variant="ghost" aria-label={tr("Back")} disabled={!lv.length && !pk && !(graph && lock)} onClick={() => (graph && lock ? flowBack() : pk ? picked.set(null) : back())}>
                  <ChevronLeftIcon />
                </Button>
              </Tip>
              {/* In the Graph a component is targeted by clicking its node: no target button. */}
              {!graph && (
                <Tip label={tr("Target components: click one to see its code and data")}>
                  <Toggle size="sm" className="size-6 min-w-6 px-0 [&_svg]:size-3.5" aria-label={tr("Target a component")} pressed={aiming} onPressedChange={(on) => targeting.set(on)}><CrosshairIcon /></Toggle>
                </Tip>
              )}
            </div>
            <Tabs value={t} onValueChange={(v) => tab.set(v as "code" | "data" | "source")}>
              <TabsList className="h-7">
                <TabsTrigger value="data" className="px-2 text-xs">{tabLabel(SlidersHorizontalIcon, tr("Data"))}</TabsTrigger>
                <TabsTrigger value="code" className="px-2 text-xs">{tabLabel(Code2Icon, tr("Code"))}</TabsTrigger>
                <TabsTrigger value="source" className="px-2 text-xs">{tabLabel(FileTextIcon, tr("Source"))}</TabsTrigger>
              </TabsList>
            </Tabs>
            <div className="flex shrink-0 items-center justify-end gap-1 @xl:flex-1 @xl:basis-0">
              <Tip label={tr("Graph: how data goes from the server through the components to the user")}>
                <Toggle size="sm" className="size-6 min-w-6 px-0 [&_svg]:size-3.5" aria-label={tr("Graph")} pressed={graph} onPressedChange={(on) => graphShown.set(on)}><NetworkIcon /></Toggle>
              </Tip>
              <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden="true" />
              <Tabs value={graph || many ? "" : w} onValueChange={(v) => (width.set(v as string), multi.set(false), graphShown.set(false))}>
                <TabsList className="h-7">
                  {([["full", MonitorIcon, tr("Full width")], ["768", TabletIcon, `${tr("Tablet")} · 768 px`], ["390", SmartphoneIcon, `${tr("Phone")} · 390 px`]] as const).map(([v, Icon, label]) => (
                    <Tip key={v} label={label}>
                      <TabsTrigger value={v} className="px-1.5" aria-label={label}><Icon className="size-3.5" /></TabsTrigger>
                    </Tip>
                  ))}
                </TabsList>
              </Tabs>
              <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden="true" />
              <Tip label={tr("Multi")}>
                <Toggle size="sm" className="size-6 min-w-6 px-0 [&_svg]:size-3.5" aria-label={tr("Multi")} pressed={many && !graph} onPressedChange={() => (multi.set(graphShown.peek() ? true : !multi.peek()), graphShown.set(false))}><Columns3Icon /></Toggle>
              </Tip>
              <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden="true" />
              <Tip label={tr("Load the pages again")}>
                <Button size="icon-xs" variant="ghost" aria-label={tr("Load the pages again")} onClick={() => frames().forEach((f) => f.iframe.contentWindow?.location.reload())}><RotateCwIcon /></Button>
              </Tip>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
            {t === "code" ? <CodePane /> : t === "source" ? <SourcePane follow={followed} /> : <DataPane />}
          </div>
        </div>
      </div>
    </div>
  )
}
