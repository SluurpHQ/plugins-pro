// What the caller may pin of the pages: every page they may read, and the ones they made, which stay in their list.
import { readFilter } from "./server/core.ts";

export const rule = "";
export const runAs = "system";

export default (ctx: any) => {
  const ids = (filter: string) => {
    const out: string[] = [];
    for (let page = 1; ; page++) {
      const got = ctx.collection("_pages").list({ filter, sort: "position", page, perPage: 500, skipTotal: true }).items;
      out.push(...got.map((r: any) => r.id));
      if (got.length < 500) return out;
    }
  };
  return {
    kind: "page",
    readable: ids(readFilter(ctx)),
    kept: ctx.auth.id ? ids(`maker = "${String(ctx.auth.id).replace(/"/g, "")}"`) : [],
  };
};
