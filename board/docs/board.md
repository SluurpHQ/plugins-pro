---
title: Board
description: A whiteboard inside any document, edited by everyone on the page at once.
section: Plugins
order: 21
---

# Board

A whiteboard inside any document, edited by everyone on the page at once.

The `board` plugin adds a whiteboard to [Blocks](/docs/blocks), so it is in Pages, the CMS and any app's documents. To add it:

```sh title="Terminal"
sluurp plugin add board
```

Features include:

- **Notes, text, shapes and sections.** Shapes are rectangles, circles, stars, and speech bubbles whose tail you drag. Double-click a note or a shape to edit its words.
- **One style panel** for whatever is selected: colour, shape, text, stroke, fill, opacity and layers.
- **Links** join items with arrows, from any side of what is selected.
- **Votes** stay on the note they are on and move with it; sections count them.
- **Pen, eraser, laser, timer, pictures and mind maps.**
- **Moving around:** the wheel moves the board, `Shift` and the wheel move it sideways, and a pinch or `Ctrl` and the wheel zoom.

There is nothing to set up in the admin.

## Use it in an app

Import it once, beside your Blocks or Pages setup, and add its words. The `/` menu then offers a whiteboard:

```ts title="app.ts"
import { boardTranslations } from "plugin:board";

i18n.add(boardTranslations); // its words, in English, French, Romanian and German
```

A board on a page (`page` given to the editor) is live: everyone looking at it sees each change as it is made.
