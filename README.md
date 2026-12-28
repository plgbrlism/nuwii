# nuwii

Tabless, keyboard- and click-friendly bookmark desk. Pin links to a printed bento sheet, launch with a key chord or a click, and keep settings in modals instead of separate pages.

| Desktop | Phone |
|---|---|
| ![Desktop board](docs/screenshots/desktop-board.png) | ![Phone board](docs/screenshots/mobile-board.png) |

## What changed

- **One canvas, no tabs.** The active shelf fills the desk. Click the shelf masthead or press `h` / `l` to move between shelves. Add, edit, delete, settings, config, and help are overlays.
- **Bento bookmarks.** Cards pack into mixed spans on a fixed sheet. Peek unfolds one card in place and repacks its neighbors. Focus follows the card.
- **First-run onboarding.** A three-step setup sheet picks ink, paper mode, the first shelf, and an optional first bookmark. Skip lands on the empty skeleton. Existing data bypasses onboarding; replay stays in Help.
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

## Run

| command | does |
|---|---|
| `bun install` | install dependencies |
| `bun run dev` | Vite dev server |
| `bun run build` | production build in `dist/` |
| `bun run preview` | serve the production build |
| `bun test` | bento layout unit tests |
| `bun run test:e2e` | Playwright desktop and phone suite |
| `bun run test:e2e:update` | refresh visual snapshots after intended design changes |

Install the browser once before browser tests:

```sh
bunx playwright install chromium
```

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

State stays browser-local:

| key | contents |
|---|---|
| `nuwii_categories` | shelves with `id`, `name`, `key` |
| `nuwii_links` | bookmarks with `id`, `name`, `url`, `categoryId`, `key`, optional `favorite` |
| `nuwii_settings` | theme, night mode, launch mode, favorites rail, keyboard shortcuts, onboarding state, last shelf, last engine |

Legacy `nodezero_*`, `categories`, and `links` reads still migrate. Config import/export uses version `2.0` and the same shape as before. New settings fields fall back to safe defaults. Imported URLs must be `http` or `https`; invalid links and orphan links are dropped. Existing configs without the new launcher keys keep working.

## Bento layout

`src/bento.js` ports the pure packing functions from `bento-layout-rs`: column sizing, deterministic two-row bands, mixed spans, strip packing around an expanded tile, and expanded span selection. `BigInt` reproduces the Rust `u64` split generator. Golden fixtures in `tests/fixtures/bento-golden.json` assert exact agreement with the Rust crate.

The Rust packer mostly produces full-width rows when clamped to two columns. Phones use a companion two-column packer in the same module for real mixed bookmark tiles. Three or more columns, expanded placement, and the neutral span calculation still use the ported algorithm.

## Tests

- `tests/unit/bento.test.js` checks coverage, no overlaps, deterministic shape variety, expansion anchoring, phone packing, and exact Rust golden output.
- `tests/e2e/` runs Chromium at `1440x900` and phone emulation at `390x844` with touch enabled.
- Geometry tests also resize through `1280x720`, `768x1024`, and `320x568`.
- Interaction tests cover onboarding, skip, replay, skeleton CTA, pointer launch, same-window/back, new tabs, keyboard chords, favorites, search bangs, suggestions, edit/move/delete, shelves, config round-trip, modal focus traps, and settings persistence.
- Visual snapshots cover board, peek, settings, empty skeleton, night mode, and onboarding in both projects.

## Visual credit

The paper, ink, thick border, and offset-shadow card language starts from [gitingest](https://github.com/coderamp-labs/gitingest). Nuwii pushes it into its own risograph control-desk composition; no gitingest assets, fonts, or page layout are used.
