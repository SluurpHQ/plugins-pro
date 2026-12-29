---
title: Pages
description: A Notion-style wiki any app can mount: pages of blocks, nested and searched, with folders, boards, forms, sign-ups, a history and an optional model to help.
section: Plugins
order: 21
---

# Pages

A Notion-style wiki any app can mount: pages of blocks, nested and searched, with folders, boards, forms, sign-ups, a history and an optional model to help.

The `pages` plugin is a whole wiki screen for your app. It edits with Blocks, which it installs for you. To add it:

```sh title="Terminal"
sluurp plugin add pages
```

Features include:

- Pages of blocks, nested in pages and folders, with links, people, topics and formulas in a line
- Markdown formatting as you type, and pictures, tables, charts and whiteboards
- Folders shown as a list, a table of properties or a magazine front page
- Forms, polls and sign-ups on a page
- Reading mode, a books view and a graph of the links between pages
- A history of every change, with who, when and why, and restore
- Ask a model about a page, or have it draft, when AI is set up

## Set it up once

Pages speaks through your app: its words, its addresses, its people. Tell it how, once, when the app starts:

```ts title="pages-setup.ts"
import { configurePages, pagesTranslations } from "plugin:pages/client/index.ts";

i18n.add(pagesTranslations); // its words and the block editor's, in English, French, Romanian and German

configurePages({
  client: sluurp,
  me: () => currentUser(),
  t: (key, vars) => i18n.t(key, vars),
  href: (route, id) => `#/${route}${id ? `/${id}` : ""}`,
  detail: () => currentPageId(),
  notify: (message) => toast(message),
  complain: (error) => toast.error(String(error)),
});
```

Beyond these, `readers`, `editors` and `choosable` give the choices a page's maker has for who reads it, who edits it, and who a person column offers. Each choice is a rule, such as "the staff" (`@request.auth.staff = true`). `templates` adds your own kinds of page, and `actions` your own buttons on a page.

## Draw it

```tsx title="pages.tsx"
import { PagesScreen, PagesToolbar } from "plugin:pages/client/index.ts";

<PagesToolbar />
<PagesScreen />
```

Who reads and edits each page is the page's own: its maker chooses, from the choices your app gave. There is nothing to set up in the admin, but its pages, their history and their deleted versions are there like any collection's.

The whole guide, with folders, magazines and boards, is on [sluurp.org](https://sluurp.org/docs/pages).
