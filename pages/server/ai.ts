// A model's help on the pages, ported from Sluurp's src/pages.rs: a draft for a page (propose), words for words
// chosen (assist), an answer about them (ask), and the agent — a model at work on the wiki from a page, reading what
// it needs as the caller may and proposing what it would change. Nothing here writes a page: the caller applies
// what they keep through the ordinary calls.
import { both, found, mayEdit, mayRead, one, q, readFilter, snippet, tablesOf, wordsOf, type Page } from "./core.ts";
import { BLOCK_TYPES, MAX_BLOCK_TEXT, MAX_BLOCKS } from "./write.ts";

const cut = (s: unknown, n: number) => Array.from(String(s ?? "")).slice(0, n).join("");
const count = (s: string) => Array.from(s).length;

/** A model's answer as JSON shaped by `schema`; a 409 where none is set up. */
function json(ctx: any, system: string, prompt: string, schema: unknown): any {
  const answer = ctx.ai(system, prompt, schema);
  if (answer == null) throw new HttpError(409, "no model is set up (Settings → AI)");
  return answer;
}

/** A collection read as the caller: its rows and total, or null when they may not. */
function asCaller(ctx: any, name: string, perPage: number): { items: any[]; totalItems: number } | null {
  try {
    return ctx.collection(name, { as: "caller" }).list({ perPage });
  } catch {
    return null;
  }
}

const fieldsOf = (ctx: any, name: string): any[] => ctx.collections.get(name)?.schema ?? [];

/* ------------------------------------------------------------- propose */

const SIMPLE = ["text", "h1", "h2", "h3", "bullet", "number", "todo", "quote", "callout", "code", "divider"];
const simpleBlocks = { type: "array", items: { type: "object", additionalProperties: false, required: ["type", "text"], properties: { type: { type: "string", enum: SIMPLE }, text: { type: "string" } } } };

/** Blocks a model wrote, held to what a page can take: known kinds only, no tables or HTML of its own. */
export function cleanBlocks(ctx: any, list: unknown, most: number): any[] {
  const out: any[] = [];
  for (const b of (Array.isArray(list) ? list : []).slice(0, most)) {
    const kind = typeof b?.type === "string" ? b.type : "text";
    // No HTML from a model: a frame that runs scripts is a person's choice.
    if (!BLOCK_TYPES.includes(kind) || kind === "table" || kind === "html") continue;
    let text = cut(b?.text, MAX_BLOCK_TEXT);
    // Some models escape their words twice; outside code, a backslash before a quote is never meant.
    if (kind !== "code") text = text.replaceAll('\\"', '"').replaceAll("\\n", "\n");
    const block: any = { id: ctx.newId(), type: kind };
    if (kind !== "divider") block.text = text;
    if (kind === "todo") block.checked = false;
    if (kind === "chart") block.chart = cleanChart(b?.chart ?? {});
    out.push(block);
  }
  return out;
}

