/** Hawkeye's Code and Data: the code that draws what is targeted, and the data it shows, by who owns it. */
import * as React from "react"
import { useSignal } from "@sluurp/react"
import { cn } from "cn"

import { CodeView } from "@/components/sluurp/code-view"
import { tr } from "@/i18n"
import {
  callSpan, dataOf, definition, fileOf, frames, levels, opened, page, picked, readSource, shown, showUses, tab, unindented, wholeFile,
  type Found, type Part, type Source,
} from "./engine"

/** The code that draws a part: its lines only, numbered as in the file; or the whole file. A component: where it is written. */
export function CodePane() {
  const [p0] = useSignal(page)
  const [lv] = useSignal(levels)
  const [pk] = useSignal(picked)
  const [whole] = useSignal(wholeFile)
  const [got, setGot] = React.useState<{ src: Source; part: Part; lines?: [number, number] } | null>(null)
  React.useEffect(() => {
    // Nothing targeted: the page's file; for an app rendered from its index.html, the file of its outermost part (its shell).
    const outer = () => fileOf(frames()[0]?.iframe.contentDocument?.querySelector("[data-src]") ?? null)
    const file = p0 && /\.html$/.test(p0.file) ? outer() || p0.file : p0?.file
    const p = shown() ?? (file ? { file, at: -1, name: "" } : null)
    if (!p) return setGot(null)
    let gone = false
    // Its definition, where it can be found (written in another file, or the one that uses it); else the lines that use it.
    const defFile = p.def ?? (/^[A-Z]/.test(p.name) ? p.file : undefined)
    void (async () => {
      const src = defFile ? await readSource(defFile) : null
      const lines = src && definition(src.source, p.name)
      if (gone) return
      if (src && lines) return setGot({ src, part: p, lines })
      const own = await readSource(p.file)
      if (!gone) setGot(own ? { src: own, part: p } : null)
    })()
    return () => void (gone = true)
  }, [p0, lv, pk])
  /** The part's lines in its file (1-based, both ends in), when it has its own. */
  const range = React.useMemo((): [number, number] | null => {
    if (!got) return null
    if (got.lines) return got.lines
    const text = got.src.source
    const lineAt = (bytes: number) => new TextDecoder().decode(new TextEncoder().encode(text).slice(0, bytes)).split("\n").length
    const span = got.src.spans.find(([s]) => s === got.part.at) ?? callSpan(text, got.part.at)
    return span ? [lineAt(span[0]), lineAt(span[1])] : null
  }, [got])
  const view = !got
    ? null
    : !range || whole
      ? { code: got.src.source, numbers: [] as number[], line: range?.[0] ?? 0 }
      : { code: unindented(got.src.source.split("\n").slice(range[0] - 1, range[1])), numbers: Array.from({ length: range[1] - range[0] + 1 }, (_, i) => range[0] + i), line: 1 }
  // The file's name shows all of it; its lines, only them.
  const place = "rounded px-1 font-mono hover:bg-accent hover:text-foreground"
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-w-0 items-center border-b px-2 py-1.5 text-xs text-muted-foreground">
        {got && (
          <>
            <button type="button" className={cn(place, "min-w-0 truncate", (whole || !range) && "text-foreground")} onClick={() => wholeFile.set(true)}>{got.src.file}</button>
            {range && <button type="button" className={cn(place, "shrink-0", !whole && "text-foreground")} onClick={() => wholeFile.set(false)}>{`${range[0]}–${range[1]}`}</button>}
          </>
        )}
      </div>
      {view ? (
        <CodeView code={view.code} lineNumbers={view.numbers} line={view.line} className="min-h-0 flex-1 text-xs [--code-py:0.5rem]" />
      ) : (
        <p className="px-3 py-2 text-xs text-muted-foreground">{tr("Target a part of the page to see the code that draws it.")}</p>
      )}
    </div>
  )
}

/** What a part shows, by who owns it: the address, what the server said, what its components keep; read again as the page reads more. */
export function DataPane() {
  const [lv] = useSignal(levels)
  const [pk] = useSignal(picked)
  const [t] = useSignal(tab)
  const [found, setFound] = React.useState<Found[]>([])
  const [, setOpenings] = React.useState(0)
  React.useEffect(() => {
    let last = ""
    const read = () => {
      const now = dataOf()
      const said = JSON.stringify(now)
      if (said !== last) (last = said), setFound(now)
    }
    const soon = setTimeout(read, 50)
    const every = setInterval(read, 1500)
    return () => (clearTimeout(soon), clearInterval(every))
  }, [lv, pk, t])
  if (!found.length) return <p className="px-3 py-2 text-xs text-muted-foreground">{tr("The page has read nothing yet.")}</p>
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {found.map((f, i) => (
        <React.Fragment key={`${f.layer}|${f.source}|${f.where}`}>
          {f.layer && f.layer !== found[i - 1]?.layer && (
            <p className="flex h-6 items-center border-b bg-muted/30 px-3 text-[10px] font-medium tracking-wide text-muted-foreground uppercase select-none">{tr(f.layer)}</p>
          )}
          <details
            className="group border-b"
            open={opened.has(f.where)}
            onToggle={(e) => {
              if (e.currentTarget.open) opened.add(f.where)
              else opened.delete(f.where)
              setOpenings((n) => n + 1)
            }}
            onPointerEnter={() => showUses(f)}
            onPointerLeave={() => showUses(null)}
          >
            <summary className="grid h-8 cursor-default grid-cols-[minmax(8rem,14rem)_1fr] items-center gap-3 px-3 text-xs select-none hover:bg-muted/40">
              <span className="flex min-w-0 items-center gap-2">
                <span className="rounded bg-muted px-1 text-[10px] leading-4 font-medium text-muted-foreground">{f.source}</span>
                <span className="truncate">{f.where.replace(/^\/api\/collections\/([^/]+)\/records.*/, "$1")}</span>
              </span>
              <span className="truncate font-mono text-[11px] text-muted-foreground">
                {Array.isArray(f.data) ? tr("{0} records", String(f.data.length)) + (f.waiting ? ` · ${tr("on its way")}` : "") : JSON.stringify(f.data)}
              </span>
            </summary>
            {opened.has(f.where) && <CodeView code={JSON.stringify(f.data, null, 2)} className="max-h-72 border-t text-[11px] [--code-py:0.375rem]" />}
          </details>
        </React.Fragment>
      ))}
    </div>
  )
}
