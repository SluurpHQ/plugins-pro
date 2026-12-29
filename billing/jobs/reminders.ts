// Payment reminders by email, at the hour the settings say (every hour it is asked whether this is the one).
import { settings } from "../server/core.ts";
import { sendDueReminders } from "../server/reminders.ts";

export const schedule = "0 * * * *";

export default (ctx: any) => {
  const r = settings(ctx).reminders;
  if (r.after_days <= 0) return { done: "reminders are off" };
  if (new Date(ctx.now()).getUTCHours() !== Math.min(23, Math.max(0, Number(r.hour ?? 8)))) return { done: "not the hour" };
  return { done: sendDueReminders(ctx) };
};
