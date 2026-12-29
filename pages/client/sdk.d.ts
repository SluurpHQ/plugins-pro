// Pages's part of the browser SDK, typed: `sluurp.pages` once this plugin's browser code is imported.
import "@sluurp/client";

declare module "@sluurp/client" {
  export interface PageField {
    name: string;
    type: "text" | "number" | "bool" | "email" | "url" | "date" | "json" | "select" | "relation" | "file";
    required?: boolean;
    /** For `select`. */
    values?: string[];
    /** For `relation`: the collection it points into. */
    relation?: string;
    /** For `relation`: which of its records may be chosen, as a filter. */
    filter?: string;
  }

  /** A page made in Sluurp: see `sluurp.pages`. `Page<T>` is a page of a list. */
  /**
   * One of a folder's properties. A `formula` is worked out for each page
   * from its values and `rows`, the number of rows in its first table:
   * `capacity - rows`. Written in the chart language's arithmetic.
   */
  export interface PageProp {
    name: string;
    title?: string;
    type: "text" | "number" | "date" | "bool" | "select" | "person" | "formula";
    values?: string[];
    formula?: string;
    icon?: string;
  }

  export interface PageDef {
    id: string;
    name: string;
    /** When it was last published, by whom, and what they said changed; absent for a page never published. */
    published?: { at: string; by: string; changelog: string };
    /** For its editors: the draft differs from what was published. */
    draft?: boolean;
    /** Published again since the caller last looked at it. */
    unread?: boolean;
    /** The page it sits under, in the wiki; `""` at the top. */
    parent: string;
    /** `folder`: it holds pages and lists them by `props`; `""` for a page. */
    kind?: "" | "folder";
    /** A folder's properties, which each page in it fills in. */
    props?: PageProp[];
    /** The type it is a page of: the template it was made from (`page:<id>`), whose properties it fills in. */
    of?: string;
    /** A page's values for its folder's properties, by name. */
    values?: Record<string, string | number | boolean | null>;
    /** A folder's template: what "New" in it starts from. */
    template?: string;
    /** A folder shown in the app's navigation, for everyone who may read it. */
    nav?: boolean;
    /**
     * Sign-ups: who may add a row of their own to its first table without
     * editing the page, up to `limit` (a number or a value's name), while
     * the value `open` is true, for themselves (`self.field`) or somebody
     * they answer for (`self.via`: `guardians.person.guardian`, a link collection and its two fields).
     */
    /**
     * Sign-ups. With `claim`, the rows are the editors' (a meeting's times)
     * and a joiner takes a free one by setting `by` to themselves, and gives
     * it back with `by: null`; `limit` is then how many each may hold (one).
     */
    join?: { rule: string; limit?: number | string; open?: string; self?: { field: string; via?: string }; label?: string; claim?: boolean } | null;
    /** Who the caller may sign up: themselves, and whoever they answer for. */
    join_for?: string[];
    /** Its live tables, by collection: synced, everyone's changes as they are made. */
    live?: string[];
    /** An emoji, `icon:<name>`, or `svg:<svg…>` of one's own (drawn cleaned). */
    icon: string;
    description: string;
    /** Where its rows are: `sluurp.collection(page.collection)`. */
    collection: string;
    fields: PageField[];
    /** Its tables, the first included. */
    tables: PageTable[];
    /** What it says, and where its tables go. */
    blocks: PageBlock[];
    /** How it is set. */
    look: PageLook;
    /** Its tables' saved views, by collection. */
    views: Record<string, PageView[]>;
    cover?: PageCover | null;
    /** People let in by name; shown to whoever may edit it. */
    members?: PageMember[];
    /** When it was made, and by whom. */
    created_at?: string;
    created_by?: string;
    /** When its words or columns last changed. */
    updated_at?: string;
    /** Who has changed it, most recent first. */
    editors?: string[];
    /** Its tables' column titles and icons, by collection and field. */
    columns: Record<string, Record<string, PageColumn>>;
    /** `share`: may make or stop its link — its maker, or a superuser. */
    /** `ai`: a model is set up, and the caller may apply what it drafts. */
    may: { edit: boolean; share?: boolean; ai?: boolean; join?: boolean };
    /** To whoever may edit it. */
    rules?: { read?: string | null; edit?: string | null };
    created_by?: string;
    /** Its link's token, while it has one; to its maker. */
    share?: string | null;
  }

  export interface PageTable {
    collection: string;
    fields: PageField[];
  }