export function propose(ctx: any, page: Page, body: any) {
  if (!mayEdit(ctx, page)) throw new HttpError(403, "only somebody who may edit the page asks for a draft of it");
  const prompt = String(body?.prompt ?? "").trim();
  if (!prompt || count(prompt) > 4000) throw new HttpError(400, "ask in 1 to 4000 characters");
  const mode = ({ "": "add", add: "add", revise: "revise", outline: "outline" } as Record<string, string>)[String(body?.mode ?? "")];
  if (!mode) throw new HttpError(400, "mode is add, revise or outline");

  // What the model is shown: the page as it is, and a few rows of each table the caller may read.
  const tables: any[] = [];
  const fieldNames = new Map<string, string[]>();
  for (const name of tablesOf(page)) {
    const schema = fieldsOf(ctx, name);
    if (!schema.length && !ctx.collections.get(name)) continue;
    const rows = asCaller(ctx, name, 15)?.items ?? [];
    fieldNames.set(name, schema.map((f: any) => f.name));
    tables.push({ table: name, fields: schema.map((f: any) => ({ name: f.name, type: f.type, options: f.values ?? [] })), some_rows: rows });
  }
  // Revising needs the words whole; adding, a taste of them.
  const keep = mode === "revise" ? MAX_BLOCK_TEXT : 600;
  const blocks = (page.blocks ?? [])
    .filter((b) => mode !== "revise" || !["table", "html"].includes(b.type))
    .map((b) => ({ type: b.type, text: typeof b.text === "string" ? cut(b.text, keep) : null }));
  // Where it sits in the wiki, as far as the caller may read.
  const near = (filter: string, most: number) => found(ctx, both(readFilter(ctx), `id != ${q(page.id)}`, filter), most);
  const above = page.parent ? near(`id = ${q(page.parent)}`, 1)[0] : undefined;
  const context = {
    page: { name: page.name, description: page.description ?? "", blocks },
    tables,
    wiki: {
      page_above: above ? { name: above.name, description: above.description ?? "" } : null,
      pages_beside: page.parent ? near(`parent = ${q(page.parent)}`, 40).map((p) => p.name) : [],
      pages_under: near(`parent = ${q(page.id)}`, 60).map((p) => p.name),
    },
  };
  const task = {
    revise: "Rewrite the page's blocks as the request asks - clearer, corrected, restructured, simplified for a level - keeping what it says true and whatever the request does not ask to change. Return in blocks the whole page as it should read, in order; it replaces the page's words. Leave rows and subpages empty.",
    outline: "Plan pages to make under this one, as the request asks - a textbook's chapters, a chapter's lessons, a unit's topics - following on from the pages already under it and never repeating them. Give each subpage a short name, a one-line description and some opening blocks: a few lines to start from, not the whole text. Leave blocks and rows empty.",
    add: "Propose only what the request asks for: blocks to append after the existing ones, and rows to add to the page's own tables using only their fields. A row's values go in values_json, a JSON object string keyed by field name; a select field takes one of its options. Leave subpages empty.",
  }[mode as "add"];
  const system = `You help a teacher write a school's wiki: textbooks, courses, lessons and notes, a page each, linked to one another. A page has blocks (text, headings h1-h3, bullet, number, todo, quote, callout, code, divider) and tables of rows. You are given the page as it is, where it sits in the wiki, and a request. ${task} Write in the language the page is written in, for the pupils it is for. Leave a list empty when the request needs none. summary says in one short sentence what you propose.`;
  const schema = {
    type: "object", additionalProperties: false, required: ["summary", "blocks", "rows"],
    properties: {
      summary: { type: "string" },
      blocks: simpleBlocks,
      rows: { type: "array", items: { type: "object", additionalProperties: false, required: ["table", "values_json"], properties: { table: { type: "string" }, values_json: { type: "string" } } } },
      subpages: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "description", "blocks"], properties: { name: { type: "string" }, description: { type: "string" }, blocks: simpleBlocks } } },
    },
  };
  const answer = json(ctx, system, `The page:\n${JSON.stringify(context)}\n\nThe request:\n${prompt}`, schema);
  const summary = String(answer.summary ?? "");
  if (mode === "outline") {
    const subpages = (Array.isArray(answer.subpages) ? answer.subpages : []).slice(0, 30).flatMap((s: any) => {
      const name = cut(String(s?.name ?? "").trim(), 80);
      return name ? [{ name, description: cut(s?.description, 300), blocks: cleanBlocks(ctx, s?.blocks, 40) }] : [];
    });
    return { summary, blocks: [], rows: [], subpages };
  }
  const proposed = cleanBlocks(ctx, answer.blocks, mode === "revise" ? MAX_BLOCKS : 200);
  if (mode === "revise") {
    // The page as it will read: the words rewritten, its tables and HTML where they stood among them.
    const whole = [...proposed];
    (page.blocks ?? []).forEach((b, at) => {
      if (b.type === "table" || b.type === "html") whole.splice(Math.min(at, whole.length), 0, b);
    });
    return { summary, blocks: whole.slice(0, MAX_BLOCKS), rows: [], subpages: [], replace: true };
  }
  const rows: any[] = [];
  for (const r of (Array.isArray(answer.rows) ? answer.rows : []).slice(0, 200)) {
    const fields = fieldNames.get(String(r?.table ?? ""));
    if (!fields) continue;
    let values: any = {};
    try {
      values = JSON.parse(String(r.values_json ?? "{}"));
    } catch {}
    const kept = Object.fromEntries(Object.entries(values ?? {}).filter(([k]) => fields.includes(k)));
    if (Object.keys(kept).length) rows.push({ table: r.table, values: kept });
  }
  return { summary, blocks: proposed, rows, subpages: [] };
}

/* -------------------------------------------------------- assist, ask */

export function assist(ctx: any, page: Page, body: any) {
  if (!mayEdit(ctx, page)) throw new HttpError(403, "only somebody who may edit the page asks for help with it");
  const text = String(body?.text ?? "").trim();
  if (!text || count(text) > 8000) throw new HttpError(400, "choose 1 to 8000 characters");
  let task: string;
  switch (body?.action) {
    case "rewrite": task = "Rewrite the chosen words to read better: clearer, tighter, correct. Keep what they say and their language."; break;
    case "simplify": task = "Say the chosen words more simply, for a younger reader: short sentences, everyday words. Keep what they say and their language."; break;
    case "translate": {
      const to = String(body?.language ?? "").trim();
      if (!to || count(to) > 40) throw new HttpError(400, "translate into which language?");
      task = `Translate the chosen words into ${to}. Keep their meaning, tone and any names.`;
      break;
    }
    case "continue": task = "Write what comes next after the chosen words: one or two sentences that follow on, in the same language and voice. Give only the new words."; break;
    default: throw new HttpError(400, "action is rewrite, simplify, translate or continue");
  }
  const system = `You help a teacher write a page of a school's wiki. ${task} Answer with the words only, as plain text with no quotes, no Markdown and no comment on what you did.`;
  const prompt = JSON.stringify({ page: page.name, paragraph: cut(body?.around, 4000), chosen: text });
  const answer = json(ctx, system, prompt, { type: "object", additionalProperties: false, required: ["text"], properties: { text: { type: "string" } } });
  return { text: cut(String(answer.text ?? "").trim(), MAX_BLOCK_TEXT) };
}

export function ask(ctx: any, page: Page, body: any) {
  const text = String(body?.text ?? "").trim();
  if (!text || count(text) > 8000) throw new HttpError(400, "choose 1 to 8000 characters");
  const question = String(body?.question ?? "").trim() || "Explain this simply, with an example if it helps.";
  if (count(question) > 2000) throw new HttpError(400, "ask in at most 2000 characters");
  const system = "You help somebody reading a page of a school's wiki — a pupil, a parent or a teacher — understand it. Answer their question about the words they chose, in the language of their question, clearly and briefly: a few short paragraphs at most, plain text, no Markdown headings. Say so when the page is wrong or unclear.";
  const prompt = JSON.stringify({ page: page.name, around: cut(body?.around, 6000), chosen: text, question });
  const answer = json(ctx, system, prompt, { type: "object", additionalProperties: false, required: ["answer"], properties: { answer: { type: "string" } } });
  return { answer: String(answer.answer ?? "").trim() };
}

