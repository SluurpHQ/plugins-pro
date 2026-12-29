// `ctx.plugins.call("payments", "confirm", { id })`: a payment's standing asked of its provider again, back from its
// page: `paid`, `pending` or `failed`. Only the plugin it was for may ask.
import { confirm, get } from "../server/core.ts";

export const rule = "";
export const runAs = "system";

export default async (ctx: any) => {
  const id = String(ctx.body?.id ?? "");
  const row = get(ctx, id);
  if (!row || row.purpose !== `plugin:${ctx.query?.from ?? ""}`) throw new HttpError(404, `no payment ${id}`);
  return confirm(ctx, id);
};
