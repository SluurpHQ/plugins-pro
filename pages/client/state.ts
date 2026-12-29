/**
 * What every Pages screen shares, made once for the page: the list of pages,
 * the app's people by id, the topics in use, reading mode, the book being
 * read, the pages walked through, the notes for whoever is signed in. Signals,
 * read by the screens; nothing here draws.
 */
import { computed, effect, signal, type Signal } from "@sluurp/twist/signals";
import type { PageDef as Page, PageField } from "@sluurp/client";
import { detail, displayName, href, language, me, sluurp, stored, users, whenConfigured, type User } from "@sluurp-plugins/blocks/client/host.tsx";
import type { Links } from "@sluurp-plugins/blocks/client/blocks.tsx";
import { readingMode } from "./reading.ts";

export { readingMode };

/* ------------------------------------------------------------ the list */

/** The pages one may read, for the sidebar; and whether one may make one. */
export const pages = signal<Page[]>([]);
/** No picture, as a signal: what a picture's place reads when it has none. */
export const noPicture = signal<string | null>(null);
export const mayCreate = signal(false);
let asked: string | null = null;
/** The list being asked for: asked for again meanwhile, it is the same answer. */
let asking = false;
/**
 * The list, for whoever is signed in. `fresh` asks again — the pages screen
 * opened — unless it is being asked for already: the app loading and its
 * first screen opening would otherwise ask twice at once.
 */
export function loadPages(force = false, fresh = false): void {
  const who = me()?.id ?? "";
  if (!force && asked === who && (!fresh || asking)) return;
  asked = who;
  asking = true;
  sluurp
    .kept("pages", () => sluurp.pages.list(), (r) => {
      pages.set(r.items);
      mayCreate.set(r.may.create);
    })
    .catch(() => {
      asked = null;
    })
    .finally(() => {
      asking = false;
    });
}

/* ------------------------------------------------------------ people */

/**
 * The app's people by id, for a person column's names and faces: a row
 * holds only the id. Asked once, the first time a page shows a person.
 */
export const people = signal(new Map<string, User>());
let peopleAsked: Promise<void> | null = null;
/** Asks for the people once; what it returns is done when they are here. */
export const loadPeople = (): Promise<void> => {
  // As last time at once — a byline's name, not its id, in the first frame — then as now.
  peopleAsked ??= sluurp
    .kept("people", () => users.listAll(), (list) => people.set(new Map(list.map((u) => [u.id, u]))))
    .then(() => {})
    .catch(() => {
      peopleAsked = null;
    });
  return peopleAsked;
};
/** A person by id, once the people have arrived. */
export const peopleById = (id: string) => people().get(id) ?? null;
export const personName = (id: unknown) => (id ? displayName(people().get(String(id)) ?? null) || String(id) : "");

/** The topics in use, most used first: asked once, then again a little after a page is saved. */
const topics = signal<string[]>([]);
let topicsAsked = 0;
const loadTopics = () => {
  if (Date.now() - topicsAsked < 30_000) return;
  topicsAsked = Date.now();
  sluurp.pages.tags().then((r) => topics.set(r.items.map((i) => i.tag))).catch(() => {});
};

/** Links in a page's words: a name finds its page among those one may read; `@` offers pages, then people; `#` topics. */
export const pageLinks: Links = {
  tags: (query) => {
    loadTopics();
    const q = query.trim().toLowerCase();
    return topics().filter((x) => !q || x.startsWith(q) || x.includes(q));
  },
  tag: (name) => href("pages", `topic:${name}`),
  page: (name) => {
    const found = pages().find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase());
    return found ? href("pages", found.id) : null;
  },
  options: (query) => {
    void loadPeople();
    const q = query.trim().toLowerCase();
    const named = pages()
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .slice(0, 6)
      .map((p) => ({ kind: "page" as const, label: p.name }));
    const others = [...people().values()]
      .map((u) => displayName(u))
      .filter((n) => n && (!q || n.toLowerCase().includes(q)))
      .slice(0, 4)
      .map((n) => ({ kind: "person" as const, label: n }));
    return [...named, ...others];
  },
};

/** Is this a person column: a link to one of the app's people. */
export const isPerson = (f: PageField) => f.type === "relation" && (f.relation === "users" || f.relation === "_users");

/* ------------------------------------------------------------ small parts */

