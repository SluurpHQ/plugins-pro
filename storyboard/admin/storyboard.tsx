/**
 * Storyboard: the kit's components and the app's own, each with its stories: as docs, on the board of device
 * frames, as their source, reviewed for their design, and tested. An agent works with them through its tools.
 */
import * as React from "react"
import { createRoot } from "react-dom/client"
import { flushSync } from "react-dom"
import { useSignal } from "@sluurp/react"
import { CheckIcon, CircleDotIcon, ComponentIcon, CopyIcon, PlayIcon, ScanEyeIcon, SearchIcon, SquareIcon, XIcon } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Toggle } from "@/components/ui/toggle"
import { CodeView } from "@/components/sluurp/code-view"
import { ErrorBoundary, ErrorCard } from "@/components/sluurp/error-card"
import { HeaderSlot } from "@/header-slot"
import { frameUrl } from "@/extensions"
import { go, where } from "@/route"
import { handTools, obj, str, num, type Tool } from "@/agent/bridge"
import { useFrames } from "@/agent/hands"
import { tr } from "@/i18n"
import { api } from "@/session"
import { ask } from "@/shell/ask"
import { step } from "@sluurp/client/test"
import { Frames, boardSelected, frameDark, fullScreen, lookOf, nextFrameId, pageDark, savedFrames, theme, type Look, type Placed } from "../../studio/admin/lib/frames"
import { devices, listOf } from "../../studio/admin/lib/devices"
import { DesignPanel, reviewText } from "../../studio/admin/lib/design-review"
import { stories as kitStories } from "@/stories"
import appStories from "sluurp:stories"
import { storyFile } from "./lib/sources"
import { KitMark, hasMark } from "./lib/marks"
import { abbreviationBefore, expand } from "./lib/emmet"
import { formatJsx } from "./lib/format-jsx"
import { asPlay, startRecording } from "./lib/recorder"
import { lineIn } from "./lib/source-map"

type Stories = Record<string, Record<string, React.ComponentType>>

export const title = "Storyboard"
export const icon = ComponentIcon

/**
 * The app's own stories, in Storybook's Component Story Format: `export default { title, component, args }` and a
 * named export per story (`{ args }`, `{ render }`, or a component). Grouped under Custom.
 */
