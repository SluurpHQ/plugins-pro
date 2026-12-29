// Licences in the admin: what was issued (search, copy a key, revoke), the products licences are for, issuing one,
// and the signing key, made here in the browser and kept encrypted in the server's environment.
import * as React from "react"
import { CopyIcon, KeyRoundIcon, PlusIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { Tip } from "@/components/sluurp/tip"
import { HeaderSlot } from "@/header-slot"
import { api, complain, notify } from "@/session"
import { ask } from "@/shell/ask"
import { EditSheet, Labelled, Page } from "@/screens/parts"
import { tr } from "@/i18n"
import { where } from "@/route"

export const title = "Licences"
export const icon = KeyRoundIcon

type Row = Record<string, any>
type State = { manage: boolean; publicKey: string; products: Row[] }

const send = (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") => api().send(`/licenses${path}`, body === undefined ? { method } : { method, body })
const when = (at: string) => (at ? new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "")
const copy = async (text: string, what: string) => {
  await navigator.clipboard.writeText(text)
  notify(tr("Copied {0}", what))
}
const json = (text: string, wrong: string) => {
  try {
    return JSON.parse(text || "{}")
  } catch {
    throw new Error(wrong)
  }
}
/** The public key as the 32 bytes Sluurp's src/license.rs lists in SIGNING_KEYS. */
const asBytes = (x: string) => [...Uint8Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((x.length + 3) % 4)), (c) => c.charCodeAt(0))].join(", ")

