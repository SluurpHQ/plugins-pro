/**
 * Pages: the wiki's pages and folders, managed as pages rather than as the
 * collections they are kept in.
 *
 * A page is its words and a table or two; the tables are still collections,
 * listed below the application's own in the sidebar, for somebody after the
 * rows. Here a page is what a person made — its name, where it is, whether
 * it is published — and a folder is designed: the properties each page in
 * it fills in, and the template its "New" starts from.
 */
import * as React from "react"
import { ChevronDownIcon, ChevronUpIcon, FileTextIcon, FolderIcon, LayoutTemplateIcon, PlusIcon, TableIcon, Trash2Icon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { SearchInput } from "@/components/sluurp/search-input"
import { Tip } from "@/components/sluurp/tip"
import { HeaderSlot } from "@/header-slot"
import { go } from "@/route"
import { api, complain, notify } from "@/session"
import { ask } from "@/shell/ask"
import { EditSheet, Labelled, Page as Screen } from "@/screens/parts"
import { tr } from "@/i18n"

interface Prop {
  name: string
  title?: string
  type: "text" | "number" | "date" | "bool" | "select" | "person" | "formula"
  values?: string[]
  formula?: string
}

interface Page {
  id: string
  name: string
  icon?: string
  description?: string
  parent: string
  kind?: "" | "folder"
  props?: Prop[]
  template?: string
  look?: { template?: boolean }
  tables: { collection: string }[]
  published?: { at: string }
  draft?: boolean
  updated_at: string
}

export const title = "Pages"
export const icon = FileTextIcon

/** What a page is, as an icon with its name on hover: a folder, a template (a blueprint), or a page. */
const KIND = { folder: FolderIcon, template: LayoutTemplateIcon, page: FileTextIcon }
const isTemplate = (p: Page) => !!p.look?.template
function Kind({ p }: { p: Page }) {
  const k = p.kind === "folder" ? "folder" : isTemplate(p) ? "template" : "page"
  const label = k === "folder" ? tr("Folder") : k === "template" ? tr("Template") : tr("Page")
  const Drawn = KIND[k]
  return (
    <Tip label={label}>
      <span className="inline-flex text-muted-foreground" role="img" aria-label={label}>
        <Drawn className="size-5" strokeWidth={1.5} aria-hidden />
      </span>
    </Tip>
  )
}

const TYPES: { value: Prop["type"]; label: () => string }[] = [
  { value: "text", label: () => tr("Text") },
  { value: "number", label: () => tr("Number") },
  { value: "date", label: () => tr("Date") },
  { value: "bool", label: () => tr("Yes or no") },
  { value: "select", label: () => tr("Choice") },
  { value: "person", label: () => tr("Person") },
  { value: "formula", label: () => tr("Formula") },
]

/** A page's mark: its emoji, or a page for one drawn from the app's icon set (`icon:book`). */
const Mark = ({ icon }: { icon?: string }) =>
  icon && !/^(icon|svg):/.test(icon) ? (
    <span className="inline-flex size-5 shrink-0 items-center justify-center text-lg leading-none" aria-hidden="true">{icon}</span>
  ) : (
    <FileTextIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
  )

const when = (at: string) => {
  const d = new Date(at.replace(" ", "T"))
  return Number.isNaN(d.getTime()) ? at : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })
}

/** A property's key, from its title: what a formula names it by. */
const keyOf = (title: string, taken: string[]) => {
  const base = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "prop"
  let key = base
  for (let n = 2; taken.includes(key); n++) key = `${base}_${n}`
  return key
}

