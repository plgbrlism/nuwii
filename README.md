# Bookmarks

Keyboard- and click-friendly bookmark manager. Group bookmarks into shelves, open them from a 3-column card grid, and sync the same shelves across browsers with Google.

The logo is a small cartoonish graffiti `n` in white. The web SVG uses a Spawn background with a thick black box outline and a scaled-down white `n`; the in-page mark uses a white `n` with dark edge and a theme-aware border (black on light, white on dark), and picks the next background from Moss, Pond, Belly, Spawn, and Mist on each page load. There is no wordmark.

| Desktop | Phone |
|---|---|
| ![Desktop board](docs/screenshots/desktop-board.png) | ![Phone board](docs/screenshots/mobile-board.png) |

## Features

- **One page, no tabs.** The active shelf fills the page. Click the shelf name or press `h` / `l` to move between shelves. Add, edit, delete, settings, and shortcuts are overlays.
- **3-column bookmark cards.** Desktop uses 3 equal columns, phones use 2. Preview unfolds one card in place and repacks its neighbors. Focus follows the card.
- **First-run setup.** A three-step page picks a color, dark mode, the first shelf, and an optional first bookmark. Skip lands on the empty state. Existing data bypasses setup; replay stays in Shortcuts.
- **Google sync.** Continue with Google from setup or the Sync dialog. One Netlify Function and one Netlify Blob per user keep shelves, bookmarks, and settings aligned across browsers. Local-only mode remains the default until sign-in.
- **Empty state.** An empty shelf shows placeholder slots plus a live Add bookmark card. No spinner, no fake loading. Placeholders stay out of the tab order.
- **Click and keyboard parity.** Every action is a native link or button. Shortcuts never steal Enter or Space from focused controls.
- **Responsive layout.** 3 columns on desktop, 2 on phones, 44px touch targets, modals scroll inside `100dvh`, and no page-level horizontal overflow.
- **Risograph card style.** Warm paper, 3px rules, hard offset shadows, halftone corners, crop marks, bundled display and mono fonts, and dark mode. Decoration never sits behind small text.
- **Newt palette.** Five theme colors: Moss `#5A7D5A`, Pond `#3A6B6B`, Belly `#E8C98A`, Spawn `#D9622B`, and Mist `#E6EDE6`.

| Preview | Empty state |
|---|---|
| ![Desktop preview](docs/screenshots/desktop-peek.png) | ![Desktop empty state](docs/screenshots/desktop-empty.png) |

| Setup | Dark mode |
|---|---|
| ![Desktop setup](docs/screenshots/desktop-onboarding.png) | ![Dark board](docs/screenshots/night-board.png) |

| Sync | Phone sync |
|---|---|
| ![Desktop sync](docs/screenshots/desktop-sync.png) | ![Phone sync](docs/screenshots/mobile-sync.png) |

## Run

| command | does |
|---|---|
| `bun install` | install dependencies |
| `bun run dev` | Vite dev server |
| `bun run build` | production build in `dist/` |
| `bun run preview` | serve the production build |
| `bun test` | bento layout and sync unit tests |
| `bun run test:e2e` | Playwright desktop and phone suite |
| `bun run test:e2e:update` | refresh visual snapshots after intended design changes |

Install the browser once before browser tests:

```sh
bunx playwright install chromium
```

`bun run dev` and `bun run preview` stay local-only. Identity does not work under `netlify dev`; test Google sign-in on a Netlify HTTPS deploy or Deploy Preview. Functions can still run under `netlify dev`.

## Controls

| input | action |
|---|---|
| Click a card | open the bookmark using the open setting |
| Card corner button | Preview in place; focus stays on Close |
| `Tab` / `Shift+Tab` | move through native links, buttons, and fields |
| `Enter` / `Space` on a control | native activation |
| `h` / `l` or `←` / `→` | previous / next shelf |
| bookmark key | open that bookmark on the active shelf |
| `Shift` + shelf key | switch shelf |
| `0`–`9` | open a favorite |
| `/` or `Space` outside a control | focus search |
| `:g`, `:d`, `:y`, `:r`, `:gh`, `:w` | pick a search engine shortcut |
| `Ctrl/Cmd+E` | toggle edit mode |
| `+` | add bookmark |
| `?` | show shortcuts |
| `Ctrl/Cmd+,` | open settings |
| `Esc` | close modal, suggestions, preview, then focus |

Plain-letter shortcuts yield to text fields and native control activation. Bookmark keys open from the active shelf without a chord or timer. Open dialogs own their keys. `Esc` never closes two layers at once.

Search covers every shelf. Arrow keys move through suggestions. Inline shortcuts such as `:gh bento grid` search directly. Normal activation follows the open setting; `Ctrl/Cmd` or `Shift` asks for a new tab.

## Data

Local state remains browser-first:

