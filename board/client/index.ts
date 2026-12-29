/**
 * Board: a whiteboard as a kind of block in Blocks, edited by everyone on the page at once. An app imports this once,
 * beside its Blocks (or Pages) setup, and adds its words:
 *
 *     import { boardTranslations } from "plugin:board";
 *     i18n.add(boardTranslations);
 */
import * as React from "react";
import { addBlockKind } from "@sluurp-plugins/blocks/client/kinds.ts";
import translations from "./i18n.json" with { type: "json" };

/** The board's translations, by key and language: merge them under the app's table. */
export const boardTranslations = translations;

const BoardView = React.lazy(() => import("./board-view.tsx").then((m) => ({ default: m.BoardView })));

addBlockKind({
  type: "board",
  key: "blocks.board",
  icon: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 7h4v4H7z"/><path d="M14 13h3v4h-3z"/><path d="m11 11 3 2"/>',
  make: () => ({ type: "board", text: "", board: { items: [], links: [], height: 560 } }),
  view: BoardView,
  height: 560,
});
