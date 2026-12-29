// The store in the admin: products (with editions and add-ons), sellers onboarded with Stripe, sales and the
// platform's fee, who owns what (granted, revoked), one-use discount codes, and the store's settings.
import * as React from "react"
import { CopyIcon, CreditCardIcon, PlusIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { HeaderSlot } from "@/header-slot"
import { Tip } from "@/components/sluurp/tip"
import { api, complain, notify } from "@/session"
import { ask } from "@/shell/ask"
import { EditSheet, Labelled, Page } from "@/screens/parts"
import { tr } from "@/i18n"
import { href } from "@/route"
// A product's picture as the Marketplace draws it: an address, a plugin's own icon (`icon:hawk`), or its first letter.
import { Artwork, setGlyphs } from "@sluurp-plugins/storefront/admin/lib/store.tsx"
import { extensions } from "@/extensions"

export const title = "Store"
export const icon = CreditCardIcon

type Row = Record<string, any>
type Tab = "products" | "sellers" | "sales" | "owners" | "codes" | "settings"
type Data = { products: Row[]; sellers: Row[]; sales: { items: Row[]; total_cents: number; fees_cents: number }; owned: Row[]; codes: Row[]; settings: Row | null }

const money = (cents: number, currency = "usd") => new Intl.NumberFormat(undefined, { style: "currency", currency: currency.toUpperCase() }).format((cents ?? 0) / 100)
const send = (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") => api().send(`/commerce${path}`, body === undefined ? { method } : { method, body })
const day = (at: string) => (at ? new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "")
const copy = async (text: string) => {
  await navigator.clipboard.writeText(text)
  notify(tr("Copied {0}", text))
}
const matches = (q: string, r: Row, ...fields: string[]) => !q.trim() || fields.some((f) => String(r[f] ?? "").toLowerCase().includes(q.trim().toLowerCase()))

function Nothing({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {children && <EmptyDescription>{children}</EmptyDescription>}
      </EmptyHeader>
    </Empty>
  )
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Label className="flex items-center gap-2 font-normal">
      <Switch checked={checked} onCheckedChange={onChange} />
      {label}
    </Label>
  )
}

/** A tab's rows as a table: each heading a label, or a label and its classes (a column hidden on small screens). */
function List({ head, children }: { head: (string | [string, string])[]; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            {head.map((h, i) => (typeof h === "string" ? <TableHead key={i}>{h}</TableHead> : <TableHead key={i} className={h[1]}>{h[0]}</TableHead>))}
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </div>
  )
}

/** What opens a row's sheet: its name, a button. */
const Opens = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => (
  <button type="button" onClick={onClick} className="flex min-w-0 items-center gap-2.5 rounded-md text-left outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">{children}</button>
)

const Dash = () => <span className="text-muted-foreground">—</span>

/** Text cut with an ellipsis at the width its classes give, read whole in its tip. */
/** An owner as a sentence names it: `install:5c09d582…`, its kind and enough of its id to tell it apart. */
const ownerShort = (owner: string) => owner.replace(/^(\w+:)(.{8}).{4,}$/, "$1$2…")
const Cut = ({ className, children }: { className: string; children: string }) => (
  <Tip label={children}><span className={`block truncate ${className}`}>{children}</span></Tip>
)

export default function Store() {
  const [tab, setTab] = React.useState<Tab>("products")
  const [query, setQuery] = React.useState("")
  const [d, setD] = React.useState<Data>({ products: [], sellers: [], sales: { items: [], total_cents: 0, fees_cents: 0 }, owned: [], codes: [], settings: null })
  const [sheet, setSheet] = React.useState<null | { kind: "product"; p: Row | null } | { kind: "seller"; s: Row | null } | { kind: "grant" } | { kind: "codes" }>(null)

  const load = React.useCallback(async () => {
    try {
      const [p, s, sa, e, c, st] = await Promise.all([send("/products?all=1"), send("/sellers"), send("/sales"), send("/entitlements"), send("/codes"), send("/")])
      setD({ products: p.items, sellers: s.items, sales: sa, owned: e.items, codes: c.items, settings: st.settings })
    } catch (err) {
      complain(err)
    }
  }, [])
  React.useEffect(() => void load(), [load])
  React.useEffect(() => void setGlyphs(Object.fromEntries(extensions.peek().flatMap((e) => (e.module.icon ? [[e.plugin ?? e.name, e.module.icon]] : [])))), [])

  const revoke = async (e: Row) => {
    if (!(await ask(tr("Take {0} back from {1}?", e.title, e.email || ownerShort(e.owner)), { yes: tr("Take back"), danger: true }))) return
    await send(`/entitlements/${e.id}`, undefined, "DELETE").catch(complain)
    await load()
  }
  const voidCode = async (c: Row) => {
    if (!(await ask(tr("Void {0}?", c.code), { body: tr("Nobody can use it after this."), yes: tr("Void"), danger: true }))) return
    await send(`/codes/${c.id}/void`, {}).catch(complain)
    await load()
  }
  const currency = d.settings?.currency
  // A product that sells a licence: its owners' licences are on the Licences screen, when that plugin is here.
  const licensed = new Set(d.products.filter((p) => p.licence).map((p) => p.id))
  const licences = extensions.peek().some((e: any) => (e.plugin ?? e.name) === "licenses")

  return (
    <Page>
      <HeaderSlot>
        {tab === "products" ? (
          <>
            <Button size="sm" onClick={() => setSheet({ kind: "product", p: null })}><PlusIcon data-icon="inline-start" />{tr("New product")}</Button>
          </>
        ) : tab === "sellers" ? (
          <Button size="sm" onClick={() => setSheet({ kind: "seller", s: null })}><PlusIcon data-icon="inline-start" />{tr("New seller")}</Button>
        ) : tab === "owners" ? (
          <Button size="sm" onClick={() => setSheet({ kind: "grant" })}><PlusIcon data-icon="inline-start" />{tr("Give a product")}</Button>
        ) : tab === "codes" ? (
          <Button size="sm" onClick={() => setSheet({ kind: "codes" })}><PlusIcon data-icon="inline-start" />{tr("New codes")}</Button>
        ) : null}
      </HeaderSlot>
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="max-w-full">
          <TabsList className="h-auto max-w-full flex-wrap">
            <TabsTrigger value="products">{tr("Products")}</TabsTrigger>
            <TabsTrigger value="sellers">{tr("Sellers")}</TabsTrigger>
            <TabsTrigger value="sales">{tr("Sales")}</TabsTrigger>
            <TabsTrigger value="owners">{tr("Owners")}</TabsTrigger>
            <TabsTrigger value="codes">{tr("Codes")}</TabsTrigger>
            <TabsTrigger value="settings">{tr("Settings")}</TabsTrigger>
          </TabsList>
        </Tabs>
        {tab !== "settings" && <Input type="search" className="h-8 w-full sm:ml-auto sm:w-56" placeholder={tr("Search")} aria-label={tr("Search")} value={query} onChange={(e) => setQuery(e.target.value)} />}
      </div>

      {tab === "products" &&
        (d.products.length ? (
          <List head={[tr("Product"), [tr("Seller"), "max-md:hidden"], [tr("Included with"), "max-sm:hidden"], [tr("Price"), "text-right"]]}>
            {d.products.filter((p) => matches(query, p, "title", "slug", "kind", "category")).map((p) => (
              <TableRow key={p.id}>
                <TableCell>
                  <Opens onClick={async () => setSheet({ kind: "product", p: await send(`/products/${p.id}`) })}>
                    <Artwork item={{ id: p.id, name: p.title, icon: p.icon }} className="size-8 rounded-md" />
                    <span className="grid min-w-0">
                      <strong className="truncate font-medium">{p.title}</strong>
                      <span className="truncate text-xs text-muted-foreground">{[p.kind, p.category].filter(Boolean).join(" · ")}</span>
                    </span>
                  </Opens>
                </TableCell>
                <TableCell className="max-md:hidden">{p.seller?.name || <Dash />}</TableCell>
                <TableCell className="max-sm:hidden">{p.included_with ? <Badge variant="outline">{p.included_with}</Badge> : <Dash />}</TableCell>
                <TableCell className="text-right tabular-nums">{p.price_cents ? money(p.price_cents, p.currency) : tr("Free")}</TableCell>
              </TableRow>
            ))}
          </List>
        ) : (
          <Nothing title={tr("No products yet")}>{tr("Add what you sell: an e-book, a course, a template, a plugin.")}</Nothing>
        ))}

      {tab === "sellers" &&
        (d.sellers.length ? (
          <List head={[tr("Seller"), [tr("Email or handle"), "max-sm:hidden"], tr("Payouts")]}>
            {d.sellers.filter((s) => matches(query, s, "name", "email", "handle")).map((s) => (
              <TableRow key={s.id}>
                <TableCell>
                  <Opens onClick={() => setSheet({ kind: "seller", s })}>
                    <strong className="truncate font-medium">{s.name}</strong>
                    {s.platform && <Badge variant="secondary">{tr("Platform")}</Badge>}
                  </Opens>
                </TableCell>
                <TableCell className="max-sm:hidden">{s.email || s.handle || <Dash />}</TableCell>
                <TableCell>
                  <Badge variant={s.ready || s.platform ? "outline" : "secondary"}>{s.platform ? tr("No fee") : s.ready ? tr("Paid out") : tr("Payouts not set up")}</Badge>
                </TableCell>
              </TableRow>
            ))}
          </List>
        ) : (
          <Nothing title={tr("No sellers yet")}>{tr("Sellers are paid through Stripe Connect, less the platform's fee.")}</Nothing>
        ))}

      {tab === "sales" && (
        <div className="grid gap-2 md:gap-3">
          <div className="grid grid-cols-2 gap-2 md:gap-3">
            <div className="rounded-lg border bg-card p-3"><p className="text-xs text-muted-foreground">{tr("Sold")}</p><p className="text-xl font-semibold tabular-nums">{money(d.sales.total_cents, currency)}</p></div>
            <div className="rounded-lg border bg-card p-3"><p className="text-xs text-muted-foreground">{tr("Platform fees")}</p><p className="text-xl font-semibold tabular-nums">{money(d.sales.fees_cents, currency)}</p></div>
          </div>
          {d.sales.items.length ? (
            <List head={[tr("Product"), [tr("Buyer"), "max-md:hidden"], [tr("Code"), "max-md:hidden"], [tr("Date"), "max-sm:hidden"], tr("Status"), [tr("Amount"), "text-right"]]}>
              {d.sales.items.filter((s) => matches(query, s, "title", "owner", "status")).map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">{s.title}{s.edition ? ` (${s.edition})` : ""}</TableCell>
                  <TableCell className="max-md:hidden"><Cut className="max-w-56 font-mono text-xs text-muted-foreground">{s.owner}</Cut></TableCell>
                  <TableCell className="font-mono text-xs max-md:hidden">{s.code || <Dash />}</TableCell>
                  <TableCell className="max-sm:hidden">{day(s.created_at)}</TableCell>
                  <TableCell><Badge variant={s.status === "paid" ? "outline" : "secondary"}>{s.status === "paid" ? tr("Paid") : s.status === "failed" ? tr("Failed") : tr("Waiting")}</Badge></TableCell>
                  <TableCell className="text-right tabular-nums">{money(s.amount_cents, s.currency)}</TableCell>
                </TableRow>
              ))}
            </List>
          ) : (
            <Nothing title={tr("No sales yet")} />
          )}
        </div>
      )}

      {tab === "owners" &&
        (d.owned.length ? (
          <List head={[tr("Product"), tr("Owner"), [tr("How"), "max-sm:hidden"], ""]}>
            {d.owned.filter((e) => matches(query, e, "title", "email", "owner", "source")).map((e) => (
              <TableRow key={e.id}>
                <TableCell className="font-medium">{e.title}{e.edition ? ` (${e.edition})` : ""}</TableCell>
                <TableCell>{e.email ? <Cut className="max-w-40 sm:max-w-64">{e.email}</Cut> : <Cut className="max-w-40 font-mono text-xs text-muted-foreground sm:max-w-64">{e.owner}</Cut>}</TableCell>
                <TableCell className="max-sm:hidden">
                  <Badge variant="outline">{e.revoked ? tr("Taken back") : e.source === "grant" ? tr("Given") : e.source === "free" ? tr("Free") : tr("Bought")}</Badge>
                </TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  {licences && licensed.has(e.product) && (
                    <a className="mr-2 text-sm underline-offset-4 hover:underline" href={href("licenses", e.email || e.owner)}>{tr("Licences")}</a>
                  )}
                  {!e.revoked && <Button size="sm" variant="ghost" onClick={() => revoke(e)}>{tr("Take back")}</Button>}
                </TableCell>
              </TableRow>
            ))}
          </List>
        ) : (
          <Nothing title={tr("Nobody owns anything yet")} />
        ))}

      {tab === "codes" &&
        (d.codes.length ? (
          <List head={[tr("Code"), [tr("Product"), "max-sm:hidden"], [tr("Made"), "max-md:hidden"], [tr("Used"), "max-md:hidden"], [tr("Off"), "text-right max-sm:hidden"], tr("State"), ""]}>
            {d.codes.filter((c) => matches(query, c, "code", "name", "title", "used_by", "state")).map((c) => (
              <TableRow key={c.id}>
                <TableCell>
                  <span className="flex items-center gap-1">
                    <strong className="font-mono font-medium">{c.code}</strong>
                    <Button variant="ghost" size="icon-sm" aria-label={tr("Copy the code")} onClick={() => copy(c.code)}><CopyIcon /></Button>
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    <span className="sm:hidden">{[c.title || tr("Any product"), tr("{0}% off", c.percent)].join(" · ")}{c.name ? " · " : ""}</span>
                    {c.name}
                  </span>
                </TableCell>
                <TableCell className="max-sm:hidden">{c.title || tr("Any product")}</TableCell>
                <TableCell className="max-md:hidden">{day(c.created_at)}</TableCell>
                <TableCell className="max-md:hidden">{c.used_at ? <Cut className="max-w-56">{tr("{0} by {1}", day(c.used_at), c.used_by)}</Cut> : <Dash />}</TableCell>
                <TableCell className="text-right tabular-nums max-sm:hidden">{tr("{0}%", c.percent)}</TableCell>
                <TableCell>
                  <Badge variant={c.state === "unused" ? "outline" : "secondary"}>
                    {c.state === "used" ? tr("Used") : c.state === "void" ? tr("Void") : c.state === "held" ? tr("In a checkout") : tr("Unused")}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">{(c.state === "unused" || c.state === "held") && <Button size="sm" variant="ghost" onClick={() => voidCode(c)}>{tr("Void")}</Button>}</TableCell>
              </TableRow>
            ))}
          </List>
        ) : (
          <Nothing title={tr("No codes yet")}>{tr("Make one-use discount codes, up to 100 % off, for one product or any.")}</Nothing>
        ))}

      {tab === "settings" && d.settings && <Settings settings={d.settings} onSaved={(s) => setD({ ...d, settings: s })} />}

      {sheet?.kind === "product" && <ProductSheet p={sheet.p} sellers={d.sellers} currency={currency ?? "usd"} onClose={() => setSheet(null)} onDone={load} />}
      {sheet?.kind === "seller" && <SellerSheet s={sheet.s} payee={d.settings?.payee ?? ""} onClose={() => setSheet(null)} onDone={load} />}
      {sheet?.kind === "grant" && <GrantSheet onClose={() => setSheet(null)} onDone={load} />}
      {sheet?.kind === "codes" && <CodesSheet products={d.products} onClose={() => setSheet(null)} onDone={load} />}
    </Page>
  )
}

