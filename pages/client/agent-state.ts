/**
 * Whether the page's agent is open, and what is handed to it: apart from
 * the agent itself (`agent.tsx`), whose code is fetched when a page shows
 * it — the page's menu, the words chosen on it and the contents beside it
 * ask and answer through this.
 */

import { signal } from "@sluurp/twist/signals";

/** The panel is open, for the page that is showing. */
export const panelOpen = signal(false);
/** Words handed to the agent from the page, waiting in its field. */
export const pending = signal<string | null>(null);

/** Open the agent about words chosen on the page: they are quoted in its field, for the request to follow. */
export function askAgentAbout(quote: string) {
  const short = quote.length > 400 ? `${quote.slice(0, 400)}…` : quote;
  pending.set(`“${short}”\n\n`);
  panelOpen.set(true);
}
/** Wide enough for the panel beside the page rather than over it. */
export const wide = signal(typeof matchMedia === "undefined" ? true : matchMedia("(min-width: 1024px)").matches);
if (typeof matchMedia !== "undefined") matchMedia("(min-width: 1024px)").addEventListener("change", (e) => wide.set(e.matches));

/** Close the panel — when the page it was for is left. */
export const closeAgent = () => panelOpen.set(false);
/** Whether its panel stands beside the page — for what would sit under it. */
export const agentBeside = () => panelOpen() && wide();
/** Open it: from the page's menu. */
export const openAgent = () => panelOpen.set(true);
