/**
 * Who is paid online, and what came in. Payees are the app's own (an account at a provider an app may take money
 * for); plugins keep payees of their own, listed here so the screen says everything that can take a payment. Each
 * provider is a plugin of its own (`payments-stripe`…): only those installed are offered. Keys are written, never
 * read back.
 */
import * as React from "react"
import { CreditCardIcon, PlusIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useIsMobile } from "@/hooks/use-mobile"
import { api, complain, notify } from "@/session"
import { ask } from "@/shell/ask"
import { Page, Section } from "@/screens/parts"
import { tr } from "@/i18n"
import { made } from "./lib/made"

export const title = "Payments"
export const icon = CreditCardIcon

type Payee = { id: string; name: string; provider: string; online: boolean; has_key: boolean; has_webhook_secret: boolean; has_client_token?: boolean; plugin?: string }
type Payment = { id: string; payee: string; amount_cents: number; currency: string; description: string; ref: string; status: string; date: string }
type Provider = { id: string; label: string; key_example?: string; key_hint?: string; webhook_example?: string; client_token?: boolean }
type Draft = { id: string; name: string; provider: string; key: string; webhook_secret: string; client_token?: string; has_key: boolean; has_webhook_secret: boolean; has_client_token?: boolean }

const send = (path: string, body?: unknown, method = body === undefined ? "GET" : "PUT") => api().send(`/payments${path}`, body === undefined ? { method } : { method, body }) as Promise<any>