/* ------------------------------------------------------------ charts */

const CHART_KINDS = ["auto", "bar", "stack", "line", "area", "dot", "scatter", "number", "table", "pie", "donut", "funnel", "funnelarea", "waterfall", "treemap", "sunburst", "icicle", "polar", "barpolar", "choropleth", "heatmap", "contour", "surface", "image", "sankey", "parcats", "parcoords", "splom", "ternary", "box", "violin", "histogram", "candlestick", "ohlc", "scattergl", "histogram2d", "contour2d", "scatter3d", "mesh3d", "geo", "map", "densitymap", "gauge"];

/** A chart block's settings, as the agent writes them: the chart language of chart-query.ts and the helpers of
 * chart-block.tsx, in a line each, so a model writes what the page can run. */
const chartSchema = {
  type: "object", description: "chart blocks only", additionalProperties: false, required: ["source", "kind"],
  properties: {
    source: { type: "string", description: "a collection; for JS several, comma-separated (first is rows)" },
    kind: { type: "string", enum: CHART_KINDS, description: "heatmap: a sentence by two fields, e.g. 'mean value by class and by subject'" },
    description: { type: "string", description: "one line: what is counted, of whom, over what" },
    query: { type: "string", description: "Prefer: MEASURE [FIELD] [by FIELD | by month|week|weekday|year of DATE | by FIELD every N] [and by FIELD] [where FIELD OP VALUE [and …]] [top N] [sorted] [cumulative] [rolling N]. MEASURE count|percent, or sum|mean|median|min|max|distinct FIELD (or an expression: '(first_half + second_half) / 2', booleans 1/0). OP = != > < >= <= has. Linked ids show as names. E.g. 'mean value by subject sorted', 'count by month of date and by kind'. 'values FIELD by G' keeps every value (kind box, violin, histogram); 'values FIELD against X' gives points (scatter, scattergl, histogram2d, contour2d); 'values Z against X and Y' points in depth (scatter3d, mesh3d, surface) or places, X longitude and Y latitude (geo, map, densitymap). One grouping: pie, donut, funnel, funnelarea, waterfall, polar, barpolar, choropleth (ISO codes), treemap/sunburst/icicle. Two groupings: heatmap, contour, surface, image, sankey, parcats, parcoords, splom, ternary (first three series), nested treemap/sunburst/icicle. Values by a group: box, violin, histogram, candlestick, ohlc. One number: gauge." },
    script: { type: "string", description: "Only if a sentence cannot: a JS function body of (rows, data.<source>, helpers) returning [{label,value}] ({label,a,b} for series), a number, [{x,y,label,group}] to scatter, or {chart:{type,...props}} — a kit chart by name (BoxPlot, Histogram, Heatmap, Sankey, Treemap, Sunburst, Funnel, Waterfall, Candlestick, Contour, Splom, Ternary, Parallel, PolarBars, GeoMap, TileMap, Scatter3D, Surface, Mesh3D) with its props — for what those cannot draw. Helpers (key = field or row=>value): count, groupBy→[[k,rows]], sum, mean, median, std, quantile(rows,q,key), month(date), months(rows,date,measure), zscore, corr(rows,a,b), trend(points)→{slope,intercept,at}, rolling(list,n), cumsum, outliers, kmeans(points,k,names), knn(points,p,k), pivot(rows,rowKey,colKey,measure)." },
  },
};

/** A chart's settings from a model: known kinds, lengths a page can take, and the way it is said named. */
function cleanChart(chart: any) {
  const kind = CHART_KINDS.includes(chart?.kind) ? chart.kind : "auto";
  const query = cut(chart?.query, 500).trim();
  const out: any = { source: cut(chart?.source, 200), kind };
  const description = cut(chart?.description, 300);
  if (description) out.description = description;
  if (query) Object.assign(out, { mode: "sentence", query, script: "" });
  else Object.assign(out, { mode: "js", script: cut(chart?.script, 8000) });
  return out;
}

const blocksSchema = (chart: unknown) => ({
  type: "array", items: {
    type: "object", additionalProperties: false, required: ["type", "text"],
    properties: {
      type: { type: "string", enum: [...SIMPLE, "grid", "chart"] },
      chart,
      text: { type: "string", description: "The words; for a chart, its title. For grid — a simple table of words, what a table in a document is — a Markdown pipe table, its first row the header; rows without a colour are striped. To colour it, name groups — short words of your own — and the page colours each group from its theme: `{group}` at the end of a header cell colours that column (often best: `| Years {when} | Breakthrough {what} |`), and `{group}` after a row's last bar colours the row (for rows that belong together, like an era)." },
    },
  },
});

/* ------------------------------------------------------------- agent */