export default function Licences() {
  const [tab, setTab] = React.useState("licences")
  const [state, setState] = React.useState<State>({ manage: false, publicKey: "", products: [] })
  const [list, setList] = React.useState<{ items: Row[]; total: number }>({ items: [], total: 0 })
  // A link to one owner's licences (`#/licenses/<email>`, from the Store's Owners) opens with them found.
  const [query, setQuery] = React.useState(() => (where.peek().id === "licenses" ? where.peek().detail ?? "" : ""))
  const [product, setProduct] = React.useState("")
  const [sheet, setSheet] = React.useState<null | { kind: "issue" } | { kind: "product"; p: Row | null } | { kind: "import" }>(null)

  const loadState = React.useCallback(() => send("/").then(setState, complain), [])
  const loadList = React.useCallback(() => {
    const qs = new URLSearchParams({ ...(query ? { q: query } : {}), ...(product ? { product } : {}) })
    return send(`/licences?${qs}`).then(setList, complain)
  }, [query, product])
  React.useEffect(() => void loadState(), [loadState])
  React.useEffect(() => void loadList(), [loadList])

  const revoke = async (l: Row) => {
    // (what is being revoked, named: whose, which product, and which computer or how many)
    const who = [l.licensee || l.email, l.email && l.email !== l.licensee ? `(${l.email})` : ""].filter(Boolean).join(" ") || tr("No licensee")
    const computers = list.items.filter((a) => a.of === l.id && !a.revoked).length
    const asked = l.of
      ? await ask(tr("Revoke {0} on {1}?", productName(l.product), l.host || l.bound), { body: tr("{0}'s {1} licence stops working on {2} and its seat is free again. The key can activate it again.", who, productName(l.product), l.host || l.bound), yes: tr("Revoke"), danger: true })
      : await ask(tr("Revoke {0}'s {1} licence?", who, productName(l.product)), {
          body: computers
            ? tr("Issued {0}. It stops working on its {1} computer(s) and anywhere else the software checks the revoked list.", when(l.created), computers)
            : tr("Issued {0}. It stops working wherever the software checks the revoked list.", when(l.created)),
          yes: tr("Revoke"), danger: true,
        })
    if (!asked) return
    await send("/revoke", { id: l.id }).catch(complain)
    await loadList()
  }
  const unrevokeOne = async (l: Row) => {
    const who = l.licensee || l.email || tr("No licensee")
    const asked = await ask(l.of ? tr("Un-revoke {0} on {1}?", productName(l.product), l.host || l.bound) : tr("Un-revoke {0}'s {1} licence?", who, productName(l.product)), {
      body: (l.of ? tr("It works on that computer again, if its licence has a seat free.") : tr("It works again, with the computers revoked along with it, as many as its seats allow."))
        + " " + tr("A computer that already noticed the revoke needs the key pasted again."),
      yes: tr("Un-revoke"),
    })
    if (!asked) return
    await send("/unrevoke", { id: l.id }).catch(complain)
    await loadList()
  }
  /** A new signing key, made here: the private half saved encrypted in the server's environment, never shown. */
  const makeKey = async () => {
    if (state.publicKey && !(await ask(tr("Make a new signing key?"), { body: tr("Licences signed with the old key stop verifying unless your software keeps trusting its public key."), yes: tr("Make a new key"), danger: true }))) return
    try {
      const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair
      const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey)
      await api().send("/admin/environment", { method: "PUT", body: { name: "LICENSES_SIGNING_KEY", value: `${jwk.d}.${jwk.x}`, secret: true } })
      notify(tr("The signing key is kept encrypted in the environment"))
      await loadState()
    } catch (e) {
      complain(e)
    }
  }
  const productName = (slug: string) => state.products.find((p) => p.slug === slug)?.name ?? slug
  // One row per key, its computers (activations) under it; an activation whose key isn't listed here stands alone.
  const listed = new Set(list.items.filter((l) => !l.of).map((l) => l.id))
  const made = new Map<string, Row[]>()
  for (const a of list.items) if (a.of && listed.has(a.of)) made.set(a.of, [...(made.get(a.of) ?? []), a])
  const tops = list.items.filter((l) => !l.of || !listed.has(l.of))

  return (
    <Page>
      <HeaderSlot>
        {tab === "licences" ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => setSheet({ kind: "import" })}>{tr("Import")}</Button>
            <Button size="sm" disabled={!state.publicKey || !state.products.length} onClick={() => setSheet({ kind: "issue" })}>
              <PlusIcon data-icon="inline-start" />
              {tr("Issue")}
            </Button>
          </>
        ) : tab === "products" ? (
          <Button size="sm" onClick={() => setSheet({ kind: "product", p: null })}>
            <PlusIcon data-icon="inline-start" />
            {tr("New product")}
          </Button>
        ) : null}
      </HeaderSlot>
      <Tabs value={tab} onValueChange={(v) => setTab(v as string)}>
        <TabsList>
          <TabsTrigger value="licences">{tr("Licences")}</TabsTrigger>
          <TabsTrigger value="products">{tr("Products")}</TabsTrigger>
          <TabsTrigger value="key">{tr("Signing key")}</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === "licences" && (
        <div className="grid gap-2 md:gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input type="search" className="h-8 w-full sm:w-64" placeholder={tr("Search")} aria-label={tr("Search")} value={query} onChange={(e) => setQuery(e.target.value)} />
            <Select value={product} onValueChange={(v) => setProduct((v as string) ?? "")} items={[{ value: "", label: tr("Every product") }, ...state.products.map((p) => ({ value: p.slug, label: p.name }))]}>
              <SelectTrigger className="w-44" aria-label={tr("Product")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent><SelectGroup>
                <SelectItem value="">{tr("Every product")}</SelectItem>
                {state.products.map((p) => <SelectItem key={p.slug} value={p.slug}>{p.name}</SelectItem>)}
              </SelectGroup></SelectContent>
            </Select>
            <span className="ml-auto text-sm text-muted-foreground tabular-nums">{tr("{0} licences", list.total)}</span>
          </div>
          {list.items.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>{query || product ? tr("No licences found") : tr("No licences yet")}</EmptyTitle>
                <EmptyDescription>
                  {query || product ? tr("None matches what you searched for. Its licence may be under another email or name.") : tr("Issue one, or import the ledger you kept before.")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tr("Licensee")}</TableHead>
                    <TableHead>{tr("Product")}</TableHead>
                    <TableHead className="max-md:hidden">{tr("Bound to")}</TableHead>
                    <TableHead className="max-sm:hidden">{tr("Issued")}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tops.map((l) => {
                    const computers = made.get(l.id) ?? []
                    const seats = Math.max(1, Math.floor(Number(l.details?.seats) || 1))
                    const live = computers.filter((a) => !a.revoked).length
                    const actions = (r: Row) => (
                      <div className="flex items-center justify-end gap-1">
                        {r.revoked && <Badge variant="destructive">{tr("Revoked")}</Badge>}
                        <Tip label={tr("Copy the key")}>
                          <Button variant="ghost" size="icon-sm" aria-label={tr("Copy the key")} onClick={() => copy(r.key, tr("the key"))}>
                            <CopyIcon />
                          </Button>
                        </Tip>
                        {r.revoked
                          ? <Button variant="ghost" size="sm" onClick={() => unrevokeOne(r)}>{tr("Un-revoke")}</Button>
                          : <Button variant="ghost" size="sm" onClick={() => revoke(r)}>{tr("Revoke")}</Button>}
                      </div>
                    )
                    return (
                      <React.Fragment key={l.id}>
                        <TableRow>
                          <TableCell>
                            <div className="font-medium">{l.licensee || "—"}</div>
                            <div className="text-xs text-muted-foreground">{l.email}</div>
                          </TableCell>
                          <TableCell>
                            {productName(l.product)}
                            {l.of ? <Badge variant="outline" className="ml-2">{tr("activation")}</Badge>
                              : computers.length ? <Badge variant="secondary" className="ml-2 tabular-nums">{tr("{0} of {1} computers", live, seats)}</Badge> : null}
                            {l.origin && <div className="text-xs text-muted-foreground">{l.origin}</div>}
                          </TableCell>
                          <TableCell className="font-mono text-xs max-md:hidden">{l.bound || "—"}</TableCell>
                          <TableCell className="max-sm:hidden">{when(l.created)}</TableCell>
                          <TableCell>{actions(l)}</TableCell>
                        </TableRow>
                        {computers.map((a) => (   /* its computers, indented under it: each one's own Revoke frees its seat */
                          <TableRow key={a.id} className="bg-muted/30">
                            <TableCell className="pl-8">
                              <div className="text-sm">{a.host || tr("A computer")}</div>
                            </TableCell>
                            <TableCell><Badge variant="outline">{tr("activation")}</Badge></TableCell>
                            <TableCell className="font-mono text-xs max-md:hidden">{a.bound || "—"}</TableCell>
                            <TableCell className="max-sm:hidden">{when(a.created)}</TableCell>
                            <TableCell>{actions(a)}</TableCell>
                          </TableRow>
                        ))}
                      </React.Fragment>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      )}

      {tab === "products" &&
        (state.products.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>{tr("No products yet")}</EmptyTitle>
              <EmptyDescription>{tr("A product is what licences are for: its keys' prefix and what each licence says by default.")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="divide-y rounded-lg border">
            {state.products.map((p) => (
              <li key={p.slug} className="flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{p.name}</div>
                  <div className="font-mono text-xs text-muted-foreground">{p.prefix}{p.activation_prefix ? ` · ${p.activation_prefix}` : ""}</div>
                </div>
                <Button variant="outline" size="sm" onClick={() => setSheet({ kind: "product", p })}>{tr("Edit")}</Button>
              </li>
            ))}
          </ul>
        ))}

      {tab === "key" && (
        <div className="grid max-w-2xl gap-4">
          <p className="text-sm text-muted-foreground">{tr("Licences are signed with this server's own key. The private half is kept encrypted in the environment (LICENSES_SIGNING_KEY) and never shown; your software checks keys with the public half.")}</p>
          {!state.publicKey ? (
            <div><Button onClick={makeKey}>{tr("Make a signing key")}</Button></div>
          ) : (
            <>
              <Labelled label={tr("Public key")}>
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2 py-1.5 text-xs">{state.publicKey}</code>
                  <Tip label={tr("Copy the public key")}>
                    <Button variant="ghost" size="icon-sm" aria-label={tr("Copy the public key")} onClick={() => copy(state.publicKey, tr("the public key"))}>
                      <CopyIcon />
                    </Button>
                  </Tip>
                </div>
              </Labelled>
              <Labelled label={tr("As bytes")} hint={tr("For software that lists trusted keys as bytes, as Sluurp does.")}>
                <code className="block rounded-md border bg-muted/40 px-2 py-1.5 text-xs [overflow-wrap:anywhere]">{asBytes(state.publicKey)}</code>
              </Labelled>
              <div><Button variant="outline" onClick={makeKey}>{tr("Make a new key")}</Button></div>
            </>
          )}
        </div>
      )}

      {sheet?.kind === "issue" && <Issue products={state.products} onClose={() => setSheet(null)} onDone={loadList} />}
      {sheet?.kind === "product" && <ProductSheet p={sheet.p} onClose={() => setSheet(null)} onDone={loadState} />}
      {sheet?.kind === "import" && <ImportSheet onClose={() => setSheet(null)} onDone={() => Promise.all([loadState(), loadList()])} />}
    </Page>
  )
}

/** A licence issued: for a product, to somebody, with the product's own fields over its defaults. */
function Issue({ products, onClose, onDone }: { products: Row[]; onClose: () => void; onDone: () => unknown }) {
  const [f, setF] = React.useState({ product: products[0]?.slug ?? "", licensee: "", email: "", fields: "{}" })
  return (
    <EditSheet
      title={tr("Issue a licence")}
      onClose={onClose}
      onSave={async () => {
        const made = await send("/issue", { product: f.product, licensee: f.licensee, email: f.email, fields: json(f.fields, tr("The fields are not JSON.")) })
        await copy(made.key, tr("the new licence's key"))
        await onDone()
      }}
    >
      <Labelled label={tr("Product")}>
        <Select value={f.product} onValueChange={(v) => setF({ ...f, product: v as string })} items={products.map((p) => ({ value: p.slug, label: p.name }))}>
          <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent><SelectGroup>{products.map((p) => <SelectItem key={p.slug} value={p.slug}>{p.name}</SelectItem>)}</SelectGroup></SelectContent>
        </Select>
      </Labelled>
      <Labelled label={tr("Licensee")} hint={tr("Who the licence is for: a company or a person.")}>
        <Input value={f.licensee} onChange={(e) => setF({ ...f, licensee: e.target.value })} />
      </Labelled>
      <Labelled label={tr("Email")}>
        <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
      </Labelled>
      <Labelled label={tr("Fields")} hint={tr('What this licence says beyond the product\'s defaults, as JSON: {"nodes": 5}.')}>
        <Textarea rows={4} className="font-mono text-xs" value={f.fields} onChange={(e) => setF({ ...f, fields: e.target.value })} />
      </Labelled>
    </EditSheet>
  )
}

/** A product licences are issued for: its prefix, and whether its licences are activated on one server. */
function ProductSheet({ p, onClose, onDone }: { p: Row | null; onClose: () => void; onDone: () => unknown }) {
  const [f, setF] = React.useState({ slug: p?.slug ?? "", name: p?.name ?? "", prefix: p?.prefix ?? "", activation: p?.activation_prefix ?? "", defaults: JSON.stringify(p?.defaults ?? {}, null, 2) })
  return (
    <EditSheet
      title={p ? p.name : tr("New product")}
      onClose={onClose}
      onSave={async () => {
        const defaults = json(f.defaults, tr("The defaults are not JSON."))
        await send(`/products/${encodeURIComponent(f.slug)}`, { name: f.name, prefix: f.prefix, activation_prefix: f.activation, defaults }, "PUT")
        notify(tr("{0} saved", f.name))
        await onDone()
      }}
    >
      <Labelled label={tr("Name")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Labelled>
      <Labelled label={tr("Short name")} hint={tr("Lowercase letters, digits and dashes: acme-pro.")}>
        <Input className="font-mono" disabled={!!p} value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} />
      </Labelled>
      <Labelled label={tr("Key prefix")} hint={tr("What its keys start with, so they are known at a glance: ACME-PRO-.")}>
        <Input className="font-mono uppercase" value={f.prefix} onChange={(e) => setF({ ...f, prefix: e.target.value })} />
      </Labelled>
      <Labelled label={tr("Activation prefix")} hint={tr("Empty when a licence works as issued. Set, a licence is bound to one server by an activation request starting with it.")}>
        <Input className="font-mono uppercase" value={f.activation} onChange={(e) => setF({ ...f, activation: e.target.value })} />
      </Labelled>
      <Labelled label={tr("Defaults")} hint={tr('What every licence for it says unless told otherwise, as JSON: {"kind": "business", "nodes": 3}.')}>
        <Textarea rows={5} className="font-mono text-xs" value={f.defaults} onChange={(e) => setF({ ...f, defaults: e.target.value })} />
      </Labelled>
    </EditSheet>
  )
}

/** The ledger kept by the old licences.py, moved in: every key as it was signed, every revocation. */
function ImportSheet({ onClose, onDone }: { onClose: () => void; onDone: () => unknown }) {
  const [text, setText] = React.useState("")
  return (
    <EditSheet
      title={tr("Import a ledger")}
      onClose={onClose}
      onSave={async () => {
        const out = await send("/import", { ledger: text })
        notify(tr("Imported {0} licences, {1} revocations", out.added, out.revoked))
        await onDone()
      }}
    >
      <Labelled label={tr("Ledger")} hint={tr("ledger.jsonl, one entry a line. Keys already here are skipped.")}>
        <Textarea rows={12} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} />
      </Labelled>
    </EditSheet>
  )
}
