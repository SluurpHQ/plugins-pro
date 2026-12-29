// The day's letter of what happened on pages, to those who asked for one (see server/mail.ts).
import { digests } from "../server/mail.ts";

export const schedule = "0 7 * * *";

export default (ctx: any) => ({ done: digests(ctx) });