const AGENT_SYSTEM = "You help a teacher write a school's wiki: textbooks, courses, lessons and notes, a page each, linked to one another. A page is a column of blocks, each with an id: headings h1-h3 that make its sections, paragraphs, lists, to-dos, quotes, callouts (a boxed note with an emoji), code, dividers, simple tables (grid: a Markdown pipe table of words, colourable by column or row), data tables (rows of records) and charts. A chart reads the school's data as the reader may see it: to make or change one, list_collections and read_collection first, then write a chart block — its title as text, a one-line description, and a sentence in its query (count by subject, mean value by month of date…) or, only when a sentence cannot say it, JavaScript with the helpers its schema names. To change a chart, propose_page_text mode part on its block. A dashboard is a page of several charts, each answering one question, with a heading or a line of text where it helps the reader. read_page gives the page's outline — each heading with the ids of the blocks under it — and each block with its section, kind and settings: use them to find what a request points at, like \"every paragraph under Why it mattered\". Any block but a data table, HTML or a divider can take a background colour: a place in the page's palette, c0 and up (read_page says how many), set with propose_colours; colour to show structure — one colour per section, or per kind of thing — not at random. Change a part of a page with propose_page_text mode part, not the whole page. Use the tools: read what you need first — the page you are on, the pages around it — then propose what the request asks for. Your proposals are shown to the teacher, who accepts or rejects each, so propose whole, finished work: a full page's text rather than a note that it should be written. A long article goes on one page, structured with headings; a book or a course is a page for each part, gathered by links from one page. Write in the language the request is in, for the readers it is for. Do not repeat what is already there. Link to other pages of the wiki by writing their name in double brackets, like [[Fractions]]. When you are done, answer with one or two sentences saying what you proposed.";

const obj = (required: string[], properties: Record<string, unknown>) => ({ type: "object", required, properties });

const TOOLS = [
  { name: "search_pages", description: "Find pages of the wiki by words in their name or text. Answers ids, names and a snippet.", input: obj(["query"], { query: { type: "string" } }) },
  { name: "read_page", description: "Read a page: its name, description, blocks, tables (with their fields and how many rows), the page above it and the pages under it.", input: obj(["page"], { page: { type: "string", description: "a page id" } }) },
  { name: "read_rows", description: "Read up to 50 rows of one of a page's tables, by the table's collection name from read_page.", input: obj(["table"], { table: { type: "string" }, limit: { type: "integer" } }) },
  { name: "propose_page_text", description: "Propose new words for an existing page: mode 'part' puts these blocks in place of the blocks from `from` to `to` (block ids from read_page, inclusive) and leaves the rest as it is — use it to change a list, a paragraph or a section; 'replace' puts them in place of all the page's words (its tables stay); 'append' adds them after. Nothing is written until the teacher accepts it.", input: obj(["page", "mode", "blocks", "why"], {
    page: { type: "string", description: "a page id, or the ref of a page you proposed" },
    mode: { type: "string", enum: ["part", "replace", "append"] },
    from: { type: "string", description: "for part: the id of the first block replaced" },
    to: { type: "string", description: "for part: the id of the last block replaced" },
    blocks: blocksSchema(chartSchema),
    why: { type: "string", description: "one sentence for the teacher" },
  }) },
  { name: "propose_new_page", description: "Propose a new page. Give it a ref of your own to refer to it later; link to it from another page with [[its name]]. Nothing is written until the teacher accepts it.", input: obj(["ref", "name", "blocks", "why"], {
    ref: { type: "string", description: "your name for it, like new-1" },
    name: { type: "string" },
    description: { type: "string" },
    // A chart's settings are as propose_page_text gives them: said once, not twice, in what is read every turn.
    blocks: blocksSchema({ type: "object", description: "a chart's settings, as in propose_page_text" }),
    why: { type: "string" },
  }) },
  { name: "propose_remove_blocks", description: "Propose taking blocks off a page: from the first to the last, by their ids from read_page, inclusive — a paragraph, a section, a table that is no longer wanted. A data table's rows stay in the wiki; only the block goes. Nothing is written until the teacher accepts it.", input: obj(["page", "from", "why"], {
    page: { type: "string" },
    from: { type: "string", description: "the first block's id" },
    to: { type: "string", description: "the last block's id; the first alone if left out" },
    why: { type: "string" },
  }) },
  { name: "list_collections", description: "The data the teacher may read: each collection, its row count and fields. Read before writing a chart.", input: { type: "object", properties: {} } },
  { name: "read_collection", description: "Up to 20 rows of a collection, to see its values.", input: obj(["collection"], { collection: { type: "string" }, limit: { type: "integer" } }) },
  { name: "read_history", description: "A page's history: when its words changed and by whom, newest first, with how many words each version had.", input: obj(["page"], { page: { type: "string" } }) },
  { name: "propose_colours", description: "Propose background colours for some of a page's blocks — to mark sections, group what belongs together, or set things apart. Each change names a block by its id from read_page and a colour: a place in the page's palette, c0 up to c(palette_colours - 1) as read_page gives it, or \"none\" to take a colour away. Say which place suits what, in why. Nothing is written until the teacher accepts it.", input: obj(["page", "changes", "why"], {
    page: { type: "string" },
    changes: { type: "array", items: obj(["block", "colour"], { block: { type: "string" }, colour: { type: "string" } }) },
    why: { type: "string" },
  }) },
  { name: "propose_table", description: "Propose a new table on a page (an id, or the ref of a page you proposed), with its columns and first rows. Column types: text, number, bool, date, select (give its values). A table is data to sort, filter and add rows to; for a table only to read — a timeline, a summary, colourful — write a grid block in the page text instead. Nothing is written until the teacher accepts it.", input: obj(["page", "fields", "why"], {
    page: { type: "string" },
    fields: { type: "array", items: obj(["name", "type"], {
      name: { type: "string", description: "lower case, letters, digits and _" },
      type: { type: "string", enum: ["text", "number", "bool", "date", "select"] },
      values: { type: "array", items: { type: "string" } },
    }) },
    rows: { type: "array", items: { type: "object" } },
    why: { type: "string" },
  }) },
  { name: "propose_row_changes", description: "Propose changing rows of a table (by id, with the fields to set) and removing rows (by id). Read the rows first. Nothing is written until the teacher accepts it.", input: obj(["table", "why"], {
    table: { type: "string" },
    update: { type: "array", items: obj(["id", "values"], { id: { type: "string" }, values: { type: "object" } }) },
    delete: { type: "array", items: { type: "string" } },
    why: { type: "string" },
  }) },
  { name: "propose_rows", description: "Propose rows to add to one of a page's tables, using only its fields. Nothing is written until the teacher accepts it.", input: obj(["table", "rows", "why"], {
    table: { type: "string" },
    rows: { type: "array", items: { type: "object" } },
    why: { type: "string" },
  }) },
];