export default function Payments() {
  const [own, setOwn] = React.useState<Draft[]>([])
  const [plugins, setPlugins] = React.useState<Payee[]>([])
  const [providers, setProviders] = React.useState<Provider[]>([])
  // Nothing said of providers or payees until they are known: no notice flashing while they load.
  const [loaded, setLoaded] = React.useState(false)
  const [create, setCreate] = React.useState("")
  const [currency, setCurrency] = React.useState("EUR")
  const [recent, setRecent] = React.useState<Payment[] | null>(null)
  const [busy, setBusy] = React.useState(false)
  const mobile = useIsMobile()

  const blank = (): Draft => ({ id: "", name: "", provider: providers[0]?.id ?? "", key: "", webhook_secret: "", has_key: false, has_webhook_secret: false })

  const load = React.useCallback(async () => {
    try {
      const [got, offered, paid] = await Promise.all([send("/payees"), send("/providers"), send("/")])
      setOwn(got.items.filter((p: Payee) => !p.plugin).map((p: Payee) => ({ ...p, key: "", webhook_secret: "", client_token: "" })))
      setPlugins(got.items.filter((p: Payee) => p.plugin))
      setCreate(got.create ?? "")
      setCurrency(got.currency)
      setProviders(offered.items)
      setLoaded(true)
      setRecent(paid.items.filter(made).slice(0, 50))
    } catch (e) {
      complain(e)
    }
  }, [])
  React.useEffect(() => void load(), [load])

  const change = (i: number, patch: Partial<Draft>) => setOwn(own.map((p, j) => (j === i ? { ...p, ...patch } : p)))
  const save = async (payees = own) => {
    setBusy(true)
    try {
      await send("/payees", { payees: payees.map(({ id, name, provider, key, webhook_secret, client_token }) => ({ id, name, provider, key, webhook_secret, client_token })), create })
      notify(tr("Payees saved"))
      await load()
    } catch (e) {
      complain(e)
    } finally {
      setBusy(false)
    }
  }
  const remove = async (i: number) => {
    const p = own[i]!
    const rest = own.filter((_, j) => j !== i)
    if (!p.id) return setOwn(rest)
    const paid = (recent ?? []).some((x) => x.payee === p.id)
    if (paid && !(await ask(tr("Remove {0}?", p.name), { body: tr("Its payments stay, but it takes no more."), yes: tr("Remove payee"), danger: true }))) return
    await save(rest)
  }
  const money = (cents: number, code: string) => new Intl.NumberFormat(document.documentElement.lang || "en", { style: "currency", currency: code || currency }).format(cents / 100)
  const names = new Map<string, string>([...own, ...plugins].map((p) => [p.id, p.name]))

  return (
    <Page>
      <Section
        title={tr("Payees")}
        description={
          <>
            {tr("Who the money goes to. An app pays one by its id:")} <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{"sluurp.payments.pay({ payee, amount_cents, description, ref, back })"}</code>.{" "}
            {tr("Keys are written here and never shown again.")}
          </>
        }
      >
        <div className="grid gap-4">
          {loaded && !providers.length && <p className="text-sm text-muted-foreground">{tr("No payment provider is installed yet. Add one from the Marketplace: Stripe, Mollie or Paddle.")}</p>}
          {!loaded ? null : own.length ? own.map((p, i) => <PayeeForm key={p.id || `new-${i}`} p={p} providers={providers} onChange={(patch) => change(i, patch)} onRemove={() => remove(i)} />) : <p className="text-sm text-muted-foreground">{tr("No payees of the app's own yet.")}</p>}
          <Button variant="outline" className="w-fit" disabled={!providers.length} onClick={() => setOwn([...own, blank()])}>
            <PlusIcon data-icon="inline-start" />
            {tr("Add a payee")}
          </Button>
          <Field className="border-t pt-4">
            <FieldLabel htmlFor="pay-create">{tr("Who may pay")}</FieldLabel>
            <Input id="pay-create" className="font-mono text-xs" value={create} onChange={(e) => setCreate(e.target.value)} placeholder="@request.auth.verified = true" />
            <FieldDescription>{tr("A rule. Empty: anybody signed in.")}</FieldDescription>
          </Field>
          <Button className="w-fit" disabled={busy} onClick={() => save()}>
            {tr("Save changes")}
          </Button>
        </div>
      </Section>

      {plugins.length > 0 && (
        <Section title={tr("From plugins")} description={tr("Payees too, set up where each plugin keeps them.")}>
          <ul className="divide-y rounded-lg border">
            {plugins.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className={p.online ? "shrink-0 text-xs" : "shrink-0 text-xs text-muted-foreground"}>{p.online ? p.provider : tr("not online")}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={tr("Recent payments")}>
        {!recent ? (
          <p className="text-sm text-muted-foreground">{tr("Loading…")}</p>
        ) : !recent.length ? (
          <p className="text-sm text-muted-foreground">{tr("No payments yet.")}</p>
        ) : mobile ? (
          <ul className="-mx-2">
            {recent.map((p) => (
              <li key={p.id} className="border-b px-2 py-2.5 last:border-b-0">
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium">{p.description}</span>
                  <span className="shrink-0 tabular-nums">{money(p.amount_cents, p.currency)}</span>
                </div>
                <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="tabular-nums">{p.date}</span>
                  <span className="min-w-0 flex-1 truncate">{names.get(p.payee) ?? p.payee}</span>
                  <Status p={p} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tr("Date")}</TableHead>
                <TableHead>{tr("For")}</TableHead>
                <TableHead>{tr("Payee")}</TableHead>
                <TableHead className="text-right">{tr("Amount")}</TableHead>
                <TableHead>{tr("Status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {recent.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="tabular-nums">{p.date}</TableCell>
                  <TableCell className="max-w-72 truncate">
                    {p.description}
                    {p.ref && <span className="ml-2 font-mono text-xs text-muted-foreground">{p.ref}</span>}
                  </TableCell>
                  <TableCell className="truncate">{names.get(p.payee) ?? p.payee}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.amount_cents, p.currency)}</TableCell>
                  <TableCell>
                    <Status p={p} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
    </Page>
  )
}

function Status({ p }: { p: Payment }) {
  const label = p.status === "paid" ? tr("Paid") : p.status === "failed" ? tr("Failed") : p.status === "refunded" ? tr("Refunded") : tr("Pending")
  return <Badge variant={p.status === "paid" ? "secondary" : p.status === "failed" ? "destructive" : "outline"}>{label}</Badge>
}

function PayeeForm({ p, providers, onChange, onRemove }: { p: Draft; providers: Provider[]; onChange: (patch: Partial<Draft>) => void; onRemove: () => void }) {
  const id = React.useId()
  const by = providers.find((x) => x.id === p.provider)
  const webhook = `${location.origin}/api/payments/webhook/${p.provider}/${p.id || "…"}`
  return (
    <div className="grid gap-3 border-b pb-4 last:border-b-0">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>{tr("Name")}</FieldLabel>
          <Input id={`${id}-name`} autoComplete="off" data-1p-ignore data-lpignore="true" data-bwignore value={p.name} onChange={(e) => onChange({ name: e.target.value })} placeholder="Acme" />
        </Field>
        <Field>
          <FieldLabel>{tr("Provider")}</FieldLabel>
          <Tabs value={p.provider || "off"} onValueChange={(v) => onChange({ provider: v === "off" ? "" : (v as string) })}>
            <TabsList>
              <TabsTrigger value="off">{tr("Off")}</TabsTrigger>
              {providers.map((x) => (
                <TabsTrigger key={x.id} value={x.id}>
                  {x.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </Field>
      </div>
      {by && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={`${id}-key`}>{tr("Secret key")}</FieldLabel>
            <Input id={`${id}-key`} type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore placeholder={p.has_key ? tr("unchanged") : by.key_example} value={p.key} onChange={(e) => onChange({ key: e.target.value })} />
            {by.key_hint && <FieldDescription>{tr(by.key_hint)}</FieldDescription>}
          </Field>
          {by.webhook_example && (
            <Field>
              <FieldLabel htmlFor={`${id}-hook`}>{tr("Webhook signing secret")}</FieldLabel>
              <Input id={`${id}-hook`} type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore placeholder={p.has_webhook_secret ? tr("unchanged") : by.webhook_example} value={p.webhook_secret} onChange={(e) => onChange({ webhook_secret: e.target.value })} />
              <FieldDescription className="break-all">{tr("Point {0}'s webhook at {1}", by.label, webhook)}</FieldDescription>
            </Field>
          )}
          {by.client_token && (
            <Field>
              <FieldLabel htmlFor={`${id}-client`}>{tr("Client-side token")}</FieldLabel>
              <Input id={`${id}-client`} autoComplete="off" placeholder={p.has_client_token ? tr("unchanged") : "test_…"} value={p.client_token ?? ""} onChange={(e) => onChange({ client_token: e.target.value })} />
              <FieldDescription className="break-all">{tr("{0}'s checkout opens on {1}: approve this site in its checkout settings.", by.label, `${location.origin}/api/payments/page/${p.id || "…"}`)}</FieldDescription>
            </Field>
          )}
        </div>
      )}
      <Button variant="ghost" size="sm" className="w-fit" onClick={onRemove}>
        {p.id ? tr("Remove") : tr("Cancel")}
      </Button>
    </div>
  )
}
