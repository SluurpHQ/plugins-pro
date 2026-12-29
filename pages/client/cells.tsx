/**
 * One cell of a page's table, as whoever is looking may use it: written in,
 * ticked, chosen, picked from a calendar — or read, where they may not edit.
 * The same cells the table, a phone's cards and a new row's form are made of.
 */
import * as React from "react";
import { computed, type Signal } from "@sluurp/twist/signals";
import { useSignal } from "@sluurp/react";
import type { PageDef as Page, PageField } from "@sluurp/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/sluurp/date-picker";
import type { Block } from "@sluurp-plugins/blocks/client/blocks.tsx";
import { appActions, complain, displayName, notify, sluurp, t, users, type User } from "@sluurp-plugins/blocks/client/host.tsx";
import { CommitInput, Confirm, Face, Menu, PersonPicker } from "./ui.tsx";
import { isPerson, label, noPicture, people, personName, pickFiles, pictureOf, priceOf } from "./state.ts";

export type Row = Record<string, unknown> & { id: string; created_at: string };

/** A select value's colour, by where it is in the list: the same everywhere it shows. */
const PILLS = [
  "bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-200",
  "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
  "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200",
  "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
  "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200",
];
export const DOTS = ["bg-stone-400", "bg-sky-500", "bg-amber-500", "bg-emerald-500", "bg-rose-500", "bg-violet-500", "bg-teal-500"];
export const tone = (field: PageField, value: string) => Math.max(0, (field.values ?? []).indexOf(value)) % PILLS.length;

export function Pill({ field, value }: { field: PageField; value: string }) {
  return value
    ? <span className={`inline-flex h-5 max-w-full items-center truncate rounded-full px-2 text-xs font-medium ${PILLS[tone(field, value)]}`}>{value}</span>
    : <span className="text-sm text-muted-foreground/60">—</span>;
}

/** Somebody named in a cell: their face and name. */
export function Person({ id }: { id: unknown }) {
  const [known] = useSignal(people);
  if (!id) return <span className="px-1.5 text-sm text-muted-foreground/60">—</span>;
  const who = known.get(String(id)) ?? null;
  return (
    <span className="flex h-7 min-w-0 items-center gap-1.5 px-1.5 text-sm">
      <Face person={who} className="size-5" />
      <span className="truncate">{personName(id)}</span>
    </span>
  );
}

/**
 * A yes/no column readers tick by paying: until it is ticked, a Pay button
 * with the price beside the box — for whoever may read the row, since the
 * server ticks it once the provider says so.
 */
function PaidCell({ field, ticked, pay, onPay, box }: { field: PageField; ticked: boolean; pay: { amount_cents: number }; onPay: () => void; box: React.ReactNode }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <span className="flex h-7 items-center justify-center gap-1.5">
      {ticked ? box : (
        <Button
          size="sm"
          variant="outline"
          className="h-6 gap-1 px-2 text-xs tabular-nums"
          disabled={busy}
          aria-label={t("pages.pay-for", { what: label(field.name), price: priceOf(pay.amount_cents) })}
          onClick={(e) => {
            e.stopPropagation();
            setBusy(true);
            onPay();
          }}
        >
          {t("pages.pay", { price: priceOf(pay.amount_cents) })}
        </Button>
      )}
    </span>
  );
}

