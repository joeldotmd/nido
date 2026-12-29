# Brand Rules

The logo artwork's editable sources, measurement sheets and build scripts are kept outside this repository. This repository holds only the files the app ships:

- `apps/web/src/assets/brand/`: the symbol, textmark and lockup PNGs, drawn by `NidoLogo`;
- `apps/web/public/app-icons/`: the favicon, the installed app's icons and the Apple touch icon.

Use these files as they are. Never redraw, recolor, stretch or crop them.

The name, the logo and these files aren't covered by Nido's AGPL license. [`NOTICE.md`](../../NOTICE.md) says how they may be shared.

## The Logo

- **The symbol** is the filled symbol: white pages, with the bird, the gaps between the pages and an outer edge in Nido Ink. It looks the same on light and dark backgrounds.
- **The textmark** ("nido") and the word in the **horizontal** and **stacked lockups** are Nido Ink on light backgrounds and white on dark ones. Each has a light and a dark file.
- Any plate or background shown behind the symbol, such as the maskable and Apple touch icons, is Nido Ink, never black.
- One-color black and white versions exist only for single-ink print. The app doesn't use them.

## Colors

| Color       | Value     | Where                                                                 |
| ----------- | --------- | --------------------------------------------------------------------- |
| Nido Ink    | `#2B2B2B` | The symbol's drawing, the word on light backgrounds, plates behind it |
| White       | `#FFFFFF` | The symbol's pages, the word on dark backgrounds                      |
| Blue-Indigo | `#365BD8` | Primary actions and brand accents, not the logo                       |

## Clear Space

Keep the space around the logo free of text, other logos, graphics and trim edges. Measure it from the outermost visible edge.

- **Symbol:** 72 u on every side, one rear page band. The symbol is 1018 × 1072 u, so the clear space is 6.7% of its height.
- **Textmark and lockups:** one letter stroke on every side: 132 u in the textmark and horizontal lockup, 83.69 u in the stacked lockup.

Each PNG in `apps/web/src/assets/brand/` already holds at least this clear space, so its whole image box is the protected area.

## Minimum Sizes

`NidoLogo` never draws a variant below its minimum height, clear space included:

| Variant           | Minimum height |
| ----------------- | -------------- |
| Symbol            | 16 px          |
| Textmark          | 24 px          |
| Horizontal lockup | 24 px          |
| Stacked lockup    | 48 px          |

## Primary Brand Color

Nido's default primary brand color is Blue-Indigo `#365BD8`.

It is the default for primary actions and brand accents. The approved light/dark palette, explicit hover/pressed/focus states, neutral surfaces, status colors, Manrope/IBM Plex Mono typography, and shape and elevation roles are implemented through `packages/ui` (the tokens in `src/tokens.css`, and the bundled themes and fonts), `apps/web/styles/globals.css`, `apps/web/src/appearance/`, and production components. The basic components take shadcn's Luma shapes and sizes: pill buttons and fields, circular square icon-only buttons, 26px dialogs and cards, 22px menus. The selected style sets the corner radius for each named shape. In Soft, viewers and surfaces use 26px, and nested containers use 18px. Storybook offers the real light/dark, four radius reference presets, and bundled-font comparisons.

## Brand Dark Gray

Nido's dark gray is Nido Ink `#2B2B2B`: the `--brand-ink` token in `packages/ui/src/tokens.css`, and `BRAND_INK` in `packages/ui/src/brand.ts`. It is the Light theme's text color and the Dark theme's page.

Future user-facing Appearance Settings, online catalogs, installed-pack management, and fine-grained slider persistence remain separate staged work.
