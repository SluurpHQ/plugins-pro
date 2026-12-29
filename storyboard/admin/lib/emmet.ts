/**
 * Emmet's abbreviations, the part people type: `ul>li.item*3`, `div#main.box`,
 * `nav>a{Home}+a{About}`, `li.row-$*2`, `div>p^span`, `(header>h1)+main`.
 * Expanded as React JSX (`className`, self-closing void tags), indented under the line
 * it is on. `null` when the text is not an abbreviation worth expanding.
 */

type El = { tag: string; id?: string; classes: string[]; attrs: string[]; text?: string; children: El[]; count: number };

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/** The abbreviation just before the caret: what Tab would expand. */
export function abbreviationBefore(line: string): string {
  // Brackets and braces may hold spaces; outside them, a space ends it.
  let depth = 0;
  let i = line.length;
  while (i > 0) {
    const c = line[i - 1];
    if (c === "}" || c === "]" || c === ")") depth++;
    else if (c === "{" || c === "[" || c === "(") {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && !/[\w.#>*+^$:@!-]/.test(c)) break;
    i--;
  }
  const abbr = line.slice(i);
  // `<div>ul>li`: the `div>` is the end of a tag written, not the abbreviation.
  return line[i - 1] === "<" ? abbr.slice(abbr.indexOf(">") + 1) : abbr;
}

/**
 * The abbreviation expanded; `known` says which bare words are tags (an HTML
 * element, a kit component), so an ordinary word is left alone.
 */
export function expand(abbr: string, indent: string, known: (tag: string) => boolean): { text: string; caret: number } | null {
  if (!abbr || /^\d/.test(abbr)) return null;
  let roots: El[];
  try {
    const p = new Reader(abbr);
    roots = p.list();
    if (p.i !== abbr.length) return null;
  } catch {
    return null;
  }
  const first = roots[0];
  if (!first) return null;
  // A lone word is only expanded when it is a tag: `hello` stays `hello`.
  const lone = roots.length === 1 && !first.children.length && first.count === 1 && !first.classes.length && !first.id && !first.attrs.length && first.text === undefined;
  if (lone && !known(first.tag)) return null;
  // Starting with a word that is no tag (`foo>bar`), it is most likely prose.
  if (!known(first.tag) && /^[a-z]/.test(abbr)) return null;
  const out: string[] = [];
  let caret = -1;
  const mark = (s: string) => {
    if (caret < 0) caret = out.join("").length + s.length;
  };
  const write = (els: El[], pad: string, top: boolean) => {
    els.forEach((e) => {
      for (let n = 1; n <= e.count; n++) {
        const num = (s: string) => s.replace(/(\$+)/g, (m) => String(n).padStart(m.length, "0"));
        const head = [
          e.tag,
          ...(e.id ? [`id="${num(e.id)}"`] : []),
          ...(e.classes.length ? [`className="${e.classes.map(num).join(" ")}"`] : []),
          ...e.attrs.map(num),
        ].join(" ");
        const lead = top && out.length === 0 ? "" : pad;
        if (out.length) out.push("\n");
        if (VOID.has(e.tag) || (/^[A-Z]/.test(e.tag) && !e.children.length && e.text === undefined)) {
          out.push(`${lead}<${head} />`);
          continue;
        }
        if (e.children.length) {
          out.push(`${lead}<${head}>${e.text !== undefined ? num(e.text) : ""}`);
          write(e.children, `${pad}  `, false);
          out.push(`\n${pad}</${e.tag}>`);
        } else {
          const open = `${lead}<${head}>`;
          if (e.text !== undefined) out.push(`${open}${num(e.text)}</${e.tag}>`);
          else {
            mark(open);
            out.push(`${open}</${e.tag}>`);
          }
        }
      }
    });
  };
  write(roots, indent, true);
  const text = out.join("");
  return { text, caret: caret < 0 ? text.length : caret };
}

class Reader {
  i = 0;
  s: string;
  constructor(s: string) {
    this.s = s;
  }

  /** Siblings joined by `+`, each with its children after `>`; `^` climbs. */
  list(): El[] {
    const top: El[] = [];
    // A stack of the lists being filled: `>` goes into the last element, `^` back out.
    const stack: El[][] = [top];
    let last: El | null = null;
    for (;;) {
      const group = this.s[this.i] === "(";
      let made: El[];
      if (group) {
        this.i++;
        made = this.list();
        if (this.s[this.i] !== ")") throw new Error(") expected");
        this.i++;
        const times = this.times();
        const copies: El[] = [];
        for (let n = 0; n < times; n++) copies.push(...made.map((e) => ({ ...e, count: e.count })));
        made = copies;
      } else made = [this.element()];
      stack.at(-1)!.push(...made);
      last = made.at(-1) ?? last;
      const op = this.s[this.i];
      if (op === "+") {
        this.i++;
      } else if (op === ">") {
        this.i++;
        stack.push(last!.children);
      } else if (op === "^") {
        while (this.s[this.i] === "^") {
          this.i++;
          if (stack.length > 1) stack.pop();
        }
      } else return top;
    }
  }

  element(): El {
    // No tag, as in `.box` or `#main`: a div.
    const tag = this.take(/^[A-Za-z][\w-]*/) || "div";
    const el: El = { tag, classes: [], attrs: [], children: [], count: 1 };
    for (;;) {
      const c = this.s[this.i];
      if (c === ".") {
        this.i++;
        el.classes.push(this.take(/^[\w$:/@-]+/));
      } else if (c === "#") {
        this.i++;
        el.id = this.take(/^[\w$-]+/);
      } else if (c === "[") {
        const end = this.s.indexOf("]", this.i);
        if (end < 0) throw new Error("] expected");
        for (const a of this.s.slice(this.i + 1, end).match(/[\w:-]+(?:=(?:"[^"]*"|'[^']*'|\{[^}]*\}|[^\s]+))?/g) ?? []) {
          el.attrs.push(/=[^"'{]/.test(a) ? a.replace(/=(.*)$/, '="$1"') : a);
        }
        this.i = end + 1;
      } else if (c === "{") {
        const end = this.s.indexOf("}", this.i);
        if (end < 0) throw new Error("} expected");
        el.text = this.s.slice(this.i + 1, end);
        this.i = end + 1;
      } else if (c === "*") {
        el.count = this.times();
      } else return el;
    }
  }

  times(): number {
    if (this.s[this.i] !== "*") return 1;
    this.i++;
    const n = Number(this.take(/^\d+/));
    if (!n || n > 100) throw new Error("count expected");
    return n;
  }

  take(re: RegExp): string {
    const m = re.exec(this.s.slice(this.i));
    const got = m?.[0] ?? "";
    this.i += got.length;
    return got;
  }
}
