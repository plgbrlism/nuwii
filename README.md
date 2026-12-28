# nuwii

Tabless, keyboard- and click-friendly bookmark desk. Pin links to a printed bento sheet, launch with a key chord or a click, keep settings in modals, and continue the same desk on every browser with Google sign-in.

| Desktop | Phone |
|---|---|
| ![Desktop board](docs/screenshots/desktop-board.png) | ![Phone board](docs/screenshots/mobile-board.png) |

## What changed

- **One canvas, no tabs.** The active shelf fills the desk. Click the shelf masthead or press `h` / `l` to move between shelves. Add, edit, delete, settings, config, and help are overlays.
- **Bento bookmarks.** Cards pack into mixed spans on a fixed sheet. Peek unfolds one card in place and repacks its neighbors. Focus follows the card.
- **First-run onboarding.** A three-step setup sheet picks ink, paper mode, the first shelf, and an optional first bookmark. Skip lands on the empty skeleton. Existing data bypasses onboarding; replay stays in Help.
- **Google sync, no database ops.** Continue with Google from onboarding or the Sync dialog. One Netlify Function and one Netlify Blob per user keep shelves, bookmarks, and preferences aligned across browsers. Local-only mode remains the default until sign-in.
- **Empty bento skeleton.** An empty shelf shows real ghost slots plus a live Add tile. No spinner, no fake loading. Ghost slots stay out of the tab order.
- **Click and keyboard parity.** Every action is a native link or button. Shortcuts never steal Enter or Space from focused controls.
- **Desktop and phone layouts.** Five columns on wide screens, mixed two-column packing on phones, 44px touch targets, modal scrolling inside `100dvh`, and no page-level horizontal overflow.
- **Risograph control desk.** Warm paper, spot inks, 3px rules, hard offset shadows, halftone corners, crop marks, bundled display and mono fonts, and a night press mode. Decoration never sits behind small text.

| Peek | Empty skeleton |
|---|---|
| ![Desktop peek](docs/screenshots/desktop-peek.png) | ![Desktop empty skeleton](docs/screenshots/desktop-empty.png) |

| Onboarding | Night press |
|---|---|
| ![Desktop onboarding](docs/screenshots/desktop-onboarding.png) | ![Night board](docs/screenshots/night-board.png) |

| Cloud sync | Phone sync |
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
| Click a tile | open the bookmark using the launch setting |
| Tile corner button | Peek in place; focus stays on Close |
| `Tab` / `Shift+Tab` | move through native links, buttons, and fields |
| `Enter` / `Space` on a control | native activation |
| `h` / `l` or `←` / `→` | previous / next shelf |
| shelf key, then link key | switch shelf, then launch that link |
| `0`–`9` | launch quick-key favorite |
| `/` or `Space` outside a control | focus search |
| `:g`, `:d`, `:y`, `:r`, `:gh`, `:w` | pick a search engine bang |
| `Ctrl/Cmd+E` | toggle edit mode |
| `+` | add bookmark |
| `?` | shortcut guide |
| `Ctrl/Cmd+,` | settings |
| `Esc` | close modal, suggestions, peek, then focus |

Plain-letter shortcuts yield to text fields and native control activation. Open dialogs own their keys. `Esc` never closes two layers at once.

Search covers every shelf. Arrow keys move through suggestions. Inline bangs such as `:gh bento grid` search directly. Normal activation follows the launch setting; `Ctrl/Cmd` or `Shift` asks for a new tab.

## Data

Local state remains browser-first:

| key | contents |
|---|---|
| `nuwii_categories` | shelves with `id`, `name`, `key` |
| `nuwii_links` | bookmarks with `id`, `name`, `url`, `categoryId`, `key`, optional `favorite` |
| `nuwii_settings` | theme, night mode, launch mode, favorites rail, keyboard shortcuts, onboarding state, last shelf, last engine |
| `nuwii_sync` | local sync metadata: per-record timestamps, deletion tombstones, order timestamps, last sync time |

Legacy `nodezero_*`, `categories`, and `links` reads still migrate. Config import/export uses version `2.0` and the same shape as before. New settings fields fall back to safe defaults. Imported URLs must be `http` or `https`; invalid links and orphan links are dropped. Existing configs without the new launcher keys keep working.

