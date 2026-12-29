/**
 * A place in code as it is served, back to the file and line as they were written, by the inline source map the
 * server appends while developing. For a play that fails: the line of the story file it failed on, as the Tests
 * view shows it.
 */

const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const vlq = (segment: string) => {
  const out: number[] = [];
  let value = 0;
  let shift = 0;
  for (const ch of segment) {
    const d = digits.indexOf(ch);
    value += (d & 31) << shift;
    if (d & 32) shift += 5;
    else {
      out.push(value & 1 ? -(value >> 1) : value >> 1);
      value = 0;
      shift = 0;
    }
  }
  return out;
};

/** A served file's map: its sources, and each served line's mappings as [served column, source, source line], from 1. */
type Map = { sources: string[]; lines: [number, number, number][][] };
const maps = new globalThis.Map<string, Promise<Map | null>>();

const read = (url: string): Promise<Map | null> => {
  let got = maps.get(url);
  if (!got) {
    got = fetch(url)
      .then((r) => (r.ok ? r.text() : ""))
      .then((text) => {
        const at = text.lastIndexOf("//# sourceMappingURL=data:");
        if (at < 0) return null;
        const encoded = text.slice(at).split("base64,")[1]?.split(/\s/)[0];
        if (!encoded) return null;
        const map = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))));
        const lines: Map["lines"] = [];
        let source = 0;
        let srcLine = 0;
        for (const line of String(map.mappings).split(";")) {
          let col = 0;
          const row: [number, number, number][] = [];
          for (const seg of line.split(",")) {
            if (!seg) continue;
            const v = vlq(seg);
            col += v[0]!;
            if (v.length >= 4) {
              source += v[1]!;
              srcLine += v[2]!;
              row.push([col + 1, source, srcLine + 1]);
            }
          }
          lines.push(row);
        }
        return { sources: (map.sources ?? []).map(String), lines };
      })
      .catch(() => null);
    maps.set(url, got);
  }
  return got;
};

/** The file and line as written for `line:column` of the file as served; null when it has no map. */
export async function written(url: string, line: number, column: number): Promise<{ source: string; line: number } | null> {
  const map = await read(url);
  const row = map?.lines[line - 1];
  if (!map || !row?.length) return null;
  let best = row[0]!;
  for (const m of row) if (m[0] <= column) best = m;
  return { source: map.sources[best[1]] ?? "", line: best[2] };
}

/** Where in a story file (`components/greet.stories.tsx`) an error was thrown, as written: its first frame there. */
export async function lineIn(error: unknown, path: string): Promise<number | null> {
  const stack = String((error as Error)?.stack ?? "");
  const stem = path.replace(/\.[jt]sx?$/, "").split("/").pop()!;
  for (const m of stack.matchAll(/(https?:\/\/[^\s()@]+?):(\d+):(\d+)/g)) {
    const at = await written(m[1]!, Number(m[2]), Number(m[3]));
    if (at && at.source.replace(/\\/g, "/").includes(stem)) return at.line;
  }
  return null;
}