  /** A saved way of looking at a table: its layout, sort and columns. */
  export interface PageView {
    id: string;
    name: string;
    type: "table" | "board" | "timeline" | "gallery";
    order?: string[];
    hidden?: string[];
    sort?: { field: string; desc: boolean } | null;
    widths?: Record<string, number>;
  }

  /** The band across a page's top. `y` is how far down a picture shows, 0–100. */
  export interface PageCover {
    kind: "color" | "gradient" | "gallery" | "link" | "upload";
    value: string;
    y: number;
    /** Where across a picture zoomed in the band shows, 0 to 100: the middle when not said. */
    x?: number;
    /** How far a picture is zoomed from filling the band, 0.8 to 3: 1 when not said. */
    zoom?: number;
    /** The icon and title set on the band, bottom left, rather than under it. */
    inside?: boolean;
    /** Its colours as read from it: the band's top (the header's colour) and under the title. Kept so a page opens in them. */
    colours?: { top: [number, number, number]; title: [number, number, number] };
  }

  /** Somebody let into a page by name. */
  export interface PageMember {
    id: string;
    role: "view" | "edit";
  }

  /** A column as a page shows it: a title in place of its name, an emoji. */
  export interface PageColumn {
    title?: string;
    icon?: string;
    /** A yes/no column readers tick by paying: to whom, and how much. */
    pay?: { payee: string; amount_cents: number };
    /** An answer asked of whoever joins: marked, and not answered until given. */
    required?: boolean;
  }

  export interface PageLook {
    font?: "default" | "serif" | "mono";
    small?: boolean;
    full?: boolean;
    /** The cover kept but not shown. */
    noCover?: boolean;
    /** Shown to its writers as to its readers — nothing editable, no agent — until unlocked. */
    locked?: boolean;
    /** Laid out as a magazine's article: headline, deck and byline over a hero picture; a narrow column with a drop cap. */
    article?: boolean;
    /** The page's palette, as hex: what its tables and backgrounds are coloured from. Unset: its cover's, or earthy tones and the site's colour. */
    palette?: string[];
    /** Which of the palette's colours tints the header: its most vivid when unset. */
    accent?: number;
    /** How colourful its palette is shown, 0 to 100: 0 grey, 40 pastel, 75 — or unset — as chosen, 100 vivid. */
    vibrancy?: number;
    /** How colourful its palette is shown: 0 greys, 100 (or none) as chosen. */
    saturation?: number;
    /** Offered as a template for new pages. */
    template?: boolean;
  }

  /** One block of a page. `table` names one of the page's tables. */
  /** One thing on a board, in board units (a pixel at 100%). */
  export interface BoardItem {
    id: string;
    /** A stamp is a vote (its emoji in `text`); the timer is the board's own, drawn in its corner. */
    kind: "sticky" | "text" | "shape" | "section" | "stamp" | "timer" | "ink" | "image";
    x: number;
    y: number;
    w: number;
    h: number;
    /** Drawn above the lower ones: a thing touched comes to the front. */
    z: number;
    text?: string;
    /** A sticky's or section's colour, by name: yellow, orange, pink, purple, blue, green, gray. */
    color?: string;
    shape?: "rect" | "ellipse" | "diamond" | "circle" | "star" | "callout";
    /** A speech bubble's tail: the point it reaches, relative to the box. */
    tail?: [number, number];
    /** Its words: size in px, bold, italic, and where they sit (a shape's default to the middle). */
    fontSize?: number;
    bold?: boolean;
    italic?: boolean;
    align?: "left" | "center" | "right";
    valign?: "top" | "middle" | "bottom";
    /** Who wrote it, shown small on a sticky; whose vote a stamp is. */
    author?: string;
    /** A stamp's note: it moves with it, and a second of one's own takes it back. */
    on?: string;
    /** The timer: when it ends (ms since 1970) while running, what is left (ms) while paused, how long it was set for. */
    ends?: number;
    left?: number;
    total?: number;
    /** A pen stroke: its points, relative to its box, and its width. `color` is its ink. */
    points?: [number, number][];
    width?: number;
    /** A picture: its id among the page's images. */
    image?: string;
    /** A mind map's node: a coloured pill; Tab grows a child, Enter a sibling. */
    mind?: boolean;
    /** How it is drawn (shapes, pen strokes, connectors), as Excalidraw's panel has it. */
    stroke?: string;
    fill?: string;
    fillStyle?: "hachure" | "cross-hatch" | "solid";
    strokeWidth?: number;
    strokeStyle?: "solid" | "dashed" | "dotted";
    /** Sloppiness, 0 to 2: how hand-drawn (rough.js). */
    rough?: number;
    /** A rectangle's corners: round unless `false`. */
    round?: boolean;
    /** 10 to 100. */
    opacity?: number;
  }