## Cloud sync

Sync is optional. Onboarding offers **Continue with Google**; the header Sync button and Settings open the sync modal.

- A new browser signs in, restores cloud shelves and bookmarks, applies synced preferences, and skips onboarding.
- Existing local data merges with the cloud copy. Unique bookmarks and shelves from both sides stay.
- Edits, additions, deletions, ordering, and preference changes push automatically after a short debounce.
- Offline edits stay in `localStorage` and retry when the browser reconnects. The desk never blocks on the network.
- **Sign out** stops sync and keeps local bookmarks. **Delete cloud copy** removes the user's blob, signs this device out, and keeps local bookmarks.
- Synced preferences: theme, night press, launch mode, quick keys rail, and keyboard shortcuts. Current shelf, search engine, and onboarding flag stay device-local.

### Netlify setup

1. Enable **Identity** for the Netlify project.
2. Under **Identity → Registration → External providers**, add **Google**. The default Netlify-branded OAuth app works. Custom Google Cloud OAuth credentials can brand the consent screen as `nuwii`.
3. Deploy the repository. `netlify/functions/sync.mjs` serves `/api/sync`; Netlify creates the `nuwii-sync` Blob store on first sync.

`@netlify/identity` handles Google OAuth, callback hashes, cookies, and session refresh. The Function verifies the authenticated user, rejects cross-origin writes, validates the envelope schema and size limits, and derives the Blob key only from `user.id` (`users/<id>.json`).

### Merge model

`src/sync.js` is shared by browser and Function:

- Each shelf and bookmark carries `updatedAt`; deletions leave tombstones.
- Each synced setting carries its own timestamp.
- Shelf and bookmark order carry separate timestamps.
- The server merges incoming and stored envelopes by timestamp, drops orphan links, resolves duplicate favorites deterministically, and writes with strong consistency plus ETag conditional retries.
- Tombstones prevent stale offline devices from resurrecting deleted entries. Re-adding an id with a newer timestamp clears its tombstone.
- Tombstones are retained in the envelope so offline devices cannot bring deleted items back.

Identity and Blobs are included on Netlify's credit-based plans at no extra service cost. Sync adds tiny Function and storage traffic, but the Free plan still has a 300-credit monthly hard limit.

## Bento layout

`src/bento.js` ports the pure packing functions from `bento-layout-rs`: column sizing, deterministic two-row bands, mixed spans, strip packing around an expanded tile, and expanded span selection. `BigInt` reproduces the Rust `u64` split generator. Golden fixtures in `tests/fixtures/bento-golden.json` assert exact agreement with the Rust crate.

The Rust packer mostly produces full-width rows when clamped to two columns. Phones use a companion two-column packer in the same module for real mixed bookmark tiles. Three or more columns, expanded placement, and the neutral span calculation still use the ported algorithm.

## Tests

- `tests/unit/bento.test.js` checks coverage, no overlaps, deterministic shape variety, expansion anchoring, phone packing, and exact Rust golden output.
- `tests/unit/sync.test.js` checks envelope validation, merge commutativity/idempotence, tombstones, settings merge, order merge, duplicate favorites, ETag conflict retries, and Function auth/validation.
- `tests/e2e/` runs Chromium at `1440x900` and phone emulation at `390x844` with touch enabled.
- Geometry tests also resize through `1280x720`, `768x1024`, and `320x568`.
- Interaction tests cover onboarding, skip, replay, skeleton CTA, pointer launch, same-window/back, new tabs, keyboard chords, favorites, search bangs, suggestions, edit/move/delete, shelves, config round-trip, modal focus traps, and settings persistence.
- Sync browser tests cover Google redirect, OAuth callback, new-device restore, local/cloud merge, automatic pushes, tombstones, order sync, remote preference pull, error retry, sign-out, cloud deletion, and missing-provider feedback.
- Visual snapshots cover board, peek, settings, sync, empty skeleton, night mode, and onboarding in both projects.

## Visual credit

The paper, ink, thick border, and offset-shadow card language starts from [gitingest](https://github.com/coderamp-labs/gitingest). Nuwii pushes it into its own risograph control-desk composition; no gitingest assets, fonts, or page layout are used.