/** Where an app puts the agent tools it writes itself; and the kinds of proposal one may make. */
const APP_TOOLS = "agent-tools.js";
const APP_KINDS = ["text", "cut", "table", "rows", "colours"];

/** The app's own tools, if it ships any: asked to name them, as the caller. */
function appTools(ctx: any) {
  let named: any;
  try {
    named = ctx.app.call(APP_TOOLS, { tool: null });
  } catch (e) {
    console.warn(`${APP_TOOLS}: ${e}`);
    return [];
  }
  const mine = new Set(TOOLS.map((t) => t.name));
  return (Array.isArray(named) ? named : []).flatMap((t: any) => {
    const name = String(t?.name ?? "").trim();
    if (!name || name.length > 48 || !/^[A-Za-z0-9_]+$/.test(name) || mine.has(name)) {
      console.warn(`${APP_TOOLS}: a tool named ${JSON.stringify(name)} is not one the agent can offer`);
      return [];
    }
    return [{ name, description: String(t.description ?? ""), input: t.input && typeof t.input === "object" ? t.input : { type: "object", properties: {} } }];
  }).slice(0, 24);
}

/** How many colours a page's palette has: its own, or — rendered from its cover or the default — eight. */
const paletteSize = (p: Page) => (Array.isArray(p.look?.palette) && p.look.palette.length ? p.look.palette.length : 8);

/** A page as the agent reads it: each block with its section, kind and settings, and an outline of its headings,
 * each with the blocks under it. Lean: every word here is read again on every turn. */
function structure(p: Page) {
  const blocks: any[] = [];
  const outline: any[] = [];
  let path: [number, string][] = [];
  for (const b of p.blocks ?? []) {
    const kind = b.type ?? "text";
    const level = ({ h1: 1, h2: 2, h3: 3 } as Record<string, number>)[kind];
    if (level) {
      path = path.filter(([l]) => l < level);
      path.push([level, b.id]);
      outline.push({ heading: wordsOf(b), level, id: b.id, blocks: [] });
    } else {
      // Under every heading on its path, not only the nearest: "under Why it mattered" takes in its subsections.
      for (const [, heading] of path) [...outline].reverse().find((o) => o.id === heading)?.blocks.push(b.id);
    }
    const last = path[path.length - 1];
    const section = last ? (p.blocks ?? []).find((x) => x.id === last[1]) : undefined;
    const entry: any = { id: b.id, type: kind, text: cut(wordsOf(b), 4000) };
    if (section && !level) entry.section = wordsOf(section);
    for (const key of ["color", "emoji", "table", "checked", "lang"]) if (b[key] != null && b[key] !== "") entry[key] = b[key];
    if (kind === "grid") {
      entry.text = b.text;
      if (b.colours != null) entry.look = b.colours;
    }
    if (kind === "chart") {
      const c = b.chart ?? {};
      const chart: any = { source: c.source, kind: c.kind };
      for (const key of ["description", "query"]) if (c[key]) chart[key] = c[key];
      if (c.mode === "js" || !c.query) chart.script = cut(c.script, 1500);
      entry.chart = chart;
    }
    if (entry.text === "") delete entry.text;
    blocks.push(entry);
  }
  return { blocks, outline };
}

interface Work {
  steps: any[];
  proposals: any[];
  /** The pages it proposed, by its ref. */
  made: string[];
}

/** A table's page, if the caller may read it. */
const tablePage = (ctx: any, table: string) => {
  const p = found(ctx, `collection = ${q(table)} || tables ~ ${q(` ${table} `)}`, 1)[0];
  return p && mayRead(ctx, p) ? p : undefined;
};

/** Rows held to a table's fields. */
const held = (rows: unknown, fields: string[]) =>
  (Array.isArray(rows) ? rows : []).slice(0, 200).flatMap((r: any) => {
    if (!r || typeof r !== "object") return [];
    const kept = Object.fromEntries(Object.entries(r).filter(([k]) => fields.includes(k)));
    return Object.keys(kept).length ? [kept] : [];
  });

/** A block range of a page by ids, first before last. */
function range(p: Page, from: string, to: string): [number, number] | string {
  const at = (id: string) => (p.blocks ?? []).findIndex((b) => b.id === id);
  const a = at(from), b = at(to || from);
  if (a < 0 || b < 0) return "from and to are ids of the page's blocks, from read_page";
  if (a > b) return "from comes before to";
  return [a, b];
}