  /** An arrow from one thing on a board to another; its label says how they are related. */
  export interface BoardLink {
    id: string;
    from: string;
    to: string;
    text?: string;
    /** A mind map's branch, from parent to child: drawn as a curve, and what the tree is laid out by. */
    branch?: boolean;
    stroke?: string;
    strokeWidth?: number;
    strokeStyle?: "solid" | "dashed" | "dotted";
    rough?: number;
    opacity?: number;
    /** Where its arrowheads are: at the end (unless said), both ends or none. */
    arrow?: "end" | "both" | "none";
  }

  export interface PageBlock {
    id: string;
    type: "text" | "h1" | "h2" | "h3" | "bullet" | "number" | "todo" | "quote" | "callout" | "divider" | "code" | "table" | "html" | "grid" | "contents" | "chart" | "pages" | "board" | "figure" | "pullquote" | "math" | "action";
    text?: string;
    /** An action block: which of the app.s actions its button runs (see the blocks host.s `actions`). */
    action?: string;
    /** A figure: its picture (an id among the page's images), its credit, and how wide it is laid out. */
    image?: string;
    credit?: string;
    span?: "column" | "wide" | "full" | "left" | "right";
    /**
     * A figure's width, as a share of the column (15 to 100), dragged from its corner (unset, as its span
     * lays it out); or a chart's on a wider screen, `"half"`: half-width charts after one another share a row.
     */
    width?: number | "half";
    /** A figure cut round: text runs round its circle. */
    shape?: "circle";
    /** A pages block drawn as a table (unset) or as a magazine's front: the lead story large, the rest as cards. */
    view?: "magazine";
    /** A board: stickies, text, shapes and sections placed on a canvas. */
    /** `view`: where its author left it, pan and zoom, as readers first see it. */
    board?: { items: BoardItem[]; links?: BoardLink[]; height?: number; view?: { x: number; y: number; zoom: number } };
    checked?: boolean;
    emoji?: string;
    lang?: string;
    wrap?: boolean;
    /** Its background: a colour by name — gray, red, orange, yellow, green, teal, blue, purple, pink. */
    color?: string;
    /** A list item's depth, 0 to 5: what Tab and Shift+Tab set. */
    indent?: number;
    /** A simple table's colours: which palette, how strong, in which order. */
    colours?: { palette: "colour" | "gray" | "custom" | "none"; custom?: string[]; saturation?: number; seed: number; borders?: "auto" | "lines" | "white"; zebra?: boolean };
    table?: string;
    /** A pages block: the type its pages are of (`page:<id>`), and the page they are filed under. */
    of?: string;
    under?: string;
    /** An HTML block's height, in pixels, as it was last dragged to. */
    height?: number;
    /** An HTML block's file name, for saying what it is. */
    name?: string;
  }

  /** A note pinned to a page's paragraph: a comment, or somebody's own. */
  export interface PageNote {
    id: string;
    block: string;
    quote: string;
    body: string;
    author: string;
    kind: "person" | "ai";
    private: boolean;
    reply_to: string;
    created_at: string;
    edited: string;
  }

