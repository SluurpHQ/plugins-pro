/**
 * Hawkeye's Source: the app's files as a tree, the ones opened as tabs, and the one in front edited in place. Each
 * change is saved as it is typed (a moment after the last key), and hot reload redraws the page above from it, so
 * the page and its code are worked on side by side.
 */
import * as React from "react"
import { ChevronRightIcon, XIcon } from "lucide-react"
import { cn } from "cn"

import { Input } from "@/components/ui/input"
import { CodeView } from "@/components/sluurp/code-view"
import { api } from "@/session"
import { tr } from "@/i18n"

const headers = (): Record<string, string> => ({ Authorization: (api() as any).authStore?.token ?? "" })

/** A folder of the tree: its own folders and files, by name. */
interface Folder { folders: Map<string, Folder>; files: string[] }

const treeOf = (paths: string[]): Folder => {
  const root: Folder = { folders: new Map(), files: [] }
  for (const path of paths) {
    let at = root
    for (const part of path.split("/").slice(0, -1)) {
      if (!at.folders.has(part)) at.folders.set(part, { folders: new Map(), files: [] })
      at = at.folders.get(part)!
    }
    at.files.push(path)
  }
  return root
}

/** A tab's name: the file's, with its folder when another open file has the same name. */
const tabName = (file: string, all: string[]) => {
  const name = file.split("/").at(-1)!
  return all.some((f) => f !== file && f.split("/").at(-1) === name) ? file.split("/").slice(-2).join("/") : name
}

type Opened = { text: string; state: "" | "loading" | "saving" | "saved" | string }

export function SourcePane({ follow }: { follow?: string }) {
  const [files, setFiles] = React.useState<string[]>([])
  const [filter, setFilter] = React.useState("")
  const [closed, setClosed] = React.useState<Set<string>>(new Set())
  const [tabs, setTabs] = React.useState<string[]>([])
  const [active, setActive] = React.useState<string | null>(null)
  const [opened, setOpened] = React.useState<Record<string, Opened>>({})
  const timers = React.useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const setOne = (file: string, to: Partial<Opened>) => setOpened((all) => ({ ...all, [file]: { ...(all[file] ?? { text: "", state: "" }), ...to } }))

  React.useEffect(() => {
    fetch("/_/design-files", { headers: headers() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setFiles(d.files ?? []))
      .catch(() => {})
  }, [])
  const open = React.useCallback((file: string) => {
    setOpened((all) => {
      if (all[file]) return all
      fetch(`/_/design-source?file=${encodeURIComponent(file)}`, { headers: headers() })
        .then((r) => (r.ok ? r.json() : Promise.reject(r.statusText)))
        .then((d) => setOne(file, { text: d.source ?? "", state: "" }))
        .catch((e) => setOne(file, { state: String(e) }))
      return { ...all, [file]: { text: "", state: "loading" } }
    })
    setTabs((t) => (t.includes(file) ? t : [...t, file]))
    setActive(file)
  }, [])
  const close = (file: string) => {
    const left = tabs.filter((f) => f !== file)
    setTabs(left)
    if (active === file) setActive(left.at(-1) ?? null)
  }
  // Saved a moment after the last key: hot reload draws the page from it.
  const save = (file: string, source: string) => {
    setOne(file, { text: source })
    clearTimeout(timers.current.get(file))
    timers.current.set(file, setTimeout(() => {
      setOne(file, { state: "saving" })
      fetch("/_/design-source", { method: "PUT", headers: { ...headers(), "content-type": "application/json" }, body: JSON.stringify({ file, source }) })
        .then(async (r) => setOne(file, { state: r.ok ? "saved" : await r.text() }))
        .catch((e) => setOne(file, { state: String(e) }))
    }, 500))
  }
  // The page's file, or the targeted part's, brought to the front as it changes.
  React.useEffect(() => void (follow && open(follow.replace(/^\//, ""))), [follow, open])

  const q = filter.trim().toLowerCase()
  const shown = q ? files.filter((f) => f.toLowerCase().includes(q)) : files
  const row = "flex h-7 w-full min-w-0 items-center gap-1.5 rounded px-1.5 text-left text-xs outline-none hover:bg-accent focus-visible:bg-accent"
  const drawFolder = (folder: Folder, path: string, depth: number): React.ReactNode[] => [
    ...[...folder.folders.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, sub]) => {
      const here = path ? `${path}/${name}` : name
      const isOpen = !!filter || !closed.has(here)
      return (
        <div key={here} role="treeitem" aria-expanded={isOpen}>
          <button type="button" className={row} style={{ paddingLeft: `${0.375 + depth * 0.75}rem` }} onClick={() => {
            const next = new Set(closed)
            if (!next.delete(here)) next.add(here)
            setClosed(next)
          }}>
            <ChevronRightIcon className={cn("size-3.5 shrink-0 transition-transform duration-150", isOpen && "rotate-90")} />
            <span className="truncate">{name}</span>
          </button>
          {isOpen && <div role="group">{drawFolder(sub, here, depth + 1)}</div>}
        </div>
      )
    }),
    ...folder.files.map((file) => (
      <button key={file} type="button" role="treeitem" aria-current={active === file ? "true" : undefined} className={cn(row, active === file && "bg-accent font-medium")} style={{ paddingLeft: `${1.25 + depth * 0.75}rem` }} onClick={() => open(file)}>
        <span className="truncate">{file.split("/").at(-1)}</span>
      </button>
    )),
  ]
  const state = active ? opened[active]?.state : ""
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-56 shrink-0 flex-col border-r max-sm:hidden">
        <div className="p-1.5"><Input type="search" className="h-7 text-xs" placeholder={tr("Find a file")} aria-label={tr("Find a file")} value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
        <div role="tree" aria-label={tr("Files")} className="min-h-0 flex-1 overflow-auto px-1 pb-2">{drawFolder(treeOf(shown), "", 0)}</div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div role="tablist" aria-label={tr("Open files")} className="flex h-8 shrink-0 items-stretch overflow-x-auto border-b">
          {tabs.map((file) => (
            <div key={file} className={cn("group flex shrink-0 items-center gap-1 border-r pr-1 pl-3 text-xs", active === file ? "bg-background text-foreground" : "text-muted-foreground")}>
              <button type="button" role="tab" aria-selected={active === file} className="outline-none" onClick={() => setActive(file)}>{tabName(file, tabs)}</button>
              <button type="button" aria-label={tr("Close {0}", file)} className="grid size-5 place-items-center rounded opacity-60 hover:bg-accent hover:opacity-100" onClick={() => close(file)}><XIcon className="size-3" /></button>
            </div>
          ))}
        </div>
        {active && opened[active] ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center justify-between border-b px-3 py-1 text-xs text-muted-foreground">
              <span className="truncate font-mono">{active}</span>
              <span role="status">{state === "saving" ? tr("Saving…") : state === "saved" ? tr("Saved") : state === "loading" ? tr("Opening…") : state ? `${tr("Not saved")}: ${state}` : ""}</span>
            </div>
            <CodeView editable code={opened[active]!.text} onChange={(v: string) => save(active, v)} className="min-h-0 flex-1 text-xs [--code-py:0.5rem]" />
          </div>
        ) : (
          <p className="p-4 text-xs text-muted-foreground">{tr("Open a file from the tree, or target a part of the page.")}</p>
        )}
      </div>
    </div>
  )
}