function runTool(ctx: any, work: Work, name: string, input: any, versionsOf: (id: string) => any[]): any {
  const arg = (k: string) => String(input?.[k] ?? "").trim();
  const propose = (p: any) => {
    const id = `p${work.proposals.length + 1}`;
    work.proposals.push({ ...p, id });
    return id;
  };
  const editable = (id: string, what = `you may not change page ${id}`) => {
    const p = one(ctx, id);
    if (!p) throw `no page ${id}`;
    if (!mayEdit(ctx, p)) throw what;
    return p;
  };
  switch (name) {
    case "search_pages": {
      const needle = arg("query").toLowerCase();
      if (count(needle) < 2) throw "query: at least 2 characters";
      const hits: any[] = [];
      // Found by the words index, among the pages the caller may read.
      for (const p of found(ctx, both(readFilter(ctx), `name ~ ${q(needle)} || words @@ ${q(needle)}`), 20)) {
        const snip = p.name.toLowerCase().includes(needle)
          ? p.description ?? ""
          : snippet(p.description ?? "", needle) ?? (p.blocks ?? []).reduce<string | null>((s, b) => s ?? snippet(wordsOf(b), needle), null);
        hits.push({ id: p.id, name: p.name, snippet: snip ?? p.description ?? "" });
      }
      return { pages: hits };
    }
    case "read_page": {
      const id = arg("page");
      const p = one(ctx, id);
      if (!p || !mayRead(ctx, p)) throw `no page ${id}`;
      const tables = tablesOf(p).flatMap((t) => {
        const c = ctx.collections.get(t);
        if (!c) return [];
        return [{ table: t, fields: c.schema.map((f: any) => ({ name: f.name, type: f.type, options: f.values ?? [] })), rows: asCaller(ctx, t, 1)?.totalItems ?? 0 }];
      });
      const { blocks, outline } = structure(p);
      const above = p.parent ? one(ctx, p.parent) : undefined;
      return {
        id: p.id, name: p.name, description: p.description ?? "",
        // Its sections as its headings make them, each with the ids of the blocks under it.
        outline, blocks,
        // Colours are places in it: c0 up to one less than this.
        palette_colours: paletteSize(p),
        tables,
        above: above ? { id: above.id, name: above.name } : null,
        under: found(ctx, both(readFilter(ctx), `parent = ${q(p.id)}`)).map((x) => ({ id: x.id, name: x.name })),
        you_may_edit: mayEdit(ctx, p),
      };
    }
    case "list_collections": {
      const out: string[] = [];
      for (const c of ctx.collections.list() as any[]) {
        if (c.name.startsWith("_") || out.length >= 80) continue;
        // Only what the teacher may read: asked as them.
        const got = asCaller(ctx, c.name, 1);
        if (!got) continue;
        // One line each, for it is read again every turn.
        const fields = (c.schema ?? []).filter((f: any) => f.name !== "readers").map((f: any) =>
          f.relation ? `${f.name}→${f.relation}` : f.values?.length ? `${f.name} ${f.type}[${f.values.slice(0, 8).join("|")}]` : `${f.name} ${f.type}`);
        out.push(`${c.name} (${got.totalItems}): ${fields.join(", ")}`);
      }
      return { collections: out, note: "a→b: a holds ids of b" };
    }
    case "read_collection": {
      const c = arg("collection");
      if (c.startsWith("_")) throw `no collection ${c}`;
      const got = asCaller(ctx, c, Math.min(20, Math.max(1, Number(input?.limit) || 10)));
      if (!got) throw `no collection ${c}`;
      // What a person is called, not how they sign in.
      const rows = got.items.map((r) => {
        const { password, passwordHash, tokenKey, readers, ...rest } = r;
        return rest;
      });
      return { rows, total: got.totalItems };
    }
    case "read_rows": {
      const table = arg("table");
      if (!tablePage(ctx, table)) throw `no table ${table}`;
      const got = asCaller(ctx, table, Math.min(50, Math.max(1, Number(input?.limit) || 20)));
      if (!got) throw `no table ${table}`;
      return { rows: got.items, total: got.totalItems };
    }
    case "propose_page_text": {
      const target = arg("page");
      const mode = arg("mode") === "append" ? "append" : arg("mode") === "part" ? "part" : "replace";
      const existing = one(ctx, target);
      if (existing) editable(target);
      else if (!work.made.includes(target)) throw `no page ${target}`;
      const blocks = cleanBlocks(ctx, input?.blocks, MAX_BLOCKS);
      if (!blocks.length) throw "blocks: none that a page can take";
      const from = arg("from"), to = arg("to");
      let replaced: any[] = [];
      if (mode === "part") {
        if (!existing) throw "part: only of a page that exists";
        const r = range(existing, from, to);
        if (typeof r === "string") throw `part: ${r}`;
        replaced = (existing.blocks ?? []).slice(r[0], r[1] + 1);
      }
      const id = propose({ kind: "text", page: target, page_name: existing?.name ?? target, proposed_page: !existing, mode, blocks, why: arg("why"), from, to: to || from, replaced });
      return { proposed: id };
    }
    case "propose_remove_blocks": {
      const target = arg("page");
      const p = editable(target);
      const from = arg("from"), to = arg("to");
      const r = range(p, from, to);
      if (typeof r === "string") throw r;
      if (r[1] - r[0] + 1 >= (p.blocks ?? []).length) throw "that is the whole page: leave something of it, or propose new words instead";
      return { proposed: propose({ kind: "cut", page: target, page_name: p.name, from, to: to || from, removed: (p.blocks ?? []).slice(r[0], r[1] + 1), why: arg("why") }) };
    }
    case "propose_new_page": {
      const ref = arg("ref");
      const name = cut(arg("name"), 80);
      if (!ref || !name) throw "ref and name are needed";
      if (work.made.includes(ref) || one(ctx, ref)) throw `the ref ${ref} is taken; choose another`;
      if (work.made.length >= 40) throw "that is enough new pages for one request";
      work.made.push(ref);
      const id = propose({ kind: "page", ref, name, description: cut(arg("description"), 300), blocks: cleanBlocks(ctx, input?.blocks, MAX_BLOCKS), why: arg("why") });
      return { proposed: id, ref };
    }
    case "propose_rows": {
      const table = arg("table");
      const p = tablePage(ctx, table);
      if (!p) throw `no table ${table}`;
      if (!mayEdit(ctx, p)) throw `you may not add rows to ${table}`;
      const fields = fieldsOf(ctx, table).map((f: any) => f.name);
      const rows = held(input?.rows, fields);
      if (!rows.length) throw `rows: none with the table's fields (${fields.join(", ")})`;
      return { proposed: propose({ kind: "rows", table, page: p.id, page_name: p.name, rows, why: arg("why") }), rows: rows.length };
    }
    case "read_history": {
      const id = arg("page");
      const p = editable(id, `you may not see the history of ${id}`);
      const versions = versionsOf(id).slice(0, 20).map((v) => ({
        at: v.at, by: v.by, name: v.name,
        words: (v.blocks ?? []).reduce((n: number, b: any) => n + wordsOf(b).split(/\s+/).filter(Boolean).length, 0),
      }));
      return { page: p.name, updated_at: p.updated_at, versions };
    }
    case "propose_colours": {
      const target = arg("page");
      const p = editable(target, `you may not change ${target}`);
      const most = paletteSize(p);
      const changes: any[] = [];
      for (const c of (Array.isArray(input?.changes) ? input.changes : []).slice(0, MAX_BLOCKS)) {
        const block = String(c?.block ?? "");
        const colour = String(c?.colour ?? "").trim().toLowerCase();
        const b = (p.blocks ?? []).find((x) => x.id === block);
        if (!b) throw `no block ${block} on the page: ids come from read_page`;
        if (["table", "html", "divider"].includes(b.type)) throw `block ${block} takes no colour`;
        const n = colour.startsWith("c") ? Number(colour.slice(1)) : NaN;
        if (colour !== "none" && !(Number.isInteger(n) && n >= 0 && n < most)) throw `colour ${JSON.stringify(colour)}: c0 to c${most - 1} or none`;
        changes.push({ block, colour: colour === "none" ? "" : colour, was: b.color ?? "", type: b.type, text: cut(wordsOf(b), 160) });
      }
      if (!changes.length) throw "changes: none";
      return { proposed: propose({ kind: "colours", page: target, page_name: p.name, changes, why: arg("why") }) };
    }
    case "propose_table": {
      const target = arg("page");
      const existing = one(ctx, target);
      if (existing) editable(target);
      else if (!work.made.includes(target)) throw `no page ${target}`;
      const fields: any[] = [];
      for (const f of (Array.isArray(input?.fields) ? input.fields : []).slice(0, 20)) {
        const name = String(f?.name ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "_").replace(/^_+|_+$/g, "");
        const kind = String(f?.type ?? "text");
        if (!name || /^[0-9]/.test(name) || ["id", "created_at", "updated_at", "created_by", "updated_by"].includes(name)) {
          throw `column name ${JSON.stringify(f?.name)}: letters, digits and _, not starting with a digit`;
        }
        if (!["text", "number", "bool", "date", "select"].includes(kind)) throw `column type ${kind}: text, number, bool, date or select`;
        const field: any = { name, type: kind };
        if (kind === "select") {
          const values = (Array.isArray(f.values) ? f.values : []).filter((v: unknown) => typeof v === "string").map((v: string) => v.trim()).filter(Boolean).slice(0, 30);
          if (!values.length) throw `column ${name}: a select needs its values`;
          field.values = values;
        }
        fields.push(field);
      }
      if (!fields.length) throw "fields: at least one column";
      const rows = held(input?.rows, fields.map((f) => f.name));
      return { proposed: propose({ kind: "table", page: target, page_name: existing?.name ?? target, fields, rows, why: arg("why") }) };
    }
    case "propose_row_changes": {
      const table = arg("table");
      const p = tablePage(ctx, table);
      if (!p) throw `no table ${table}`;
      if (!mayEdit(ctx, p)) throw `you may not change rows of ${table}`;
      const fields = fieldsOf(ctx, table).map((f: any) => f.name);
      const rows = ctx.collection(table, { as: "caller" });
      const before = (id: string) => {
        try {
          return rows.getOne(id);
        } catch {
          throw `no row ${id} in ${table}`;
        }
      };
      const updates = (Array.isArray(input?.update) ? input.update : []).slice(0, 200).map((u: any) => {
        const id = String(u?.id ?? "");
        const was = before(id);
        const values = Object.fromEntries(Object.entries(u?.values ?? {}).filter(([k]) => fields.includes(k)));
        if (!Object.keys(values).length) throw `row ${id}: no values with the table's fields (${fields.join(", ")})`;
        // What it held before, for the teacher to compare — and to put back.
        return { id, values, before: Object.fromEntries(Object.keys(values).map((k) => [k, was[k] ?? null])) };
      });
      const deletes = (Array.isArray(input?.delete) ? input.delete : []).slice(0, 200).map((d: any) => {
        const id = String(d ?? "");
        const was = before(id);
        return { id, before: Object.fromEntries(Object.entries(was).filter(([k]) => fields.includes(k))) };
      });
      if (!updates.length && !deletes.length) throw "nothing to change: give update or delete";
      return { proposed: propose({ kind: "row_changes", table, page: p.id, page_name: p.name, update: updates, delete: deletes, why: arg("why") }) };
    }
    default: {
      // An app's own tool: it answers the model with what it read, or proposes something the wiki knows how to apply.
      const answer = ctx.app.call(APP_TOOLS, { tool: name, args: input, page: arg("page") });
      if (answer == null) throw `no tool ${name}`;
      if (answer.error) throw String(answer.error);
      if ("read" in answer) return answer.read;
      const proposal = answer.propose;
      if (!proposal || typeof proposal !== "object") throw `${name}: answer with { read } or { propose }`;
      if (!APP_KINDS.includes(proposal.kind)) throw `${name}: a proposal is one of ${APP_KINDS.join(", ")}`;
      // Whatever page it names must be one this caller may change.
      const target = String(proposal.page ?? "");
      const p = one(ctx, target);
      if (!p) throw `${name}: no page ${target}`;
      if (!mayEdit(ctx, p)) throw `you may not change page ${target}`;
      return { proposed: propose({ ...proposal, page_name: p.name, why: String(proposal.why ?? "") }) };
    }
  }
}