function ProductSheet({ p, sellers, currency, onClose, onDone }: { p: Row | null; sellers: Row[]; currency: string; onClose: () => void; onDone: () => unknown }) {
  const [f, setF] = React.useState({
    slug: p?.slug ?? "", title: p?.title ?? "", pitch: p?.pitch ?? "", description: p?.raw?.description ?? p?.description ?? "",
    kind: p?.kind ?? "", category: p?.category ?? "", price: String((p?.price_cents ?? 0) / 100), currency: p?.currency ?? currency,
    seller: p?.raw?.seller ?? "", parent: p?.parent ?? "", icon: p?.icon ?? "", cover: p?.cover ?? "",
    included: p?.included_with ?? "", licence: p?.licence ?? "", featured: !!p?.featured, active: p ? p.raw?.active !== false : true,
    editions: (p?.editions ?? []).filter((e: Row) => e.id).map((e: Row) => `${e.id} | ${e.name} | ${e.price_cents / 100}`).join("\n"),
  })
  const text = (key: keyof typeof f, props: React.ComponentProps<typeof Input> = {}) => <Input {...props} value={f[key] as string} onChange={(e) => setF({ ...f, [key]: e.target.value })} />
  return (
    <EditSheet
      title={p ? p.title : tr("New product")}
      onClose={onClose}
      onSave={async () => {
        const editions = String(f.editions).split("\n").map((l) => l.split("|").map((x) => x.trim())).filter((x) => x[0]).map(([id, name, price]) => ({ id, name: name || id, price_cents: Math.round(Number(price || 0) * 100) }))
        await send(`/products/${p ? p.id : "new"}`, {
          slug: f.slug, title: f.title, pitch: f.pitch, description: f.description, kind: f.kind, category: f.category,
          price_cents: Math.round(Number(f.price) * 100), currency: f.currency, seller: f.seller, parent: f.parent, icon: f.icon, cover: f.cover,
          included_with: f.included, licence: f.licence, featured: f.featured, active: f.active, editions,
        }, "PUT")
        notify(tr("{0} saved", f.title))
        await onDone()
      }}
    >
      <Labelled label={tr("Title")}>{text("title")}</Labelled>
      <Labelled label={tr("Address")} hint={tr("Lowercase letters, digits and dashes: e-book-design.")}>{text("slug", { className: "font-mono" })}</Labelled>
      <Labelled label={tr("Pitch")} hint={tr("One line, shown on cards.")}>{text("pitch")}</Labelled>
      <Labelled label={tr("Description")} hint={tr("Markdown.")}>
        <Textarea rows={5} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </Labelled>
      <div className="grid grid-cols-2 gap-3">
        <Labelled label={tr("Price")}>{text("price", { type: "number", min: 0, step: 1 })}</Labelled>
        <Labelled label={tr("Currency")}>{text("currency", { className: "uppercase" })}</Labelled>
        <Labelled label={tr("Kind")}>{text("kind", { placeholder: "e-book" })}</Labelled>
        <Labelled label={tr("Category")}>{text("category")}</Labelled>
        <Labelled label={tr("Icon")}>{text("icon", { placeholder: "https://…" })}</Labelled>
        <Labelled label={tr("Cover")}>{text("cover", { placeholder: "https://…" })}</Labelled>
      </div>
      <Labelled label={tr("Editions")} hint={tr("One per line: id | name | price. Leave empty for one edition at the price above.")}>
        <Textarea rows={3} className="font-mono" value={f.editions} onChange={(e) => setF({ ...f, editions: e.target.value })} />
      </Labelled>
      <Labelled label={tr("Seller")} hint={tr("Empty: the store itself.")}>
        <Tabs value={f.seller} onValueChange={(v) => setF({ ...f, seller: v as string })}>
          <TabsList className="max-w-full flex-wrap">
            <TabsTrigger value="">{tr("The store")}</TabsTrigger>
            {sellers.map((s) => <TabsTrigger key={s.id} value={s.id}>{s.name}</TabsTrigger>)}
          </TabsList>
        </Tabs>
      </Labelled>
      <Labelled label={tr("Add-on of")} hint={tr("Another product's address: this one is sold as its extra.")}>{text("parent")}</Labelled>
      <Labelled label={tr("Included with")} hint={tr("Owners proven by this kind of key own it without buying it (licence).")}>{text("included")}</Labelled>
      <Labelled label={tr("Sells a licence")} hint={tr("A product of the Licences plugin. Each sale issues one of its licences, and the buyer finds the key in their library.")}>{text("licence")}</Labelled>
      <Toggle label={tr("Featured")} checked={f.featured} onChange={(v) => setF({ ...f, featured: v })} />
      <Toggle label={tr("On sale")} checked={f.active} onChange={(v) => setF({ ...f, active: v })} />
    </EditSheet>
  )
}