/** A field's name as a heading: `due_date` as "Due date". */
export const label = (name: string) => {
  const words = name.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A field name from what somebody typed: lower case, underscores, a letter first. */
export const nameOf = (typed: string) => {
  const name = typed
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    // A question's words make a long name; the name need only be short and its own.
    .slice(0, 40)
    .replace(/_+$/, "");
  return /^[a-z]/.test(name) ? name : `f_${name}`;
};

/** The first text field: what a row is called on a board card. */
export const titleField = (page: Page) => page.fields.find((f) => f.type === "text" || isPerson(f)) ?? page.fields[0]!;

/** A cell's value as words: a person's name rather than their id. */
export const textOf = (f: PageField, v: unknown) => (isPerson(f) ? personName(v) : String(v ?? ""));

/**
 * A phone, by the width of the window: where a table's columns do not fit
 * and its rows are shown as cards instead. A signal, so turning the phone
 * (or narrowing a window) changes the layout while the page is open.
 */
export const phone = (() => {
  const query = matchMedia("(max-width: 639px)");
  const on = signal(query.matches);
  query.addEventListener("change", (e) => on.set(e.matches));
  return on;
})();

/**
 * Rows moved by dragging their handle: `dragToReorder(list, rows)(i)` is the
 * handle's `onPointerDown`; each row it passes over takes the moved one's
 * place. `rows` are the rows' elements, in the list's order.
 */
export function dragToReorder<T>(list: Signal<T[]>, rows: () => HTMLElement[]) {
  return (from: number) => (e: { preventDefault(): void }) => {
    e.preventDefault();
    let at = from;
    const move = (m: PointerEvent) => {
      const all = rows();
      const to = all.findIndex((row) => {
        const r = row.getBoundingClientRect();
        return m.clientY < r.top + r.height / 2;
      });
      const next = to === -1 ? all.length - 1 : to > at ? to - 1 : to;
      if (next === at) return;
      const items = [...list.peek()];
      const [taken] = items.splice(at, 1);
      items.splice(next, 0, taken!);
      at = next;
      list.set(items);
    };
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      document.documentElement.style.cursor = "";
    };
    document.documentElement.style.cursor = "grabbing";
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  };
}

/* ------------------------------------------------------------ payments */

/**
 * Bumped once a payment made on the way to this page is settled: a table
 * that read its rows before the server ticked one reads them again.
 */
export const settledPayments = signal(0);

/** The money payments are shown in, asked of the server once. */
const payCurrency = signal("EUR");
let payCurrencyAsked = false;
export const priceOf = (cents: number) => {
  if (!payCurrencyAsked) {
    payCurrencyAsked = true;
    sluurp.send("/payments/payees").then((r: { currency: string }) => payCurrency.set(r.currency)).catch(() => {});
  }
  return new Intl.NumberFormat(language(), { style: "currency", currency: payCurrency() }).format(cents / 100);
};

/* ------------------------------------------------------------ pictures */

type Row = Record<string, unknown> & { id: string };

/**
 * A row's picture, at a size: fetched with the sign-in (a page's rows are
 * not public) and kept, by row, field, size and version, for as long as the
 * page is open. `null` while it comes, or when it is not a picture.
 */
const pictures = new Map<string, Signal<string | null>>();
export function pictureOf(collection: string, row: Row, field: string, size: number): Signal<string | null> {
  const key = `${collection}/${row.id}/${field}/${size}/${row.updated_at ?? ""}/${row[field] ?? ""}`;
  let got = pictures.get(key);
  if (!got) {
    got = signal<string | null>(null);
    pictures.set(key, got);
    const name = String(row[field] ?? "");
    if (name && /\.(png|jpe?g|gif|webp|avif|heic)$/i.test(name)) {
      const into = got;
      sluurp.collection(collection).fileObjectUrl(String(row.id), field, size ? { w: size, h: size, fit: "cover", format: "webp" } : {})
        .then((url: string) => into.set(url))
        .catch(() => {});
    }
  }
  return got;
}

/** Pick files, as a promise: one, or several. */
export function pickFiles(multiple: boolean, accept = ""): Promise<File[]> {
  return new Promise((done) => {
    const input = Object.assign(document.createElement("input"), { type: "file", multiple, accept });
    input.onchange = () => done([...(input.files ?? [])]);
    input.click();
  });
}

/* ------------------------------------------------------------ writing */

/**
 * Whether the browser underlines misspellings while writing a page. The
 * reader's own choice, on this device, for every page — one person writes
 * in three languages and wants no red, another wants it everywhere.
 */
const SPELL_KEY = () => stored("spellcheck");
// Off unless turned on.
export const spellcheck = signal(false);
whenConfigured(() => {
  try {
    spellcheck.set(localStorage.getItem(SPELL_KEY()) === "on");
  } catch {
    /* off, as it comes */
  }
});
export const setSpellcheck = (on: boolean) => {
  spellcheck.set(on);
  try {
    localStorage.setItem(SPELL_KEY(), on ? "on" : "off");
  } catch {
    /* for this visit only */
  }
};

/* ------------------------------------------------------------ reading mode */

/**
 * In reading mode the wheel moves the page, whatever it is over: a wide table, a code block, a board. The page is
 * the outermost thing that scrolls under the pointer; Ctrl and the wheel, a window over the page and a menu are left
 * to themselves.
 */