/** A file column's cell: its picture small (or its name), and, for an editor, a new one to put there. */
function FileCell({ page, field, row, value }: { page: Page; field: PageField; row: Signal<Row>; value: Row }) {
  const [busy, setBusy] = React.useState(false);
  const name = String(value[field.name] ?? "");
  const [url] = useSignal(name ? pictureOf(page.collection, value, field.name, 64) : noPicture);
  const put = async () => {
    const [file] = await pickFiles(false);
    if (!file) return;
    setBusy(true);
    try {
      const saved = (await sluurp.collection(page.collection).upload(String(row.peek().id), field.name, file)) as Row;
      row.set({ ...row.peek(), ...saved });
    } catch (error) {
      complain(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="flex h-7 min-w-0 items-center gap-1.5 px-1">
      {!name
        ? !page.may.edit && <span className="px-1.5 text-sm text-muted-foreground/60">—</span>
        : url
          ? <img src={url} alt="" className="size-7 rounded object-cover" />
          : <span className="truncate text-sm">{name.replace(/_[a-z0-9]{6,}(?=\.[^.]+$)/i, "")}</span>}
      {page.may.edit && (
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" disabled={busy} onClick={put}>{t(name ? "pages.file-replace" : "pages.file-add")}</Button>
      )}
    </span>
  );
}

/** A day kept as the server keeps it: midnight, UTC. */
const dayText = (at: Date | null) => (at ? `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}T00:00:00Z` : "");

/**
 * One cell: `row` the row's signal, `save` what a change of it does. A paid
 * yes/no column (`pay`) is ticked by paying, through `onPay`.
 */
export function Cell({ page, field, row, save, pay, onPay }: { page: Page; field: PageField; row: Signal<Row>; save: (patch: Record<string, unknown>) => void; pay?: { amount_cents: number } | null; onPay?: () => void }) {
  useSignal(people);
  const [now] = useSignal(row);
  const value = now[field.name];
  if (field.type === "file") return <FileCell page={page} field={field} row={row} value={now} />;
  if (field.type === "bool" && pay && onPay) {
    const box = <Checkbox checked={!!value} disabled={!page.may.edit} aria-label={label(field.name)} onCheckedChange={(on) => save({ [field.name]: on === true })} />;
    return <PaidCell field={field} ticked={!!value} pay={pay} onPay={onPay} box={box} />;
  }
  if (!page.may.edit) {
    if (field.type === "bool") return <span className="flex h-7 items-center justify-center"><Checkbox checked={!!value} disabled aria-label={label(field.name)} /></span>;
    if (field.type === "select") return <span className="flex h-7 items-center justify-center"><Pill field={field} value={String(value ?? "")} /></span>;
    if (isPerson(field)) return <Person id={value} />;
    if (field.type === "url" && value) {
      return <a href={String(value)} target="_blank" rel="noopener noreferrer" className="truncate text-primary underline underline-offset-2">{String(value).replace(/^https?:\/\//, "")}</a>;
    }
    return <span className="block truncate px-1.5 text-sm leading-7">{String(value ?? "")}</span>;
  }
  if (field.type === "bool") {
    return <span className="flex h-7 items-center justify-center"><Checkbox checked={!!value} aria-label={label(field.name)} onCheckedChange={(on) => save({ [field.name]: on === true })} /></span>;
  }
  if (isPerson(field)) {
    // Who may be chosen is asked of the server, which is also what refuses
    // anybody else: the list is a convenience, the filter is the guard.
    const quote = (s: string) => s.replace(/\\/g, "").replace(/"/g, "");
    return (
      <PersonPicker
        value={String(value ?? "")}
        labelOf={(id) => personName(id)}
        searchPlaceholder={t("pages.find-person")}
        find={async (term) => {
          const words = quote(term.trim());
          // The people collection's own search: whatever its fields are called.
          const found = await users.list({ filter: field.filter || undefined, search: words || undefined, perPage: 20 });
          people.set(new Map([...people.peek(), ...found.items.map((u) => [u.id, u] as [string, User])]));
          return found.items.map((u) => ({ value: u.id, label: displayName(u) }));
        }}
        onChange={(id) => save({ [field.name]: id })}
      />
    );
  }
  if (field.type === "select") {
    return (
      <Menu
        trigger={<button type="button" className="flex h-7 w-full items-center justify-center rounded-md px-1 hover:bg-accent/60" aria-label={label(field.name)}><Pill field={field} value={String(value ?? "")} /></button>}
        items={[
          ...(field.values ?? []).map((v) => ({ label: <Pill field={field} value={v} />, checked: value === v, onSelect: () => save({ [field.name]: v }) })),
          { separator: true as const },
          { label: t("pages.clear"), onSelect: () => save({ [field.name]: "" }) },
        ]}
      />
    );
  }
  // A day is chosen from the kit's own calendar, never the browser's box.
  if (field.type === "date") {
    const at = value ? new Date(String(value)) : null;
    const day = at && !Number.isNaN(at.getTime()) ? at : null;
    return (
      <DatePicker
        value={day}
        align="start"
        className="h-7 w-full justify-start border-transparent bg-transparent px-1.5 text-sm font-normal shadow-none hover:bg-accent/60"
        format={{ dateStyle: "medium" }}
        onValueChange={(next) => {
          const text = dayText(next);
          if (text !== String(value ?? "")) save({ [field.name]: text });
        }}
      />
    );
  }
  const kind = field.type === "number" ? "number" : field.type === "email" ? "email" : field.type === "url" ? "url" : "text";
  const shown = value === null || value === undefined ? "" : String(value);
  return (
    <CommitInput
      type={kind}
      value={shown}
      aria-label={label(field.name)}
      className="h-7 rounded-md border-transparent bg-transparent px-1.5 text-sm shadow-none hover:bg-accent/60 focus-visible:bg-background md:text-sm"
      onCommit={(raw) => {
        const next = field.type === "number" ? (raw === "" ? null : Number(raw)) : raw;
        if (String(next ?? "") !== shown) save({ [field.name]: next });
      }}
    />
  );
}

/**
 * An action block: a button that runs what the app says the action does,
 * with the page — for whoever the app says may, or whoever may edit it.
 * Asked first when the app says it tells or charges people.
 */
export function ActionButton({ page: p, block: b }: { page: Page; block: Block }) {
  const name = String((b as Block & { action?: string }).action ?? "");
  const action = appActions()[name];
  // Asked as it is drawn, and again as what it asks changes: whether one manages billing, say, known a moment after the page is.
  const [may] = useSignal(React.useMemo(() => computed(() => !!action && !!(action.may ? action.may(p) : p.may.edit)), [action, p]));
  const [running, setRunning] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  if (!action) return p.may.edit ? <p className="text-sm text-muted-foreground">{t("pages.action-unknown", { name })}</p> : null;
  if (!may) return null;
  const go = async () => {
    setAsking(false);
    setRunning(true);
    try {
      const said = await action.run(p);
      if (said) notify(said);
    } catch (error) {
      complain(error);
    } finally {
      setRunning(false);
    }
  };
  const words = b.text?.trim() || action.label(p);
  return (
    <>
      <Button variant={action.variant ?? "default"} disabled={running} onClick={() => (action.confirm ? setAsking(true) : go())}>{words}</Button>
      {action.confirm && <Confirm open={asking} onOpenChange={setAsking} title={words} description={action.confirm(p)} action={words} onAction={go} />}
    </>
  );
}
