# SluurpHQ official plugins

Official plugins for [Sluurp](https://github.com/SluurpHQ/sluurp), released under the [MIT License](LICENSE).

Included plugins:

- `billing` / `billing-be` — invoicing, catalogs, subscriptions, and wallets
- `board` — collaborative whiteboard
- `calls` — built-in video calling
- `hawkeye` — multi-screen preview tool
- `licenses` — self-hosted Ed25519 license server
- `pages` — block editor with folders, boards, forms, and signups
- `payments` and provider plugins (`payments-stripe`, `payments-stripe-managed`, `payments-mollie`, `payments-paddle`, `payments-lemonsqueezy`)
- `store` — digital goods store
- `storyboard` — visual component workbench
- `studio` — studio tools

## Docs

Each plugin's documentation is in its `docs/` folder. The website renders it at `/docs/<plugin>`.

## Testing

```sh
npx playwright test
```