addEventListener("wheel", (e: WheelEvent) => {
  if (!readingMode.peek() || e.ctrlKey || e.metaKey || !e.deltaY) return;
  const from = e.target as HTMLElement | null;
  if (!from || from.closest("[role=dialog], [role=menu], [role=listbox], dialog")) return;
  let page: Element | null = null;
  for (let el: HTMLElement | null = from; el; el = el.parentElement) {
    const y = getComputedStyle(el).overflowY;
    if ((y === "auto" || y === "scroll") && el.scrollHeight > el.clientHeight) page = el;
  }
  page ??= document.scrollingElement;
  if (!page) return;
  e.preventDefault();
  e.stopPropagation();
  page.scrollBy({ top: e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY });
}, { capture: true, passive: false });

/** The room a reader keeps each side of the words in reading mode, in % of the window: theirs, for every page. */
export const readingMargin = signal<number>(0);
whenConfigured(() => {
  try {
    readingMargin.set(Number(localStorage.getItem(stored("pages.reading-margin"))) || 0);
  } catch {}
});
effect(() => document.documentElement.style.setProperty("--reading-margin", `${readingMargin()}vw`));
/** The margin shown while it is dragged: once a frame at most, the words laid out again for each. */
let framed = 0;
export const showReadingMargin = (v: number) => {
  cancelAnimationFrame(framed);
  framed = requestAnimationFrame(() => readingMargin.set(v));
};
/** The margin let go of: shown, and kept for every page. */
export const keepReadingMargin = (v: number) => {
  cancelAnimationFrame(framed);
  readingMargin.set(v);
  try {
    localStorage.setItem(stored("pages.reading-margin"), String(v));
  } catch {}
};

/** The page reading mode is being kept for, and where: per page, on this device. */
let readingPage = "";
export const setReadingPage = (id: string) => (readingPage = id);
const readingKey = (id: string) => `sluurp.reading.${id}`;
/** How the page was last left on this device: read (true), written in (false), or never chosen (null). */
export const readingKept = (id: string): boolean | null => {
  try {
    const kept = localStorage.getItem(readingKey(id));
    return kept === null ? null : kept === "1";
  } catch {
    return null;
  }
};
export const readingOf = (id: string) => readingKept(id) === true;
/** The address ends `/read`: the page is open in reading mode. */
export const readingInUrl = () => /\/read$/.test(location.hash);
// The address follows the mode, for a reload or a link to open the same: `#/pages/<id>/read` while reading.
effect(() => {
  const on = readingMode();
  const hash = location.hash;
  if (!readingPage || !hash.includes(readingPage)) return;
  const bare = hash.replace(/\/read$/, "");
  const next = on ? `${bare}/read` : bare;
  if (next !== hash) history.replaceState(history.state, "", next);
});
export const setReadingMode = (on: boolean) => {
  readingMode.set(on);
  try {
    // Either way kept: left written in, a page a reader opens in reading mode stays out of it.
    localStorage.setItem(readingKey(readingPage), on ? "1" : "0");
  } catch {}
};

/* ------------------------------------------------------------ books */

/**
 * The book being read, if a page was reached from one: its id, kept for
 * this tab, so a chapter knows which book to offer the next chapter of.
 *
 * A page is not a chapter by what it is but by how it was reached — the
 * same page can be chapter three of one book and chapter one of another,
 * or simply a page — so the book travels with the reader rather than with
 * the page.
 */