export default function Pages() {
  const [pages, setPages] = React.useState<Page[] | null>(null)
  const [query, setQuery] = React.useState("")
  const [shown, setShown] = React.useState("all")
  const [editing, setEditing] = React.useState<Page | null>(null)
  const load = React.useCallback(() => api().send("/pages").then((r: { items: Page[] }) => setPages(r.items), complain), [])
  React.useEffect(() => void load(), [load])

  const q = query.trim().toLowerCase()
  const matching = (pages ?? []).filter(
    (p) =>
      (shown === "all" || (shown === "folders" && p.kind === "folder") || (shown === "templates" && isTemplate(p)) || (shown === "pages" && p.kind !== "folder")) &&
      (!q || `${p.name} ${p.description ?? ""}`.toLowerCase().includes(q)),
  )
  const whereOf = (p: Page) => pages?.find((f) => f.id === p.parent)?.name ?? ""

  return (
    <Screen>
      <HeaderSlot>
        <SearchInput label={tr("Search pages")} className="h-8 w-36 sm:w-56" value={query} onChange={(e) => setQuery(e.target.value)} />
      </HeaderSlot>
      <Tabs value={shown} onValueChange={(v) => setShown(v as string)}>
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value="all">{tr("All")}</TabsTrigger>
          <TabsTrigger value="pages">{tr("Pages")}</TabsTrigger>
          <TabsTrigger value="folders">{tr("Folders")}</TabsTrigger>
          <TabsTrigger value="templates">{tr("Templates")}</TabsTrigger>
        </TabsList>
      </Tabs>
      {pages === null ? (
        <div className="grid gap-2" aria-busy="true">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-10" />)}</div>
      ) : matching.length ? (
        <div className="rounded-lg border">
          <Table className="table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-10"><span className="sr-only">{tr("Kind")}</span></TableHead>
                <TableHead>{tr("Page")}</TableHead>
                <TableHead className="w-40 max-md:hidden">{tr("In")}</TableHead>
                <TableHead className="w-20 max-lg:hidden">{tr("Tables")}</TableHead>
                <TableHead className="w-32">{tr("Status")}</TableHead>
                <TableHead className="w-32 max-lg:hidden">{tr("Changed")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {matching.map((p) => (
                <TableRow key={p.id} onClick={() => setEditing(p)}>
                  <TableCell><Kind p={p} /></TableCell>
                  <TableCell>
                    <div className="flex min-w-0 items-center gap-2">
                      <Mark icon={p.icon} />
                      <span className="grid min-w-0">
                        <strong className="truncate">{p.name || tr("Untitled")}</strong>
                        {p.description && <span className="truncate text-xs text-muted-foreground">{p.description}</span>}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="truncate text-muted-foreground max-md:hidden">{whereOf(p) || "—"}</TableCell>
                  <TableCell className="tabular-nums max-lg:hidden">{p.tables.length}</TableCell>
                  <TableCell>
                    {/* Only what stands out is marked: most pages are never published, and a column of the same badge says nothing. */}
                    {!p.published ? (
                      <span className="text-muted-foreground" aria-label={tr("Not published")}>—</span>
                    ) : p.draft ? (
                      <Badge variant="secondary">{tr("Draft waiting")}</Badge>
                    ) : (
                      <span className="text-sm">{tr("Published")}</span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground max-lg:hidden">{when(p.updated_at)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{pages.length ? tr("Nothing matches") : tr("No pages yet")}</EmptyTitle>
            <EmptyDescription>{tr("Pages are written in the app; here they are named, filed and designed.")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {editing && <PageSheet page={editing} pages={pages ?? []} onClose={() => setEditing(null)} onDone={load} />}
    </Screen>
  )
}

function PageSheet({ page, pages, onClose, onDone }: { page: Page; pages: Page[]; onClose: () => void; onDone: () => unknown }) {
  const folder = page.kind === "folder"
  const drawn = /^(icon|svg):/.test(page.icon ?? "")
  const [f, setF] = React.useState({ name: page.name, icon: page.icon ?? "", description: page.description ?? "", template: isTemplate(page), folderTemplate: page.template ?? "" })
  const [props, setProps] = React.useState<Prop[]>(() => structuredClone(page.props ?? []))
  const remove = async () => {
    if (!(await ask(tr("Delete the page \"{0}\"?", page.name), { body: tr("Its tables and their rows go with it."), yes: tr("Delete"), danger: true }))) return
    try {
      await api().send(`/pages/${page.id}`, { method: "DELETE" })
      notify(tr("Deleted {0}", page.name))
      onClose()
      await onDone()
    } catch (e) {
      complain(e)
    }
  }
  const starts = [
    { value: "", label: tr("A blank page") },
    ...pages.filter((p) => isTemplate(p) && p.id !== page.id).map((p) => ({ value: `page:${p.id}`, label: p.name })),
    ...(page.template && !page.template.startsWith("page:") ? [{ value: page.template, label: page.template }] : []),
  ]
  return (
    <EditSheet
      title={folder ? tr("Folder") : tr("Page")}
      onClose={onClose}
      onRemove={remove}
      removeLabel={tr("Delete")}
      onSave={async () => {
        const body: Record<string, unknown> = { name: f.name, description: f.description, look: { ...(page.look ?? {}), template: f.template } }
        // A drawn icon is kept as it was: this box can only say an emoji.
        if (!drawn) body.icon = f.icon
        if (folder) {
          body.props = props.map((p) => ({ ...p, title: p.title || p.name }))
          body.template = f.folderTemplate
        }
        await api().send(`/pages/${page.id}`, { method: "PATCH", body })
        notify(tr("{0} saved", f.name))
        await onDone()
      }}
    >
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3">
        <Labelled label={tr("Icon")}>
          {drawn ? <div className="flex h-9 items-center"><Mark icon={page.icon} /></div> : <Input className="text-center" value={f.icon} onChange={(e) => setF({ ...f, icon: e.target.value })} />}
        </Labelled>
        <Labelled label={tr("Name")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Labelled>
      </div>
      <Labelled label={tr("Description")}><Textarea className="min-h-16" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Labelled>
      <Label className="flex items-center justify-between gap-4 font-normal">
        <span className="grid gap-0.5">
          <span className="font-medium">{tr("A template")}</span>
          <span className="text-xs text-muted-foreground">{tr("Offered when a page is made: its words, tables and look, without its rows.")}</span>
        </span>
        <Switch checked={f.template} onCheckedChange={(on) => setF({ ...f, template: on })} />
      </Label>
      {folder && (
        <>
          <Labelled label={tr("New pages in it start from")}>
            <Select value={f.folderTemplate} onValueChange={(v) => setF({ ...f, folderTemplate: (v as string) ?? "" })} items={starts}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent><SelectGroup>{starts.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectGroup></SelectContent>
            </Select>
          </Labelled>
          <div className="grid gap-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{tr("Properties")}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => setProps([...props, { name: keyOf(tr("Property"), props.map((p) => p.name)), title: tr("Property"), type: "text" }])}>
                <PlusIcon data-icon="inline-start" />
                {tr("Property")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{tr("Every page in the folder fills these in, under its title; the folder lists its pages by them.")}</p>
            {props.length ? (
              <div className="grid gap-2">{props.map((p, i) => <PropRow key={p.name} prop={p} i={i} props={props} setProps={setProps} />)}</div>
            ) : (
              <p className="text-xs text-muted-foreground">{tr("None yet.")}</p>
            )}
          </div>
        </>
      )}
      {page.tables.length > 0 && (
        <div className="grid gap-2">
          <span className="text-sm font-medium">{tr("Tables")}</span>
          <div className="flex flex-wrap gap-2">
            {page.tables.map((t, i) => (
              <Button key={t.collection} type="button" variant="outline" size="sm" onClick={() => (onClose(), go("collections", t.collection))}>
                <TableIcon data-icon="inline-start" />
                {page.tables.length > 1 ? tr("Table {0}", String(i + 1)) : tr("Its table")}
              </Button>
            ))}
          </div>
        </div>
      )}
    </EditSheet>
  )
}

/**
 * One property, a row: its title, its type, and what the type needs — the
 * choices of a choice, the sum of a formula. Its key is kept as it was
 * made, since pages hold their values by it.
 */
function PropRow({ prop, i, props, setProps }: { prop: Prop; i: number; props: Prop[]; setProps: (p: Prop[]) => void }) {
  const set = (patch: Partial<Prop>) => setProps(props.map((p, at) => (at === i ? { ...p, ...patch } : p)))
  const move = (by: number) => {
    const next = [...props]
    const [it] = next.splice(i, 1)
    next.splice(Math.max(0, Math.min(next.length, i + by)), 0, it!)
    setProps(next)
  }
  const types = TYPES.map((t) => ({ value: t.value, label: t.label() }))
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_9rem_auto] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1fr)_auto]">
      <Input aria-label={tr("Title")} value={prop.title ?? prop.name} onChange={(e) => set({ title: e.target.value })} />
      <Select value={prop.type} onValueChange={(v) => set({ type: v as Prop["type"] })} items={types}>
        <SelectTrigger aria-label={tr("Type")} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent><SelectGroup>{types.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectGroup></SelectContent>
      </Select>
      <div className="col-span-3 row-start-2 sm:col-span-1 sm:row-start-auto">
        {prop.type === "select" || prop.type === "formula" ? (
          <Input
            className={prop.type === "formula" ? "font-mono text-xs" : ""}
            placeholder={prop.type === "formula" ? "price * count" : tr("Choices, by commas")}
            aria-label={prop.type === "formula" ? tr("Formula") : tr("Choices")}
            defaultValue={prop.type === "formula" ? (prop.formula ?? "") : (prop.values ?? []).join(", ")}
            onChange={(e) => set(prop.type === "formula" ? { formula: e.target.value } : { values: e.target.value.split(",").map((v) => v.trim()).filter(Boolean) })}
          />
        ) : (
          <span className="px-1 font-mono text-xs text-muted-foreground">{prop.name}</span>
        )}
      </div>
      <div className="flex items-center">
        <Tip label={tr("Move up")}><Button type="button" variant="ghost" size="icon-sm" aria-label={tr("Move up")} disabled={i === 0} onClick={() => move(-1)}><ChevronUpIcon /></Button></Tip>
        <Tip label={tr("Move down")}><Button type="button" variant="ghost" size="icon-sm" aria-label={tr("Move down")} disabled={i === props.length - 1} onClick={() => move(1)}><ChevronDownIcon /></Button></Tip>
        <Tip label={tr("Remove")}><Button type="button" variant="ghost" size="icon-sm" aria-label={tr("Remove")} onClick={() => setProps(props.filter((_, at) => at !== i))}><Trash2Icon /></Button></Tip>
      </div>
    </div>
  )
}

/** The pages' tables named in the sidebar by their page: `_page_g4h2k…` says nothing, the page's name and icon do. */
export const labels = async () => {
  const { items } = await api().send("/pages")
  const out: Record<string, string> = {}
  for (const page of items as any[]) {
    // An emoji says itself; a drawn icon (`icon:book`, `svg:…`) is the app's to render, and as text it is noise.
    const emoji = page.icon && !/^(icon|svg):/.test(page.icon) ? `${page.icon} ` : ""
    const name = `${emoji}${page.name || tr("Untitled")}`
    out[page.collection] = name
    ;(page.tables ?? []).forEach((t: any, i: number) => (out[t.collection] = `${name} · ${tr("table {0}", String(i + 1))}`))
  }
  return out
}
