// Pages keep in columns what SQL finds them by (see `columnsOf`): added, and filled for the pages there are.
import { stored } from "../server/core.ts";
import { columnsOf } from "../server/write.ts";

const FIELDS = [
  { name: "kind", type: "text" },
  { name: "collection", type: "text" },
  { name: "maker", type: "text" },
  { name: "read", type: "text" },
  { name: "edit", type: "text" },
  { name: "share", type: "text" },
  { name: "viewers", type: "text" },
  { name: "writers", type: "text" },
  { name: "tables", type: "text" },
  { name: "links", type: "text" },
  { name: "tags", type: "text" },
  { name: "words", type: "text", searchable: true },
  { name: "pub_words", type: "text", searchable: true },
  { name: "boards", type: "bool" },
];

export default (ctx: any) => {
  const pages = ctx.collections.get("_pages");
  const have = new Set(pages.schema.map((f: any) => f.name));
  ctx.collections.update("_pages", {
    schema: [...pages.schema, ...FIELDS.filter((f) => !have.has(f.name))],
    indexes: [...pages.indexes, { name: "by_collection", fields: ["collection"] }, { name: "by_share", fields: ["share"] }, { name: "by_read", fields: ["read"] }],
  });
  const rows = ctx.collection("_pages");
  for (const p of stored(ctx)) rows.update(p.id, columnsOf(ctx, p));
};