function fromCsf(path: string, m: Record<string, any>): [string, Record<string, React.ComponentType>] {
  const meta = m.default ?? {}
  const name = String(meta.title ?? path.replace(/^.*\//, "").replace(/\.stories\.\w+$/, "")).split("/").pop()!
  const out: Record<string, React.ComponentType> = {}
  for (const [key, story] of Object.entries(m)) {
    if (key === "default" || key.startsWith("__")) continue
    const args = { ...(meta.args ?? {}), ...((story as any)?.args ?? {}) }
    const Component = meta.component as React.ComponentType<any> | undefined
    const drawn: React.ComponentType =
      typeof story === "function" ? (story as React.ComponentType)
      : (story as any)?.render ? () => (story as any).render(args)
      : Component ? () => <Component {...args} />
      : () => null
    // Its play, run by Tests once it is drawn: what a person does with it, and what should follow.
    const play = (story as any)?.play ?? meta.play
    out[(story as any)?.name ?? key.replace(/([a-z])([A-Z])/g, "$1 $2")] = play ? Object.assign(() => React.createElement(drawn), { play, args }) : drawn
  }
  return [name, out]
}
const custom: Stories = Object.fromEntries(appStories.map((s) => fromCsf(s.path, s.module)))
// Imported, not `import()`ed: the dev server bundles a dynamic import with its own copy of React.
const all: Stories = { ...(kitStories as Stories), ...custom }
const useStories = (): Stories => all

/**
 * A kit story's source: its object in the story file that index.ts maps its name to (`"Changelog": basics.changelog`).
 * The app's own: their file.
 */
async function sourceOf(name: string): Promise<string> {
  const custom = appStories.find((s) => fromCsf(s.path, s.module)[0] === name)
  if (custom) return `// ${custom.path}`
  const storyIndex = await storyFile("index.ts")
  const said = new RegExp(`^\\s*(?:"${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"|${name.replace(/\W/g, "")}):\\s*(\\w+)(?:\\.(\\w+))?,?\\s*$`, "m").exec(storyIndex)
  if (!said) return ""
  // The file index.ts imports under that name: `import * as basics from "./basics"`.
  const file = new RegExp(`^import (?:\\* as )?${said[1]} from "\\./([\\w-]+)"`, "m").exec(storyIndex)?.[1]
  const text = file ? await storyFile(`${file}.tsx`) : ""
  if (!text) return ""
  if (!said[2]) return text
  const start = text.search(new RegExp(`^export const ${said[2]}\\b`, "m"))
  if (start < 0) return text
  // To where its object closes: the next line that starts with "}" at the left edge.
  const end = text.indexOf("\n}", start)
  return text.slice(start, end < 0 ? undefined : end + 2)
}

const VIEWS = ["docs", "playground", "source", "design", "tests"] as const
type View = (typeof VIEWS)[number]

export default function Storyboard() {
  const all = useStories()
  const [at] = useSignal(where)
  const [search, setSearch] = React.useState("")
  const names = Object.keys(all).sort((a, b) => a.localeCompare(b))
  const name = at.detail && all[at.detail] ? at.detail : names[0]!
  const view: View = VIEWS.includes(at.more as View) ? (at.more as View) : "docs"
  const shown = names.filter((n) => n.toLowerCase().includes(search.toLowerCase()))
  const groups = [
    { label: tr("Kit"), items: shown.filter((n) => !custom[n]) },
    { label: tr("Custom"), items: shown.filter((n) => custom[n]) },
  ].filter((g) => g.items.length)
  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <HeaderSlot>
        <Tabs value={view} onValueChange={(v) => go("storyboard", name, v as string)}>
          <TabsList>
            <TabsTrigger value="docs">{tr("Docs")}</TabsTrigger>
            <TabsTrigger value="playground">{tr("Playground")}</TabsTrigger>
            <TabsTrigger value="source">{tr("Source")}</TabsTrigger>
            <TabsTrigger value="design">{tr("Design")}</TabsTrigger>
            <TabsTrigger value="tests">{tr("Tests")}</TabsTrigger>
          </TabsList>
        </Tabs>
      </HeaderSlot>
      <nav className="flex max-h-48 shrink-0 flex-col gap-2 border-b p-2 md:max-h-none md:w-56 md:border-r md:border-b-0 md:p-3">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" className="h-8 pl-8" placeholder={tr("Search")} aria-label={tr("Search components")} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="flex min-h-0 flex-col gap-2 overflow-y-auto">
          {groups.map((g) => (
            <div key={g.label}>
              {groups.length > 1 && <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">{g.label}</p>}
              <ul>
                {g.items.map((n) => (
                  <li key={n}>
                    <a href={`#/storyboard/${encodeURIComponent(n)}/${view}`} className={cn("flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted", n === name && "bg-muted font-medium")}>
                      {hasMark(n) ? <KitMark name={n} className="size-4 shrink-0 text-muted-foreground" /> : <ComponentIcon className="size-4 shrink-0 text-muted-foreground" />}
                      <span className="truncate">{n}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto p-2 md:p-3">
        {view === "docs" ? <Docs name={name} stories={all[name]!} />
          : view === "playground" ? <Playground name={name} stories={all[name]!} />
          : view === "design" ? <Playground name={name} stories={all[name]!} design />
          : view === "source" ? <Source name={name} />
          : <TestsView name={name} stories={all[name]!} />}
      </div>
    </div>
  )
}

/** HTML's element names, for Emmet: a bare word expands only when it is one of these or a component's name. */
const HTML = new Set("a abbr article aside audio b blockquote br button canvas caption code col dd details dialog div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr i img input label legend li main mark nav ol option output p pre progress section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul video".split(" "))

/**
 * An app's story file, edited where it is (while developing): Tab expands an Emmet abbreviation, Format lays out the
 * markup selected, and Save (Ctrl+S) writes it through the kit's checks; the Storyboard shows the change at once.
 */
/**
 * What the editor holds for each file, kept on the page: a story saved bundles the Storyboard again and draws it anew
 * (this module too), which must not lose what was typed, or what the save said.
 */
type Held = { text: string; saved: string; said: string }
const held: Map<string, Held> = ((globalThis as any).__storyboardEditor ??= new Map())

/** A line to show when the Source view next opens this file: where a play failed. */
let lineToShow: { path: string; line: number } | null = null

function Editor({ path }: { path: string }) {
  const kept = held.get(path)
  const [text, setTextNow] = React.useState<string | null>(kept?.text ?? null)
  const [saved, setSavedNow] = React.useState(kept?.saved ?? "")
  const [said, setSaidNow] = React.useState(kept?.said ?? "")
  const keep = (to: Partial<Held>) => held.set(path, { text: text ?? "", saved, said, ...held.get(path), ...to })
  const setText = (t: string) => (keep({ text: t }), setTextNow(t))
  const setSaved = (t: string) => (keep({ saved: t }), setSavedNow(t))
  const setSaid = (t: string) => (keep({ said: t }), setSaidNow(t))
  const area = React.useRef<HTMLTextAreaElement>(null)
  // Asked to show a line (a failed play's): selected and scrolled to, once the file is in.
  React.useEffect(() => {
    const el = area.current
    if (!el || text === null || lineToShow?.path !== path) return
    const lines = text.split("\n")
    const n = Math.min(lineToShow.line, lines.length)
    lineToShow = null
    const from = lines.slice(0, n - 1).join("\n").length + (n > 1 ? 1 : 0)
    el.focus()
    el.setSelectionRange(from, from + lines[n - 1]!.length)
    el.scrollTop = Math.max(0, (n - 4) * parseFloat(getComputedStyle(el).lineHeight))
  }, [text, path])
  React.useEffect(() => {
    // Typed and not saved: kept as it is. Else the file as it is now (an agent may have written it).
    const was = held.get(path)
    if (was && was.text !== was.saved) return
    let gone = false
    void readFile(path).then((t) => {
      if (gone) return
      held.set(path, { text: t, saved: t, said: was?.said ?? "" })
      setTextNow(t)
      setSavedNow(t)
    })
    return () => void (gone = true)
  }, [path])
  if (text === null) return null
  const save = async () => {
    const result = await writeFile(path, text, false)
    setSaid(result)
    if (result.startsWith("written") || result === "unchanged") setSaved(text)
  }
  /** Text put in place of `from`–`to`, the caret `caret` past where it starts. */
  const put = (from: number, to: number, what: string, caret = what.length) => {
    setText(text.slice(0, from) + what + text.slice(to))
    requestAnimationFrame(() => area.current?.setSelectionRange(from + caret, from + caret))
  }
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "s") {
      e.preventDefault()
      void save()
    } else if (e.key === "Tab" && !e.shiftKey) {
      const at = e.currentTarget.selectionStart
      const line = text.slice(text.lastIndexOf("\n", at - 1) + 1, at)
      const abbr = abbreviationBefore(line)
      const out = abbr && expand(abbr, /^\s*/.exec(line)![0], (tag) => HTML.has(tag) || tag in all)
      if (!out) return
      e.preventDefault()
      put(at - abbr.length, at, out.text, out.caret)
    }
  }
  const format = () => {
    const el = area.current!
    const [from, to] = [el.selectionStart, el.selectionEnd]
    const laid = from < to ? formatJsx(text.slice(from, to)) : null
    if (laid === null) return setSaid(tr("Select some markup to lay it out."))
    put(from, to, laid)
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="truncate font-mono text-xs text-muted-foreground">{path}</span>
        <span className="flex-1" />
        <span role="status" className="truncate text-xs text-muted-foreground">{said || (text !== saved ? tr("Not saved") : "")}</span>
        <Button size="sm" variant="ghost" onClick={format}>{tr("Format")}</Button>
        <Button size="sm" disabled={text === saved} onClick={() => void save()}>{tr("Save")}</Button>
      </div>
      <textarea
        ref={area}
        aria-label={tr("Source of {0}", path)}
        spellCheck={false}
        className="min-h-96 flex-1 resize-none rounded-lg border bg-muted/30 p-3 font-mono text-xs leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
    </div>
  )
}

/** A component's stories as written: the app's own edited in place, the kit's to read. */
function Source({ name }: { name: string }) {
  const own = appStories.find((s) => fromCsf(s.path, s.module)[0] === name)
  return own ? <Editor path={own.path} /> : <KitSource name={name} />
}

function KitSource({ name }: { name: string }) {
  const [code, setCode] = React.useState<string | null>(null)
  React.useEffect(() => {
    let gone = false
    void sourceOf(name).then((c) => !gone && setCode(c))
    return () => void (gone = true)
  }, [name])
  if (code === null) return null
  return <CodeView code={code || tr("No source for {0}.", name)} className="min-h-0 flex-1 rounded-lg border text-xs" />
}

function Docs({ name, stories }: { name: string; stories: Record<string, React.ComponentType> }) {
  return (
    <div className="flex flex-col gap-2 md:gap-3">
      <h1 className="text-2xl font-semibold">{name}</h1>
      {Object.entries(stories).map(([title, Story]) => (
        <StoryBox key={title} name={name} title={title} Story={Story} />
      ))}
    </div>
  )
}

/**
 * A story drawn in its box, and what is done in it recorded as its play: clicks and typing as the code that does
 * them again; with Check on (or Alt held), a click checks what it lands on instead. The play shown to copy into the
 * story.
 */
function StoryBox({ name, title, Story }: { name: string; title: string; Story: React.ComponentType }) {
  const box = React.useRef<HTMLDivElement>(null)
  const stop = React.useRef<(() => void) | null>(null)
  const [lines, setLines] = React.useState<string[] | null>(null)
  const [recording, setRecording] = React.useState(false)
  const [checking, setChecking] = React.useState(false)
  const checks = React.useRef(false)
  checks.current = checking
  React.useEffect(() => () => stop.current?.(), [])
  const start = () => {
    setLines([])
    setRecording(true)
    stop.current = startRecording(box.current!, (line) => setLines((was) => [...(was ?? []), line]), () => checks.current)
  }
  const end = () => {
    stop.current?.()
    stop.current = null
    setRecording(false)
    setChecking(false)
  }
  const play = lines?.length ? asPlay(lines) : ""
  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-8 items-center gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
        <span className="flex-1" />
        {recording ? (
          <>
            <Toggle size="sm" variant="outline" pressed={checking} onPressedChange={setChecking} aria-label={tr("Check what is clicked")}>
              <ScanEyeIcon data-icon="inline-start" />
              {tr("Check")}
            </Toggle>
            <Button size="sm" variant="destructive" onClick={end}>
              <SquareIcon data-icon="inline-start" />
              {tr("Stop")}
            </Button>
          </>
        ) : (
          <Button size="sm" variant="ghost" onClick={start}>
            <CircleDotIcon data-icon="inline-start" />
            {tr("Record a play")}
          </Button>
        )}
      </div>
      <div ref={box} className={cn("rounded-xl border p-3 md:p-6", recording && "ring-2 ring-destructive/40")}>
        <ErrorBoundary resetKey={name + title}>
          <Story />
        </ErrorBoundary>
      </div>
      {play && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{recording ? tr("Recording…") : tr("The play recorded, to put in the story")}</span>
            <span className="flex-1" />
            <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(play)}>
              <CopyIcon data-icon="inline-start" />
              {tr("Copy")}
            </Button>
          </div>
          <CodeView code={play} className="rounded-lg border text-xs" />
        </div>
      )}
    </section>
  )
}

/** One story on the board of device frames, Studio's: every width at once, each frame light or dark as set. */
function Playground({ name, stories, design = false }: { name: string; stories: Record<string, React.ComponentType>; design?: boolean }) {
  const titles = Object.keys(stories)
  const [story, setStory] = React.useState(titles[0]!)
  const pick = titles.includes(story) ? story : titles[0]!
  const [full] = useSignal(fullScreen)
  const src = frameUrl("storyboard", `${encodeURIComponent(name)}/${encodeURIComponent(pick)}`)
  const frameOf = React.useCallback((f: Placed, look: Look) => <StoryFrame src={src} title={`${name}, ${pick}, ${f.name}`} look={look} />, [src, name, pick])
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 md:gap-3">
      <Tabs value={pick} onValueChange={(v) => setStory(v as string)}>
        <TabsList className="max-w-full overflow-x-auto">
          {titles.map((t) => (
            <TabsTrigger key={t} value={t}>{t}</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className={cn("relative min-h-96 flex-1 overflow-hidden rounded-xl border", full && "fixed inset-0 z-50 rounded-none border-0")}>
        <Frames frameOf={frameOf} />
      </div>
      {/* designer-eye on what the frames draw: reviewed again as the story changes. */}
      {design && <div className="max-h-80 shrink-0 overflow-y-auto rounded-xl border"><DesignPanel again={src} /></div>}
    </div>
  )
}

/** A frame's story: drawn light or dark as the frame says, the board's look else. */
function StoryFrame({ src, title, look }: { src: string; title: string; look: Look }) {
  const ref = React.useRef<HTMLIFrameElement>(null)
  const [board] = useSignal(theme)
  const [page] = useSignal(pageDark)
  const dark = frameDark(look.theme, board, page)
  React.useEffect(() => lookOf(ref.current?.contentDocument, dark), [dark])
  return <iframe ref={ref} src={src} title={title} className="size-full border-0 bg-background" onLoad={() => lookOf(ref.current?.contentDocument, dark)} />
}

/** A story, alone in a frame: the address after `#` names its component and its title. */
export function Frame() {
  const all = useStories()
  const [hash, setHash] = React.useState(location.hash)
  React.useEffect(() => {
    const on = () => setHash(location.hash)
    addEventListener("hashchange", on)
    return () => removeEventListener("hashchange", on)
  }, [])
  const [name, title] = hash.slice(1).split("/").map(decodeURIComponent)
  const Story = all?.[name ?? ""]?.[title ?? ""]
  if (!all) return null
  return <div className="p-3 md:p-6">{Story ? <ErrorBoundary resetKey={hash}><Story /></ErrorBoundary> : null}</div>
}

type Result = { story: string; error?: unknown; at?: { path: string; line: number } }

/** Each story drawn on its own, off the page: it passes when nothing it draws throws. */
async function check(stories: Record<string, React.ComponentType>): Promise<Result[]> {
  const results: Result[] = []
  for (const [story, Story] of Object.entries(stories)) {
    const host = document.createElement("div")
    host.style.cssText = "position:fixed;left:-10000px;top:0;width:1024px"
    document.body.append(host)
    let error: unknown
    const root = createRoot(host, { onCaughtError: (e) => void (error ??= e), onUncaughtError: (e) => void (error ??= e) })
    try {
      flushSync(() => root.render(<Catch on={(e) => (error ??= e)}><Story /></Catch>))
      await new Promise((r) => setTimeout(r, 50))
      // Its play, when it has one: the story's box as Storybook gives it (`canvasElement`), its args, and steps.
      const play = (Story as { play?: (context: unknown) => unknown }).play
      if (play && !error) await play({ canvasElement: host, args: (Story as { args?: unknown }).args ?? {}, step })
    } catch (e) {
      error ??= e
    }
    root.unmount()
    host.remove()
    results.push({ story, error })
  }
  return results
}

class Catch extends React.Component<{ on: (e: unknown) => void; children: React.ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override componentDidCatch(e: unknown) {
    this.props.on(e)
  }
  override render() {
    return this.state.failed ? null : this.props.children
  }
}

function TestsView({ name, stories }: { name: string; stories: Record<string, React.ComponentType> }) {
  const [results, setResults] = React.useState<Result[] | null>(null)
  const [running, setRunning] = React.useState(false)
  React.useEffect(() => setResults(null), [name])
  // A failure in an app's own story file: the line of it, as written.
  const placed = async (n: string, r: Result): Promise<Result> => {
    const path = appStories.find((s) => fromCsf(s.path, s.module)[0] === n)?.path
    const line = r.error != null && path ? await lineIn(r.error, path) : null
    return line ? { ...r, at: { path: path!, line } } : r
  }
  const run = async (every = false) => {
    setRunning(true)
    if (!every) setResults(await Promise.all((await check(stories)).map((r) => placed(name, r))))
    else {
      // Every component's stories, each named with its component.
      const out: Result[] = []
      for (const [n, s] of Object.entries(all)) for (const r of await check(s)) out.push({ ...(await placed(n, r)), story: `${n} / ${r.story}` })
      setResults(out)
    }
    setRunning(false)
  }
  const failed = results?.filter((r) => r.error).length ?? 0
  return (
    <div className="flex flex-col gap-2 md:gap-3">
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={running} onClick={() => run()}>
          <PlayIcon data-icon="inline-start" />
          {running ? tr("Running…") : tr("Run")}
        </Button>
        <Button size="sm" variant="outline" disabled={running} onClick={() => run(true)}>
          {tr("Run all")}
        </Button>
        {results && (
          <span role="status" className="text-sm text-muted-foreground">
            {failed ? `${failed} of ${results.length} failed` : `${results.length} passed`}
          </span>
        )}
      </div>
      {results?.map((r) => (
        <div key={r.story} className="flex flex-col gap-2 rounded-lg border p-3">
          <div className="flex items-center gap-2 text-sm">
            {r.error ? <XIcon className="size-4 text-destructive" /> : <CheckIcon className="size-4 text-emerald-600" />}
            <span className="font-medium">{r.story}</span>
            <span className="text-muted-foreground">{r.error ? "Failed" : "Passed"}</span>
          </div>
          {r.error != null && <ErrorCard error={r.error} />}
          {r.at && <FailedAt at={r.at} component={r.story.includes(" / ") ? r.story.split(" / ")[0]! : name} />}
        </div>
      ))}
    </div>
  )
}

/** Where a play failed: its file and line, the lines around it, and the way to that line in Source. */
function FailedAt({ at, component }: { at: { path: string; line: number }; component: string }) {
  const [code, setCode] = React.useState<string | null>(null)
  React.useEffect(() => void readFile(at.path).then(setCode), [at.path])
  const lines = code?.split("\n") ?? []
  const from = Math.max(1, at.line - 2)
  const shown = lines.slice(from - 1, at.line + 2)
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2 text-xs">
        <span className="truncate font-mono text-muted-foreground">{`${at.path}:${at.line}`}</span>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => ((lineToShow = at), go("storyboard", component, "source"))}>{tr("Show in Source")}</Button>
      </div>
      {shown.length > 0 && (
        <CodeView code={shown.join("\n")} lineNumbers={shown.map((_, i) => from + i)} line={at.line - from + 1} tone="error" className="rounded-md border text-xs" />
      )}
    </div>
  )
}

/**
 * What a model writing a component most often gets wrong in the kit's React, said back to it before anything is
 * written: it fixes them and asks again.
 */
const RULES: { test: RegExp; say: string }[] = [
  { test: /<select\b|<input[^>]*type=["'](date|time|datetime-local)["']/, say: "no native select or date/time inputs: the kit's Select, DatePicker or TimePicker" },
  { test: /\stitle=["'{]/, say: "no title= tooltips: wrap the control in the kit's Tip" },
  { test: /\b(confirm|alert|prompt)\(/, say: "no confirm()/alert()/prompt(): an AlertDialog, or a toast" },
  { test: /console\.log\(/, say: "no console.log left in" },
  { test: /-\[\$\{/, say: "a Tailwind class made at runtime (w-[${px}px]) is never generated: a style, or a fixed class per case" },
  { test: /\b(text|bg|border|ring|fill|stroke)-(success|warning|info|danger)\b/, say: "success, warning, info and danger are not theme colours: emerald-600, amber-500, sky-600, or destructive" },
  { test: /@ts-ignore/, say: "no @ts-ignore: type it" },
  { test: /\bas any\b/, say: "no `as any`: type it" },
]
const breaks = (code: string) =>
  RULES.flatMap((r) => {
    const at = code.split("\n").findIndex((l) => r.test.test(l))
    return at < 0 ? [] : [`line ${at + 1}: ${r.say}`]
  })

/** A file of the app's (components/…, ….stories.tsx), as it is now; "" when there is none. */
const readFile = (path: string): Promise<string> => api().send("/dev/files", { query: { path } }).then((r: { content: string }) => r.content, () => "")

/** Written, once the kit's rules hold and the person says yes (what changes shown; `confirm` false: a person's own save), the server refusing what does not parse. */
async function writeFile(path: string, content: string, confirm = true): Promise<string> {
  const wrong = breaks(content)
  if (wrong.length) return `Not written; fix these first:\n${wrong.join("\n")}`
  const before = await readFile(path)
  if (before === content) return "unchanged"
  // A person saving says yes by saving; the agent asks.
  const yes = !confirm || (await ask(before ? tr("Change {0}?", path) : tr("Make {0}?", path), { body: changed(before, content), yes: before ? tr("Change") : tr("Make") }))
  if (!yes) return "The person said no: not written."
  try {
    await api().send("/dev/files", { method: "PUT", body: { path, content } })
    return `written: ${path}`
  } catch (e) {
    return `Not written: ${(e as Error).message}`
  }
}

/** What changes, in a few lines: the lines that go and the lines that come. */
function changed(before: string, after: string): string {
  const was = new Set(before.split("\n"))
  const now = new Set(after.split("\n"))
  const out = [...before.split("\n").filter((l) => !now.has(l)).map((l) => `- ${l}`), ...after.split("\n").filter((l) => !was.has(l)).map((l) => `+ ${l}`)]
  return out.length > 24 ? [...out.slice(0, 24), tr("… and {0} lines more", String(out.length - 24))].join("\n") : out.join("\n")
}

/** Each component's stories drawn, or one component's: what failed, with why. */
async function runTests(name?: string): Promise<string> {
  const names = name ? [name] : Object.keys(all)
  const failed: string[] = []
  let ran = 0
  for (const n of names) {
    if (!all[n]) return `no component ${n}`
    for (const r of await check(all[n]!)) {
      ran++
      if (r.error) failed.push(`${n} / ${r.story}: ${String((r.error as Error)?.message ?? r.error)}`)
    }
  }
  return failed.length ? `${failed.length} of ${ran} failed:\n${failed.join("\n")}` : `${ran} passed`
}

/** What an agent may do in the Storyboard: see its components, open one, read its source, review its design, work its frames. */
export const tools: Tool[] = [
  { name: "read_file", description: "A file of the app's: a component (components/…) or a story file (….stories.tsx). Only while developing.", input: obj({ path: str("As the app has it: components/rating.tsx") }, ["path"]), run: async (i: { path: string }) => (await readFile(i.path)) || "no such file" },
  { name: "write_file", description: "Make or replace a component (components/…) or a story file (….stories.tsx) of the app's: checked against the kit's rules and compiled first, then the person says yes. A story file in Component Story Format shows under Custom.", input: obj({ path: str("components/rating.tsx"), content: str("The whole file") }, ["path", "content"]), run: (i: { path: string; content: string }) => writeFile(i.path, i.content) },
  { name: "edit_file", description: "Change part of a file: `find` (exactly as it is, once) replaced by `replace`.", input: obj({ path: str("components/rating.tsx"), find: str("The text as it is now"), replace: str("What it becomes") }, ["path", "find", "replace"]), run: async (i: { path: string; find: string; replace: string }) => {
    const text = await readFile(i.path)
    const at = text.indexOf(i.find)
    if (at < 0) return "not found: read_file first and copy the text exactly"
    if (text.indexOf(i.find, at + 1) >= 0) return "found more than once: give more of the text around it"
    return writeFile(i.path, text.slice(0, at) + i.replace + text.slice(at + i.find.length))
  } },
  { name: "run_tests", description: "Draw each story of one component (or of all) and say which throw.", input: obj({ name: str("A component's name; all of them if left out") }), run: (i: { name?: string }) => runTests(i.name) },
  { name: "list_components", description: "Every component in the Storyboard (the kit's and the app's own) with its stories.", input: obj(), run: () => JSON.stringify(Object.entries(all).map(([name, s]) => ({ name, custom: !!custom[name], stories: Object.keys(s) })), null, 1) },
  { name: "open_component", description: "Show a component in the Storyboard: docs, playground, source, design or tests.", input: obj({ name: str("The component's name"), mode: str("docs | playground | source | design | tests") }, ["name"]), run: (i: { name: string; mode?: string }) => (all[i.name] ? (go("storyboard", i.name, i.mode ?? "playground"), `opened ${i.name}`) : `no component ${i.name}`) },
  { name: "read_source", description: "A component's stories, as written.", input: obj({ name: str("The component's name") }, ["name"]), run: async (i: { name: string }) => (await sourceOf(i.name)) || "no source" },
  { name: "review_design", description: "designer-eye on what the Playground draws, in every frame: a score out of 100 per size and what a designer would change (must, should, could).", input: obj(), run: () => reviewText() },
  { name: "list_frames", description: "The board's frames: id, device name, x, y, w, h and settings.", input: obj(), run: () => JSON.stringify(savedFrames.peek(), null, 1) },
  { name: "list_devices", description: "The named devices a frame can be, with their sizes.", input: obj(), run: () => JSON.stringify(listOf(devices.peek()), null, 1) },
  { name: "add_frame", description: "Add a frame to the board: a device by name, or a size.", input: obj({ name: str("A device's name, or a label"), w: num("Width, px"), h: num("Height, px"), x: num("Left"), y: num("Top") }), run: (i: { name?: string; w?: number; h?: number; x?: number; y?: number }) => {
    const d = listOf(devices.peek()).find((x) => x.name === i.name)
    const id = nextFrameId()
    savedFrames.change([...savedFrames.peek(), { id, name: i.name ?? tr("Custom"), x: i.x ?? 0, y: i.y ?? 0, w: i.w ?? d?.w ?? 1024, h: i.h ?? d?.h ?? 768 }])
    return `frame ${id}`
  } },
  { name: "remove_frame", description: "Take a frame off the board.", input: obj({ id: num("The frame's id") }, ["id"]), run: (i: { id: number }) => (savedFrames.change(savedFrames.peek().filter((f) => f.id !== i.id)), boardSelected.set(new Set()), "removed") },
  { name: "set_frame", description: "A frame's place, size or settings: theme (light, dark, none), still, network (fast3g, slow3g, none), debug tools.", input: obj({ id: num("The frame's id"), x: num("Left"), y: num("Top"), w: num("Width"), h: num("Height"), theme: str("light | dark | none"), still: { type: "boolean" }, network: str("fast3g | slow3g | none"), debug: { type: "array", items: { type: "string" } } }, ["id"]), run: (i: Record<string, any>) => {
    const to: Record<string, unknown> = {}
    for (const k of ["x", "y", "w", "h", "still", "debug"]) if (i[k] !== undefined) to[k] = i[k]
    if (i.theme !== undefined) to.theme = i.theme === "none" ? undefined : i.theme
    if (i.network !== undefined) to.network = i.network === "none" ? undefined : i.network
    savedFrames.change(savedFrames.peek().map((f) => (f.id === i.id ? { ...f, ...to } : f)))
    return "set"
  } },
  ...handTools(),
]
// A person's hands (press, type, look…) work the board's frames while it shows.
useFrames(() => [...document.querySelectorAll<HTMLIFrameElement>("[data-board] iframe")].map((iframe, id) => ({ id, iframe })))
