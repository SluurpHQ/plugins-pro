/**
 * Pages: a wiki of pages with blocks and tables, nested, searched, with a
 * history and an optional model to help write them — the screens, as one
 * import.
 *
 *     import { configurePages, PagesScreen, pagesTranslations } from "sluurp/pages";
 *
 *     const i18n = createI18n({ table: { ...pagesTranslations, ...table } });
 *     configurePages({ client: sluurp, me, t: i18n.t, href, detail, notify, complain });
 *     // then, where the route is: <PagesScreen />
 *
 * The Pages plugin's client: the screens over `/api/pages`; the block editor under them is Sluurp's own
 * (`sluurp/blocks`).
 * An app gives what is its own through `configurePages` — the client, who
 * is signed in, its translations, its addresses, and who "everyone" and "staff"
 * are — and styles them as it styles the kit, through the theme's colours.
 * Its translations are `pagesTranslations`, in the languages Sluurp ships: merged under
 * the app's own table, so the app can say any of them differently.
 */
import "./sdk.js";
import * as React from "react";

import blocks from "@sluurp-plugins/blocks/client/i18n.json" with { type: "json" };
import own from "./i18n.json" with { type: "json" };

export { immersed } from "@sluurp-plugins/blocks/client/host.tsx";
export { configurePages, configured, whenConfigured, type PagesHost, type PageAction, type Preset, type Person } from "@sluurp-plugins/blocks/client/host.tsx";
export { loadPages, pages, recentNotes, unreadNotes, loadRecentNotes } from "./state.ts";
export type { Block } from "@sluurp-plugins/blocks/client/blocks.tsx";
export { FEED_ICONS, feedIcon, FeedIcon } from "./icons.tsx";
export { headerTint, hueOf } from "./tint.ts";
export { pageFromTemplate, templateOf, templates, type PageTemplate, type TemplateTable } from "./templates.ts";

/** The pages' translations, by key and language: merge them under the app's table. */
export const pagesTranslations: Record<string, any> = { ...blocks, ...own };

// The screens and the editor load when first drawn: the pages' list, their notes and the header's tint (above) are
// all an app's shell needs before.
const later = <P extends object>(load: () => Promise<React.ComponentType<P>>) => {
  const Lazy = React.lazy(() => load().then((c) => ({ default: c })));
  return (props: P) => React.createElement(React.Suspense, { fallback: null }, React.createElement(Lazy as any, props));
};
export const PagesScreen = later(() => import("./home.tsx").then((m) => m.PagesScreen));
export const PagesToolbar = later(() => import("./home.tsx").then((m) => m.PagesToolbar));
export const SharedPage = later<{ token: string }>(() => import("./page.tsx").then((m) => m.SharedPage));
export const BlockEditor = later<import("@sluurp-plugins/blocks/client/blocks.tsx").BlockEditorProps>(() => import("@sluurp-plugins/blocks/client/blocks.tsx").then((m) => m.BlockEditor));