function SellerSheet({ s, payee, onClose, onDone }: { s: Row | null; payee: string; onClose: () => void; onDone: () => unknown }) {
  const [f, setF] = React.useState({ name: s?.name ?? "", email: s?.email ?? "", handle: s?.handle ?? "", platform: !!s?.platform, verified: !!s?.verified })
  // The platform's sales go to the store's own payee (Settings), not to a seller's Stripe account: its name, when there is one.
  const [payeeName, setPayeeName] = React.useState("")
  React.useEffect(() => {
    if (!payee) return
    api().send("/payments/payees").then((got: any) => setPayeeName(got.items?.find((p: Row) => p.id === payee)?.name ?? ""), () => {})
  }, [payee])
  const onboard = async () => {
    try {
      const out = await send(`/sellers/${s!.id}/onboard`, { back: location.href })
      window.open(out.url, "_blank", "noopener")
    } catch (e) {
      complain(e)
    }
  }
  const check = async () => {
    try {
      const out = await send(`/sellers/${s!.id}/check`, {})
      notify(out.ready ? tr("{0} is ready to be paid", s!.name) : tr("{0} has not finished yet", s!.name))
      await onDone()
    } catch (e) {
      complain(e)
    }
  }
  return (
    <EditSheet
      title={s ? s.name : tr("New seller")}
      onClose={onClose}
      onSave={async () => {
        await send(`/sellers/${s ? s.id : "new"}`, f, "PUT")
        await onDone()
      }}
    >
      <Labelled label={tr("Name")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Labelled>
      <Labelled label={tr("Email")}><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Labelled>
      <Labelled label={tr("Handle")} hint={tr("The name their keys are issued under (a publisher licence's).")}>
        <Input className="font-mono" value={f.handle} onChange={(e) => setF({ ...f, handle: e.target.value })} />
      </Labelled>
      <Toggle label={tr("The platform itself (no fee)")} checked={f.platform} onChange={(v) => setF({ ...f, platform: v })} />
      <Toggle label={tr("Verified")} checked={f.verified} onChange={(v) => setF({ ...f, verified: v })} />
      {f.platform ? (
        <div className="grid gap-1 rounded-lg border p-3 text-sm">
          <span>{payee ? tr("Its sales are paid to the store's payee, {0}.", payeeName || payee) : tr("Its sales are paid to the store's payee, once one is chosen in Settings.")}</span>
          <span className="text-muted-foreground">{tr("No payouts to set up: the platform takes its own money.")}</span>
        </div>
      ) : s && (
        <div className="grid gap-2 rounded-lg border p-3 text-sm">
          <span>{s.account ? (s.ready ? tr("Stripe account ready to be paid.") : tr("Stripe account made; onboarding not finished.")) : tr("No Stripe account yet.")}</span>
          <div className="flex gap-2">
            <Button size="sm" onClick={onboard}>{s.account ? tr("Continue onboarding") : tr("Set up payouts with Stripe")}</Button>
            {s.account && <Button size="sm" variant="ghost" onClick={check}>{tr("Check status")}</Button>}
          </div>
        </div>
      )}
    </EditSheet>
  )
}

function GrantSheet({ onClose, onDone }: { onClose: () => void; onDone: () => unknown }) {
  const [f, setF] = React.useState({ owner: "", product: "", note: "" })
  return (
    <EditSheet
      title={tr("Give a product")}
      onClose={onClose}
      onSave={async () => {
        await send("/entitlements", f)
        await onDone()
      }}
    >
      <Labelled label={tr("Owner")} hint={tr("kind:id, as user:abc or licence:123.")}><Input className="font-mono" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} /></Labelled>
      <Labelled label={tr("Product")} hint={tr("Its address.")}><Input className="font-mono" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} /></Labelled>
      <Labelled label={tr("Note")}><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Labelled>
    </EditSheet>
  )
}