const READING = "pages.reading";
const fromSession = (key: string) => {
  try {
    return sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
};
export const readingBook = signal<string>(fromSession(READING));
/** Its name, kept with it: the list of pages may not have caught up yet. */
export const readingTitle = signal<string>(fromSession(`${READING}.name`));
export const readFrom = (book: string, name: string) => {
  readingBook.set(book);
  readingTitle.set(name);
  try {
    sessionStorage.setItem(READING, book);
    sessionStorage.setItem(`${READING}.name`, name);
  } catch {}
};

export type Chapter = { id: string; name: string; icon: string; description: string };
const chaptersOf = new Map<string, Promise<Chapter[]>>();
export const chapters = (book: string, fresh = false): Promise<Chapter[]> => {
  if (fresh || !chaptersOf.has(book)) {
    chaptersOf.set(book, sluurp.pages.chapters(book).then((r) => r.items).catch(() => []));
  }
  return chaptersOf.get(book)!;
};

/* ------------------------------------------------------------ walking */

/*
 * Back and on again, through the pages read. The browser's own history holds
 * more than the wiki — the whole app, and whatever came before it — so the
 * pages walked through are counted here: how many lie behind, how many
 * ahead. Nothing is remembered between visits; a fresh tab starts at one.
 */
export const walkedBack = signal(0);
export const walkedOn = signal(0);
let walkedAt = "";
let walking = false;
whenConfigured(() => {
  const here = () => detail() ?? "";
  walkedAt = here();
  effect(() => {
    const now = here();
    if (now === walkedAt) return;
    // A step taken by the buttons is counted by them, not here.
    if (!walking) {
      walkedBack.set(walkedBack.peek() + 1);
      walkedOn.set(0);
    }
    walkedAt = now;
    walking = false;
  });
});
export const walk = (on: boolean) => {
  walking = true;
  if (on) {
    walkedOn.set(walkedOn.peek() - 1);
    walkedBack.set(walkedBack.peek() + 1);
    history.forward();
  } else {
    walkedBack.set(walkedBack.peek() - 1);
    walkedOn.set(walkedOn.peek() + 1);
    history.back();
  }
};

/* ------------------------------------------------------------ notes for me */

type Recent = Awaited<ReturnType<typeof sluurp.pages.recentNotes>>["items"][number];
/** Notes others wrote for whoever is signed in: answers to theirs, notes on their pages. */
export const recentNotes = signal<Recent[]>([]);
const SEEN_KEY = () => stored("notes.seen");
export const seenAt = signal("");
whenConfigured(() => {
  try {
    seenAt.set(localStorage.getItem(SEEN_KEY()) ?? "");
  } catch {
    /* none seen */
  }
});
/** How many of them are new since they were last looked at — for a badge. */
export const unreadNotes = computed(() => recentNotes().filter((n) => n.created_at > seenAt()).length);
/** They have been looked at. */
export const seenNotes = () => {
  const newest = recentNotes.peek()[0]?.created_at ?? "";
  if (!newest || newest <= seenAt.peek()) return;
  seenAt.set(newest);
  try {
    localStorage.setItem(SEEN_KEY(), newest);
  } catch {
    /* for this visit */
  }
};
let polling: ReturnType<typeof setInterval> | undefined;
/** A note on this page changed, just now: the last such, heard over the socket. */
export const notePinged = signal<{ page: string; at: number } | null>(null);
let listening = false;
/**
 * Asked for now, and again the moment a note changes — the server nudges
 * over a socket, with no more than which page — and, in case the socket is
 * down, every minute and on coming back to the tab.
 */
export function loadRecentNotes() {
  const load = () => {
    if (!me()) return recentNotes.set([]);
    sluurp.pages.recentNotes().then((r) => recentNotes.set(r.items)).catch(() => {});
  };
  load();
  if (!polling) {
    polling = setInterval(load, 60_000);
    addEventListener("focus", load);
  }
  if (!listening && me()) {
    listening = true;
    try {
      const socket = sluurp.socket({ subscribe: ["_pages_notes"] });
      socket.on("record", (e: { collection?: string; record?: { page?: string } }) => {
        if (e.collection !== "_pages_notes") return;
        load();
        if (e.record?.page) notePinged.set({ page: e.record.page, at: Date.now() });
      });
    } catch {
      listening = false;
    }
  }
}

/**
 * When, said as people say it: "3 h ago", "yesterday", then the date —
 * a page changed this morning reads as recent at a glance.
 */
export function since(at: string): string {
  const then = new Date(at).getTime();
  if (!then) return "";
  const minutes = Math.round((Date.now() - then) / 60000);
  const say = new Intl.RelativeTimeFormat(language(), { numeric: "auto", style: "short" });
  if (minutes < 1) return say.format(0, "minute");
  if (minutes < 60) return say.format(-minutes, "minute");
  if (minutes < 60 * 24) return say.format(-Math.round(minutes / 60), "hour");
  if (minutes < 60 * 24 * 7) return say.format(-Math.round(minutes / 1440), "day");
  return new Intl.DateTimeFormat(language(), { day: "numeric", month: "short", year: new Date(then).getFullYear() === new Date().getFullYear() ? undefined : "numeric" }).format(then);
}

/* ------------------------------------------------------------ the home */

/** Which pages the wiki's home shows: all one may read, or one's own. */
export const homeShows = signal<"all" | "mine" | "graph">("all");
/** The pages folded shut in the tree, remembered in this browser. */
const FOLDED_KEY = () => stored("pages.folded");
export const folded = signal<string[]>([]);
whenConfigured(() => {
  try {
    folded.set(JSON.parse(localStorage.getItem(FOLDED_KEY()) ?? "[]"));
  } catch {
    /* all open */
  }
});
export const fold = (id: string) => {
  const next = folded.peek().includes(id) ? folded.peek().filter((x) => x !== id) : [...folded.peek(), id];
  folded.set(next);
  try {
    localStorage.setItem(FOLDED_KEY(), JSON.stringify(next));
  } catch {
    /* for this visit only */
  }
};
/** The new page dialog, opened from the header's button on the wiki's home. */
export const makingPage = signal(false);
