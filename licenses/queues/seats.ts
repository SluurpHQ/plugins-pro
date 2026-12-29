// Seats asked for by another plugin (the Store's "more computers" add-on, paid; or taken back, refunded): added to the
// key whose licence id is `ref` (or, kept without it by an older Store, the `key` itself) - the same key, active on that
// many more computers.
import { addSeats } from "../server/core.ts";

export default (ctx: any) => {
  const b = ctx.body.payload ?? {};
  const l = addSeats(ctx, String(b.ref ?? ""), Number(b.add), String(b.key ?? ""));
  return { seats: l.details?.seats ?? 1 };
};