/** New one-use codes: how many, how much off, for which product (or any), and who they're for (optional). */
function CodesSheet({ products, onClose, onDone }: { products: Row[]; onClose: () => void; onDone: () => unknown }) {
  const [f, setF] = React.useState({ product: products[0]?.slug ?? "", percent: "100", name: "", count: "1" })
  return (
    <EditSheet
      title={tr("New codes")}
      onClose={onClose}
      onSave={async () => {
        const out = await send("/codes", { product: f.product, percent: Number(f.percent), name: f.name, count: Number(f.count) })
        const list = (out.items ?? []).map((c: Row) => c.code).join("\n")
        await navigator.clipboard.writeText(list).catch(() => {})
        notify(out.items?.length === 1 ? tr("{0} made and copied", out.items[0].code) : tr("{0} codes made and copied", out.items?.length ?? 0))
        await onDone()
      }}
    >
      <Labelled label={tr("Product")}>
        <Tabs value={f.product} onValueChange={(v) => setF({ ...f, product: v as string })}>
          <TabsList className="max-w-full flex-wrap">
            {products.map((p) => <TabsTrigger key={p.id} value={p.slug}>{p.title}</TabsTrigger>)}
            <TabsTrigger value="">{tr("Any product")}</TabsTrigger>
          </TabsList>
        </Tabs>
      </Labelled>
      <div className="grid grid-cols-2 gap-3">
        <Labelled label={tr("Off (%)")} hint={tr("100: free.")}><Input type="number" min={1} max={100} value={f.percent} onChange={(e) => setF({ ...f, percent: e.target.value })} /></Labelled>
        <Labelled label={tr("How many")}><Input type="number" min={1} max={100} value={f.count} onChange={(e) => setF({ ...f, count: e.target.value })} /></Labelled>
      </div>
      <Labelled label={tr("For")} hint={tr("Optional: who they're for, or why (a person's name, a giveaway).")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Labelled>
      <p className="text-sm text-muted-foreground">{tr("Each code works once. They're copied when made, and listed under Codes with when and by whom each was used.")}</p>
    </EditSheet>
  )
}

function Settings({ settings: s, onSaved }: { settings: Row; onSaved: (s: Row) => void }) {
  const [f, setF] = React.useState({ fee: String(s.fee_percent ?? 0), discount: String(s.discount_percent ?? 0), payee: s.payee ?? "", currency: s.currency ?? "usd", manage: s.manage ?? "", tokens: JSON.stringify(s.tokens ?? [], null, 2) })
  const [busy, setBusy] = React.useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      let tokens: unknown
      try {
        tokens = JSON.parse(f.tokens || "[]")
      } catch {
        throw new Error(tr("The trusted keys are not JSON."))
      }
      onSaved(await send("/", { fee_percent: Number(f.fee), discount_percent: Number(f.discount), payee: f.payee, currency: f.currency, manage: f.manage, tokens }, "PUT"))
      notify(tr("Store settings saved"))
    } catch (err) {
      complain(err)
    } finally {
      setBusy(false)
    }
  }
  const text = (key: keyof typeof f, props: React.ComponentProps<typeof Input> = {}) => <Input {...props} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} />
  return (
    <form onSubmit={save} className="grid max-w-xl gap-3">
      <Labelled label={tr("Platform fee (%)")} hint={tr("What the store keeps of each sale by another seller. 0 to 50.")}>{text("fee", { type: "number", min: 0, max: 50 })}</Labelled>
      <Labelled label={tr("Sale on everything (%)")} hint={tr("Every product costs this much less, for an early adopter price, say. 0 for none, up to 90.")}>{text("discount", { type: "number", min: 0, max: 90 })}</Labelled>
      <Labelled label={tr("Payee")} hint={tr("The payee under Payments whose Stripe account takes the money.")}>{text("payee")}</Labelled>
      <Labelled label={tr("Currency")}>{text("currency", { className: "uppercase" })}</Labelled>
      <Labelled label={tr("Who manages the store")} hint={tr("A rule; empty for superusers only.")}>{text("manage", { className: "font-mono" })}</Labelled>
      <Labelled label={tr("Trusted keys")} hint={tr("Signed keys that prove who owns (a licence) or who sells (a publisher licence).")}>
        <Textarea rows={6} className="font-mono text-xs" value={f.tokens} onChange={(e) => setF({ ...f, tokens: e.target.value })} />
      </Labelled>
      <div><Button type="submit" disabled={busy}>{tr("Save")}</Button></div>
    </form>
  )
}
