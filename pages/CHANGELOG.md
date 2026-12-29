# Changelog

## 0.3.3

- Its types are complete: read with the repository's settings and the plugin's own declarations, not as `any`.

## 0.3.2

- Its types come with it, its server modules' too (`plugin:<name>/server/…`), and the declarations it was written with.

## 0.3.1

- Its docs (`docs/`): how to set it up and how to use it in an app, read in the admin's Help and by agents through the MCP.

## 0.3.0

- Sold on its own, $49 once per server. A table's paid columns go through the Payments plugin when it is installed; without it, they are not offered.

## 0.2.5

- Reading mode's byline names the author, not their id: the people are loaded for it too.

## 0.2.4

- Reading mode's margins follow the slider at once, the words a frame at a time; kept when let go.
- Blocks 0.2.3: the article's faces from their packages, and its headline shown when a face fails.

## 0.2.3

- PDFs made with the app's own pdfmake (`@sluurp/pdf` from the registry), not the core's.

## 0.2.2

- Fonts named as their Fontsource packages call them first (Source Serif 4 Variable, Geist Mono Variable).

## 0.2.1

- No tsconfig.json of its own: an app's `@/` imports resolve in its files as installed.

## 0.2.0

- Pages in React: screens, tables, notes, books and graph; each screen loads when first drawn.
- My notes and Comments as separate sheets.
- Menus with headings in a group; rows at 14px like the rest of an app.

## 0.1.4

- The agent's answer is shown as Markdown: bold, lists, links and code, not the raw characters.

## 0.1.3

- The translations file is `i18n.json` (it was `translations.json`), and the blocks' is read as `sluurp/blocks/i18n.json`, so it needs blocks 0.1.6.

## 0.1.2

- The admin's list marks only what stands out: a draft waiting as a badge, published in words, nothing for a page never published.

## 0.1.1

- A page's mail task says what it did: how many were mailed now, kept for the day's letter, or not mailed (they asked for no mail, or may not read the page). It used to say "sent" every time.
- Board items have new fields: the shapes circle, star and callout, a callout's tail, and text size, bold, italic and alignment.

## 0.1.0

- First release. Pages is a wiki of nested pages made of blocks and tables, with search, history, notes and an optional model to help you write.