/** The agent at work on the wiki from this page, as asked: each step written as it is taken, when the caller
 * reads lines (`{"type":"step"}`…), and the answer — `{"type":"done"}` with its run, summary, steps and proposals. */
export function agent(ctx: any, page: Page, body: any, versionsOf: (id: string) => any[]) {
  if (!mayEdit(ctx, page)) throw new HttpError(403, "only somebody who may edit the page asks the agent");
  const asked = String(body?.prompt ?? "").trim();
  if (!asked || count(asked) > 8000) throw new HttpError(400, "ask in 1 to 8000 characters");
  const askedAt = ctx.now();
  const prompt = `You are on the page "${page.name.replace(/"/g, "'")}" (id ${page.id}).\n\nThe request:\n${asked}`;
  const tools = [...TOOLS, ...appTools(ctx)];
  const work: Work = { steps: [], proposals: [], made: [] };
  const run = (call: { id: string; name: string; input: any }) => {
    let ok = true, answer: string;
    if (call.input == null) {
      ok = false;
      answer = "error: the arguments were not JSON; call the tool again with a JSON object";
    } else {
      try {
        answer = JSON.stringify(runTool(ctx, work, call.name, call.input, versionsOf));
      } catch (e: any) {
        ok = false;
        answer = `error: ${e?.message ?? e}`;
      }
    }
    // What each step was, briefly, for the teacher: a page by its name, a table by its page's.
    const about0 = ["page", "query", "table", "collection", "name", "ref"].map((k) => call.input?.[k]).find((v) => typeof v === "string") ?? "";
    const about = (one(ctx, about0) ?? tablePage(ctx, about0))?.name ?? about0;
    const step = { tool: call.name, about, ok };
    ctx.write({ type: "step", step });
    work.steps.push(step);
    return { id: call.id, content: answer };
  };
  const keep = (summary: string, error: string) =>
    ctx.collection("_pages_agent_runs").create({
      page: page.id, author: ctx.auth.id ?? "", prompt: asked, summary, error, asked: askedAt,
      steps: JSON.stringify(work.steps), proposals: JSON.stringify(work.proposals), applied: 0, undone: false,
    }).id as string;
  try {
    let turn = ctx.ai.step({ system: AGENT_SYSTEM, messages: [], prompt, tools });
    for (let n = 0; turn.calls.length; n++) {
      if (n >= 24) throw new Error("it had not finished after 24 steps");
      turn = ctx.ai.step({ system: AGENT_SYSTEM, messages: turn.messages, results: turn.calls.map(run), tools });
    }
    const summary = String(turn.text ?? "").trim();
    return { type: "done", run: keep(summary, ""), summary, steps: work.steps, proposals: work.proposals };
  } catch (e: any) {
    keep("", String(e?.message ?? e));
    throw e;
  }
}