| state | contents |
|---|---|
| shelves | `id`, `name`, `key` |
| bookmarks | `id`, `name`, `url`, `categoryId`, `key`, optional `favorite` |
| settings | theme, dark mode, open in, favorites bar, keyboard shortcuts, setup state, last shelf, last search engine |
| sync metadata | per-record timestamps, deletion tombstones, order timestamps, last sync time |

Existing `localStorage` keys, legacy reads, and the Netlify Blob store keep their legacy names so saved bookmarks and cloud copies keep working. Unknown settings fields fall back to safe defaults. Stored URLs must be `http` or `https`; invalid bookmarks and orphan bookmarks are dropped. Existing settings without the new launcher keys keep working. Old theme names are migrated: `coral` → Spawn, `mint` → Moss, `sky` → Pond, `lavender` → Belly, `rose` → Mist. The default theme is Moss.

## Cloud sync

Sync is optional and is the only backup path. Setup offers **Continue with Google**; the header Sync button and Settings open the sync modal. Settings shows three stat cards: shelves, bookmarks, and favorites (`n/10`).

- A new browser signs in, restores cloud shelves and bookmarks, applies synced settings, and skips setup.
- Existing local data merges with the cloud copy. Unique bookmarks and shelves from both sides stay.
- Edits, additions, deletions, ordering, and setting changes push automatically after a short debounce.
- Offline edits stay in `localStorage` and retry when the browser reconnects. The app never blocks on the network.
- **Sign out** stops sync and keeps local bookmarks. **Delete cloud copy** removes the user's blob, signs this device out, and keeps local bookmarks.
- Synced settings: theme, dark mode, open in, favorites bar, and keyboard shortcuts. Current shelf, search engine, and setup flag stay device-local.

### Netlify setup

1. Enable **Identity** for the Netlify project.
2. Under **Identity → Registration → External providers**, add **Google**. The default Netlify-branded OAuth app works. Custom Google Cloud OAuth credentials can use any consent-screen name.
3. Deploy the repository. `netlify/functions/sync.mjs` serves `/api/sync`; Netlify creates the sync Blob store on first sync.

`@netlify/identity` handles Google OAuth, callback hashes, cookies, and session refresh. The Function verifies the authenticated user, rejects cross-origin writes, validates the envelope schema and size limits, and derives the Blob key only from `user.id` (`users/<id>.json`).

### Merge model

`src/sync.js` is shared by browser and Function:

- Each shelf and bookmark carries `updatedAt`; deletions leave tombstones.
- Each synced setting carries its own timestamp.
- Shelf and bookmark order carry separate timestamps.
- The server merges incoming and stored envelopes by timestamp, drops orphan bookmarks, resolves duplicate favorites deterministically, and writes with strong consistency plus ETag conditional retries.
- Tombstones prevent stale offline devices from resurrecting deleted entries. Re-adding an id with a newer timestamp clears its tombstone.
- Tombstones are retained in the envelope so offline devices cannot bring deleted items back.

Identity and Blobs are included on Netlify's credit-based plans at no extra service cost. Sync adds tiny Function and storage traffic, but the Free plan still has a 300-credit monthly hard limit.

## Bento layout

`src/bento.js` ports the pure packing functions from `bento-layout-rs`: column sizing, deterministic two-row bands, mixed spans, strip packing around an expanded card, and expanded span selection. `BigInt` reproduces the Rust `u64` split generator. Golden fixtures in `tests/fixtures/bento-golden.json` assert exact agreement with the Rust crate.

The standard board uses a uniform 3-column grid on desktop and 2 columns on phones. Preview expands one card across 2 columns and 2 rows, and the grid repacks around it. `src/bento.js` still holds the ported packers and expanded-span helpers used by the empty state and tested against the Rust golden fixtures.

## Tests

- `tests/unit/bento.test.js` checks coverage, no overlaps, deterministic shape variety, expansion anchoring, phone packing, and exact Rust golden output.
- `tests/unit/sync.test.js` checks envelope validation, merge commutativity/idempotence, tombstones, settings merge, order merge, duplicate favorites, ETag conflict retries, and Function auth/validation.
- `tests/e2e/` runs Chromium at `1440x900` and phone emulation at `390x844` with touch enabled.
- Geometry tests also resize through `1280x720`, `768x1024`, and `320x568`.
- Interaction tests cover setup, skip, replay, empty state CTA, pointer open, same-window/back, new tabs, bookmark and shelf keys, favorites, search shortcuts, suggestions, edit/move/delete, shelves, modal focus traps, and settings persistence.
- Sync browser tests cover Google redirect, OAuth callback, new-device restore, local/cloud merge, automatic pushes, tombstones, order sync, remote setting pull, error retry, sign-out, cloud deletion, and missing-provider feedback.
- Visual snapshots cover board, preview, settings, sync, empty state, dark mode, and setup in both projects.

## Visual credit

The paper, thick border, and offset-shadow card language starts from [gitingest](https://github.com/coderamp-labs/gitingest). No gitingest assets, fonts, or page layout are used.