  export interface PagesClient {
    setCover(id: string, picture: Blob): Promise<PageDef>;
    coverObjectUrl(id: string, version?: string): Promise<string>;
    /** Put a picture on a page, for one of its boards: its id. */
    putImage(id: string, picture: Blob): Promise<string>;
    /** A board's picture, as an address an <img> can show. */
    imageObjectUrl(id: string, image: string): Promise<string>;
    sharedCoverUrl(token: string, version?: string): string;
    list(): Promise<{ items: PageDef[]; may: { create: boolean } }>;
    read(id: string): Promise<PageDef>;
    create(page: {
      name: string;
      icon?: string;
      description?: string;
      fields?: PageField[];
      read?: string | null;
      edit?: string | null;
      /** The page to make it under. */
      parent?: string;
      /** `folder`: it holds pages and lists them by `props`. */
      kind?: "" | "folder";
      props?: PageProp[];
      values?: Record<string, string | number | boolean | null>;
      template?: string;
      /** The type it is a page of (`page:<id>`). */
      of?: string;
      nav?: boolean;
      /** Sign-ups to its first table (see `PageDef.join`). */
      join?: unknown;
    }): Promise<PageDef>;
    /** Pages whose name, description or words have `q`, names first. */
    search(q: string): Promise<{ items: { id: string; name: string; icon: string; parent: string; snippet: string | null }[] }>;
    update(
      id: string,
      patch: Partial<{ name: string; icon: string; description: string; fields: PageField[]; read: string | null; edit: string | null; blocks: PageBlock[]; look: PageLook; views: Record<string, PageView[]>; columns: Record<string, Record<string, PageColumn>>; members: PageMember[]; cover: PageCover | null; parent: string; kind: "" | "folder"; props: PageProp[]; values: Record<string, string | number | boolean | null>; template: string; of: string; nav: boolean; join: unknown; live: string[]; checkpoint: boolean }>,
    ): Promise<PageDef>;
    remove(id: string): Promise<void>;
    addTable(id: string, fields?: PageField[]): Promise<PageTable>;
    /** Take away a table the page grew, with its block; never its first. */
    removeTable(id: string, table: string): Promise<void>;
    share(id: string): Promise<{ share: string }>;
    unshare(id: string): Promise<void>;
    /** Pay for a row's paid-online column; the page to send the payer to. */
    payRow(id: string, table: string, row: string, field: string, back: string): Promise<{ id: string; url: string }>;
    /**
     * The agent at work from this page: it reads the wiki through tools and
     * answers its steps and its proposals — new words for a page, new pages
     * (by a `ref`, which a later proposal may name as a page or a parent),
     * rows for a table. Nothing is written. Editors only.
     */
    agent(
      id: string,
      prompt: string,
      options?: { onStep?: (step: { tool: string; about: string; ok: boolean }) => void; signal?: AbortSignal },
    ): Promise<{
      /** Where it is kept, among the page's runs. */
      run?: string;
      summary: string;
      steps: { tool: string; about: string; ok: boolean }[];
      proposals: {
        id: string;
        kind: "page" | "text" | "cut" | "rows" | "table" | "row_changes" | "colours";
        why: string;
        ref?: string;
        parent?: string;
        name?: string;
        description?: string;
        page?: string;
        page_name?: string;
        proposed_page?: boolean;
        /** `part`: in place of the blocks from `from` to `to`, which were `replaced`. */
        mode?: "replace" | "append" | "part";
        to?: string;
        replaced?: { id: string; type: string; text?: string }[];
        /** A cut: the blocks from `from` to `to`, as they stand. */
        removed?: { id: string; type: string; text?: string }[];
        blocks?: { id: string; type: string; text?: string; checked?: boolean }[];
        table?: string;
        rows?: Record<string, unknown>[];
        /** Colours: each block, the place in the palette it would take ("" for none), and what it had. */
        changes?: { block: string; colour: string; was: string; type: string; text: string }[];
        /** A move: where it was; a part: its first block. */
        from?: string;
        /** A new table's columns. */
        fields?: PageField[];
        /** Rows changed: the values to set, and what they were. */
        update?: { id: string; values: Record<string, unknown>; before: Record<string, unknown> }[];
        /** Rows removed, as they were. */
        delete?: { id: string; before: Record<string, unknown> }[];
      }[];
    }>;
    /**
     * A model's words for words chosen on the page — rewritten, simpler,
     * translated, or what comes after them. Nothing is written.
     */
    assist(
      id: string,
      text: string,
      action: "rewrite" | "simplify" | "translate" | "continue",
      options?: { language?: string; around?: string },
    ): Promise<{ text: string }>;
    /**
     * What the page said before each run of changes, newest first: a
     * person's saves within ten minutes are one version. Editors only.
     */
    versions(id: string): Promise<{ items: { id: string; at: string; by: string; reason?: string | null; name?: string; icon?: string; blocks?: number; words?: number }[] }>;
    /** What the agent was asked on a page and what came of it, oldest first: its editors'. */
    agentRuns(id: string): Promise<{
      items: {
        id: string;
        author: string;
        prompt: string;
        summary: string;
        steps: { tool: string; about: string; ok: boolean }[];
        proposals: Awaited<ReturnType<PagesClient["agent"]>>["proposals"];
        error: string;
        applied: number;
        undone: boolean;
        /** When it was asked, applied and taken back ("" for not); `created_at` is when it answered. */
        asked?: string;
        applied_at?: string;
        undone_at?: string;
        /** What applying did, to take it back — until it has been. */
        undo?: unknown;
        created_at: string;
      }[];
    }>;
    /** That a run's proposals were applied — how many — or taken back. */
    markAgentRun(id: string, run: string, patch: { applied?: number; undone?: boolean; undo?: unknown }): Promise<void>;
    /** Notes others wrote for the caller — answers to their notes, notes on pages they made or wrote in — newest first. */
    recentNotes(since?: string): Promise<{ items: (PageNote & { page: string; page_name: string; reply_to_me: boolean })[] }>;
    /** The notes on a page one may see: shared ones, and one's own private ones. */
    notes(id: string): Promise<{ items: PageNote[] }>;
    /** A note on a paragraph (`block`), or a reply (`reply_to`), by anybody who may read the page. */
    addNote(id: string, note: { block?: string; quote?: string; body: string; kind?: "person" | "ai"; private?: boolean; reply_to?: string }): Promise<PageNote>;
    /** Its words, or whether it is shared: by its author. */
    updateNote(id: string, note: string, patch: { body?: string; private?: boolean }): Promise<PageNote>;
    /** By its author, or an editor of the page; its replies go with it. */
    deleteNote(id: string, note: string): Promise<void>;
    /** A model's answer to a question about words on the page (unset: explain them). Nothing is written. */
    ask(id: string, text: string, question?: string, around?: string): Promise<{ answer: string }>;
    /** The draft becomes what readers see; `changelog` says what changed. Editors only. */
    publish(id: string, changelog?: string): Promise<PageDef>;
    /** Its changelog: each publish, newest first — for its readers too. */
    publishes(id: string): Promise<{ items: { id: string; at: string; by: string; changelog: string; name: string; words: number }[] }>;
    /** The page as it was published then. */
    publishedVersion(id: string, publish: string): Promise<{ id: string; at: string; by: string; changelog: string; name: string; icon: string; description: string; blocks: PageBlock[] }>;
    /** The draft becomes what was published then, to look over and publish again. Editors only. */
    restorePublished(id: string, publish: string): Promise<PageDef>;
    /** The caller has looked at the page as it is now. */
    seen(id: string): Promise<void>;
    /** How the caller hears of pages by email — publishes of pages they pinned or read, answers and comments — and whether the server sends mail at all. */
    mail(): Promise<{ mode: "off" | "now" | "daily"; usable: boolean }>;
    setMail(mode: "off" | "now" | "daily"): Promise<{ mode: "off" | "now" | "daily"; usable: boolean }>;
    /** The pages the caller may read that link to this one by its name: `[[Name]]`. */
    backlinks(id: string): Promise<{ items: { id: string; name: string; icon: string }[] }>;
    chapters(id: string): Promise<{ items: { id: string; name: string; icon: string; description: string }[] }>;
    graph(): Promise<{ nodes: { id: string; name: string; icon: string }[]; edges: { from: string; to: string }[] }>;
    /** The topics (`#maths`) in the pages one may read, with how many pages have each, most used first. */
    tags(): Promise<{ items: { tag: string; pages: number }[] }>;
    /** The pages one may read that have a topic. */
    tagged(tag: string): Promise<{ tag: string; items: { id: string; name: string; icon: string }[] }>;
    /** One version whole: its name, icon, description and blocks. */
    version(id: string, version: string): Promise<{ id: string; at: string; by: string; name: string; icon: string; description: string; blocks: PageBlock[] }>;
    /** The page as it was then; what it says now is kept as a version first. */
    restore(id: string, version: string, options?: { reason?: string }): Promise<PageDef>;
    /**
     * A model's draft, nothing written: `add` — blocks to append and rows;
     * `revise` — the whole page's blocks rewritten (`replace`), tables kept;
     * `outline` — subpages to make under it.
     */
    propose(id: string, prompt: string, mode?: "add" | "revise" | "outline"): Promise<{
      summary: string;
      blocks: { id: string; type: string; text?: string; checked?: boolean }[];
      rows: { table: string; values: Record<string, unknown> }[];
      subpages: { name: string; description: string; blocks: { id: string; type: string; text?: string; checked?: boolean }[] }[];
      replace?: boolean;
    }>;
    shared(token: string): Promise<{
      name: string;
      icon: string;
      description: string;
      blocks: PageBlock[];
      tables: (PageTable & { rows: Record<string, any>[] })[];
      look: PageLook;
      views: Record<string, PageView[]>;
      columns: Record<string, Record<string, PageColumn>>;
      cover?: PageCover | null;
    }>;
    updateTable(id: string, table: string, fields: PageField[]): Promise<PageTable>;
  }

  export interface Sluurp {
    readonly pages: PagesClient;
  }
}