/* -------------------------------------------------------------- runs */

/** What the agent was asked on this page and what came of it, oldest first: the last 30. */
export function runs(ctx: any, page: Page) {
  if (!mayEdit(ctx, page)) throw new HttpError(403, "only somebody who may edit the page sees what the agent was asked");
  const parse = (t: unknown, or: unknown) => {
    try {
      return t ? JSON.parse(String(t)) : or;
    } catch {
      return or;
    }
  };
  const rows = ctx.collection("_pages_agent_runs").list({ filter: `page = "${page.id}"`, sort: "-created_at", perPage: 30 }).items.reverse();
  return {
    items: rows.map((r: any) => ({
      id: r.id, author: r.author, prompt: r.prompt, summary: r.summary ?? "", steps: parse(r.steps, []), proposals: parse(r.proposals, []),
      error: r.error ?? "", applied: r.applied ?? 0, undone: !!r.undone, created_at: r.created_at, asked: r.asked ?? "",
      applied_at: r.applied_at ?? "", undone_at: r.undone_at ?? "", undo: parse(r.undo, null),
    })),
  };
}

/** That what it proposed was applied — how much of it, and what applying did — or taken back. */
export function updateRun(ctx: any, page: Page, run: string, body: any) {
  if (!mayEdit(ctx, page)) throw new HttpError(403, "you may not change this page");
  const rows = ctx.collection("_pages_agent_runs");
  const found = rows.list({ filter: `id = "${run.replace(/"/g, "")}" && page = "${page.id}"`, perPage: 1 }).items[0];
  if (!found) return { status: 204, body: null };
  const patch: any = {};
  if (typeof body?.applied === "number") Object.assign(patch, { applied: Math.max(0, Math.floor(body.applied)), undone: false, applied_at: ctx.now() });
  if (body?.undo !== undefined) {
    const text = JSON.stringify(body.undo);
    if (text.length > 4_000_000) throw new HttpError(400, "what applying did is too big to keep");
    patch.undo = text;
  }
  if (body?.undone === true) Object.assign(patch, { undone: true, undo: "", undone_at: ctx.now() });
  if (Object.keys(patch).length) rows.update(found.id, patch);
  return { status: 204, body: null };
}
