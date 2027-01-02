# Style templates

`shadcn-values.json` is a snapshot of shadcn/ui's eight Base UI styles (Luma, Rhea, Vega, Nova, Maia, Lyra, Mira and Sera), compiled to plain CSS properties and values, so a style template can match shadcn's looks without loading shadcn's style files.

- `parts.ts` maps each Nido part (its `data-slot`, plus a variant where shadcn styles one) to its shadcn part, such as `button` to `cn-button`.
- `shadcn-values.json` holds, for each style and each mapped part, every compiled property and value, grouped by state. Its `source` names the shadcn/ui commit, its date, the Tailwind version and a `sha256` hash of each source file.
- `shadcn-values.ts` types the JSON.
- `build-snapshot.ts` rebuilds the JSON.
- `LICENSE-shadcn-ui.md` is shadcn/ui's MIT license, which covers the values.
- `templates.ts` names Nido's style templates, Luma, Rhea, Vega, Nova, Maia, Mira and Lyra, and the attribute that picks one. Code, data and tests use these shadcn names; Settings shows Nido's own names from Core (Soft, Compact, Clean, Trim, Outlined, Dense and Sharp).

## Templates

A style template is a set of shared values in `packages/ui/src/tokens.css`: the corners and sizes that differ between shadcn's styles, each written as a multiple of the corner unit (`--radius`) or the size unit (`--size-unit`), and colors such as the field fill. All templates share the same field edge colors. Luma's block is the default, `:root`, and the others apply under their attribute, such as `data-style-template="rhea"`. A color that differs in the dark theme comes from a pair of values tuned for each theme, such as `--check-fill-soft`, so a template's block stays the same in both. The app sets the attribute on `<html>` from the Style template setting (`appearance.styleTemplate`), and on any other element it draws that element's contents in the template, as each card in the setting does. Each block sets the same names, even where two templates agree, since shadcn's other styles differ there; values that no template changes stay in `:root`. Define shared shapes in `:root, [data-style-template]` so they use the local template’s values. For example, `--shape-viewer` uses `--shape-card`. The blocks are written by hand from the snapshot; the style test decides whether they're exact. For intentional differences from shadcn, record the expected values in `agreedValues` in `parts.ts`. Lyra (Sharp) uses square radio buttons and switches. In Luma and Maia, submenu rows use the other rows' icon gap so their labels line up.

- `StyleTemplates.stories.tsx` measures the basic components in each template; its stories named "Rhea", "Vega", "Nova", "Maia", "Mira" or "Lyra" set Storybook's Style switch to that template.
- The Web app's `FollowedParts.stories.tsx` does the same for Nido's own parts, which follow the nearest shadcn part (`followedParts` in `parts.ts`).
- `bun run shots` takes pictures of the basic components in each template; Rhea's are named `<name>.rhea.<size>.<theme>.png`, and Vega's, Nova's, Maia's, Mira's and Lyra's likewise, such as `<name>.maia.<size>.<theme>.png`.

A new template adds its name to `templates.ts`, a block in `tokens.css` with every value Luma's block sets, an item to the Style switch in `apps/web/.storybook/preview.tsx`, and its stories to both style tests and the shot list.

## Size

The Size setting (`appearance.size`) scales the size unit on any template: Small is 0.9 times Normal and Large 1.1 times, set on `<html>` as `data-size` by `applySize` in `templates.ts`; Normal, the default, has no attribute. Text, borders and corners keep their own values. Page layout, such as panel padding, page margins and panel widths, and the icons inside controls are multiples of the fixed unit (`--fixed-unit`) instead, so they keep their size. In the Style setting only the chosen card follows Size: the others set `data-size="normal"` on their picture. The style tests measure at Normal only; Storybook's Size switch shows Small and Large.

## States

Each part's values are grouped by state. `&` is the part itself. Other states list the at-rules, then the selectors, around the part, joined by `>>`, with `&` for the part:

```json
"cn-button-variant-outline": {
  "&": { "border-color": "var(--border)" },
  "@media (hover: hover) >> &:hover": { "background-color": "var(--muted)" }
}
```

## What the snapshot leaves out

- Classes written in shadcn's components rather than its style files. They're the same in every style, so a part that only has those, such as `card-action`, isn't in `parts.ts`.
- Tailwind's fallbacks for older browsers (`@supports` rules for `color-mix()` and `@property` rules). The snapshot keeps the modern value.

Values keep `!important` where a style file sets it, such as Rhea's and Sera's toast `border-radius`.

## Rebuilding

Run it manually, never in tests or CI. Check out shadcn/ui at the commit to snapshot, then from the repo root:

```sh
bun packages/ui/src/style-templates/build-snapshot.ts <path to the shadcn/ui checkout>
bunx prettier --write packages/ui/src/style-templates/shadcn-values.json
```

The script compiles each style file with the Tailwind version the Web app uses. It fails if no style sets a part in `parts.ts`. Update `LICENSE-shadcn-ui.md` if shadcn/ui's license changes.
