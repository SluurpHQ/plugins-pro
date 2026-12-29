/**
 * The Playground's code, laid out as Prettier would lay out JSX: an element
 * on one line when it fits in 80 columns; else its opening tag on a line,
 * its children indented under it, its closing tag; and its attributes a line
 * each only when the opening tag alone is too long. Imports stay as they
 * are, one blank line after them. Expressions in `{…}` are kept as written.
 *
 * Small on purpose: markup is what the Playground holds. Code it cannot read
 * (a `const`, a function) comes back as it was, and `null` says so.
 */

type Node =
  | { kind: "element"; tag: string; attrs: string[]; children: Node[] }
  | { kind: "text"; text: string }
  | { kind: "expr"; code: string };

const WIDTH = 80;

export function formatJsx(code: string): string | null {
  const head = /^(?:\s*import\s[^;]*;)*/.exec(code)?.[0] ?? "";
  const imports = head.trim() ? head.trim().split(/;\s*/).filter(Boolean).map((l) => `${l.trim()};`).join("\n") : "";
  let nodes: Node[];
  try {
    nodes = new Parser(code.slice(head.length)).nodes();
  } catch {
    return null;
  }
  // Words outside any element are code this does not read (`const x = 1;`).
  if (nodes.some((n) => n.kind === "text" && n.text.trim())) return null;
  const body = nodes.map((n) => print(n, "")).filter(Boolean).join("\n");
  return `${imports ? `${imports}\n\n` : ""}${body}\n`;
}

class Parser {
  i = 0;
  s: string;
  constructor(s: string) {
    this.s = s;
  }

  nodes(until?: string): Node[] {
    const out: Node[] = [];
    while (this.i < this.s.length) {
      if (this.s.startsWith("</", this.i)) {
        if (until === undefined) throw new Error("stray closing tag");
        return out;
      }
      const c = this.s[this.i];
      if (c === "<") out.push(this.element());
      else if (c === "{") out.push({ kind: "expr", code: this.braces() });
      else {
        let j = this.i;
        while (j < this.s.length && this.s[j] !== "<" && this.s[j] !== "{") j++;
        const text = this.s.slice(this.i, j).replace(/\s+/g, " ");
        if (text.trim()) out.push({ kind: "text", text });
        else if (text && out.length) out.push({ kind: "text", text: " " });
        this.i = j;
      }
    }
    if (until !== undefined) throw new Error(`<${until}> is not closed`);
    return out;
  }

  element(): Node {
    this.i++; // <
    const tag = this.take(/^[\w.:-]*/);
    const attrs: string[] = [];
    for (;;) {
      this.space();
      if (this.s.startsWith("/>", this.i)) {
        this.i += 2;
        return { kind: "element", tag, attrs, children: [] };
      }
      if (this.s[this.i] === ">") {
        this.i++;
        const children = this.nodes(tag);
        this.i += 2; // </
        const closing = this.take(/^[\w.:-]*/);
        if (closing !== tag) throw new Error(`</${closing}> closes <${tag}>`);
        this.space();
        if (this.s[this.i] !== ">") throw new Error("closing tag not ended");
        this.i++;
        return { kind: "element", tag, attrs, children: trim(children) };
      }
      if (this.i >= this.s.length) throw new Error("tag not ended");
      if (this.s[this.i] === "{") {
        attrs.push(this.braces()); // {...spread}
        continue;
      }
      const name = this.take(/^[^\s=/>{]+/);
      if (!name) throw new Error("attribute expected");
      this.space();
      if (this.s[this.i] !== "=") {
        attrs.push(name);
        continue;
      }
      this.i++;
      this.space();
      const q = this.s[this.i];
      if (q === '"' || q === "'") {
        const end = this.s.indexOf(q, this.i + 1);
        if (end < 0) throw new Error("string not ended");
        attrs.push(`${name}=${this.s.slice(this.i, end + 1)}`);
        this.i = end + 1;
      } else if (q === "{") attrs.push(`${name}=${this.braces()}`);
      else throw new Error("value expected");
    }
  }

  /** `{…}` as written, braces balanced, strings and templates stepped over. */
  braces(): string {
    const start = this.i;
    let depth = 0;
    for (; this.i < this.s.length; this.i++) {
      const c = this.s[this.i];
      if (c === '"' || c === "'" || c === "`") {
        for (this.i++; this.i < this.s.length && this.s[this.i] !== c; this.i++) if (this.s[this.i] === "\\") this.i++;
      } else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        this.i++;
        return this.s.slice(start, this.i);
      }
    }
    throw new Error("{ not closed");
  }

  take(re: RegExp): string {
    const m = re.exec(this.s.slice(this.i));
    const got = m?.[0] ?? "";
    this.i += got.length;
    return got;
  }

  space() {
    while (/\s/.test(this.s[this.i] ?? "")) this.i++;
  }
}

/** Leading and trailing whitespace inside an element is only layout. */
const trim = (nodes: Node[]) => {
  const out = [...nodes];
  while (out[0]?.kind === "text" && !out[0].text.trim()) out.shift();
  while (out.at(-1)?.kind === "text" && !(out.at(-1) as { text: string }).text.trim()) out.pop();
  if (out[0]?.kind === "text") out[0] = { kind: "text", text: out[0].text.trimStart() };
  const last = out.at(-1);
  if (last?.kind === "text") out[out.length - 1] = { kind: "text", text: last.text.trimEnd() };
  return out;
};

/** A node on one line, or null when it cannot be (a multi-line expression). */
const flat = (n: Node): string | null => {
  if (n.kind === "text") return n.text;
  if (n.kind === "expr") return n.code.includes("\n") ? null : n.code;
  const open = `<${n.tag}${n.attrs.length ? ` ${n.attrs.join(" ")}` : ""}`;
  if (!n.children.length) return `${open} />`;
  const inner = n.children.map(flat);
  return inner.includes(null) ? null : `${open}>${inner.join("")}</${n.tag}>`;
};

function print(n: Node, indent: string): string {
  if (n.kind === "text") return `${indent}${n.text.trim()}`;
  if (n.kind === "expr") return n.code.split("\n").map((l, i) => (i ? l : indent + l)).join("\n");
  const one = flat(n);
  if (one !== null && indent.length + one.length <= WIDTH) return indent + one;
  const openLine = `${indent}<${n.tag}${n.attrs.length ? ` ${n.attrs.join(" ")}` : ""}`;
  const long = openLine.length + 2 > WIDTH && n.attrs.length > 0;
  const open = long ? `${indent}<${n.tag}\n${n.attrs.map((a) => `${indent}  ${a}`).join("\n")}\n${indent}` : openLine;
  if (!n.children.length) return `${open}${long ? "/>" : " />"}`;
  const inner = n.children.filter((c) => c.kind !== "text" || c.text.trim()).map((c) => print(c, `${indent}  `));
  return `${open}>\n${inner.join("\n")}\n${indent}</${n.tag}>`;
}
