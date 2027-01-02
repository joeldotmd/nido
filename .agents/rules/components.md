# Web Components and UI

## Purpose

Keep Web presentation thin, accessible, and owned by the feature that uses it.

## Current Stack

Nido Web currently uses React, Vite, Tailwind CSS, shadcn-style primitives, Vitest, Testing Library, and `happy-dom`.

## Domain Boundary

React does not own Nido domain policy.

- Call the Web API/service boundary.
- Render typed results.
- Keep filesystem-capable Core behavior out of browser code.

## Component Ownership

Use the smallest useful component boundary:

```text
generic primitive
→ shared UI primitive

feature-specific interaction/presentation
→ feature-local component

stable component used across features
→ shared component
```

Do not extract a shared component just because two files contain similar markup.

## File Naming

Keep generated components compatible with the tool that owns them.

- shadcn-managed primitives, in `packages/ui/src/components/`, keep shadcn's lowercase/kebab-case filenames.
- Nido-owned React components and pages use PascalCase matching the main export, for example `WorkspaceShell.tsx`, `ItemIcon.tsx`, and `PageMode.tsx`.
- Fixtures, helpers, hooks, and service/query modules follow the existing local TypeScript naming convention.

Do not rename shadcn files just to make every filename look consistent. That breaks generator and migration expectations for no real benefit.

## State

Keep:

- ephemeral UI state local
- server/domain state in owned query or service hooks
- validated transport contracts at the boundary

Do not mirror the same domain state across several local stores.

## Loading, Error, and Empty States

Model real states separately.

- Keep useful populated content visible during a safe background refresh.
- Do not collapse loading, empty results, provider failures, and permission denials into one generic state.
- A page still loading draws its own layout: what's known for real, and placeholders in place of the rest, drawn by the component that shows that part when loaded. Don't build a separate skeleton component for a page or a mode.
- Placeholders show only after 200ms of loading, and once shown stay at least 300ms; parts that are ready meanwhile swap together. Use timers (`usePlaceholderTiming`), not CSS delays, which reduced motion sets to 0.
- An HTML, PDF, image, SVG, video or audio file in Preview mode loads as one placeholder over the whole area, with no header and none of the file's content drawn inside it (`FramePlaceholder`). It stays, with the viewer hidden under it, until the file is drawn (a PDF's first page) or fails to be; a viewer calls `onDrawn` for both.
- A loading page has one status, for screen readers: "Loading" and the item's name when known. Its placeholders are hidden from screen readers, and its parts don't add statuses of their own.

## Storybook Component Catalog

### Current State

Storybook is configured for Nido Web with the real Tailwind/theme CSS, icon providers, tooltip provider, a query client per story, the demo answers through Mock Service Worker, Vite aliases, bundled Modern File Icons assets, accessibility tooling, and browser-backed story testing. Storybook is Nido Web's only component/state catalog.

### Target Direction

- Render the real production component in stories. Do not maintain a visually similar demo-only copy.
- Document each component's purpose, when to use it, and relevant sizing/tokens/accessibility behavior in Storybook Docs. Keep the explanation short and tied to its public contract.
- Every Nido-owned reusable or behaviorally meaningful production component must have Storybook coverage.
- If Nido customizes the visual contract of a shared/shadcn primitive, include that primitive in Storybook too.
- Show every supported state that changes the component's visual or interaction contract, as applicable: default, hover, focus-visible, pressed/active, selected, disabled, loading, empty, error, open/closed, expanded/collapsed, and responsive variants.
- Use Storybook controls/args where they make supported variants easier to inspect, but keep named stories for important reproducible states.
- Keep curated icon catalogs separate from renderer-wrapper stories; do not copy an entire third-party icon library into Storybook.
- Include interaction coverage for behaviorally meaningful states and reduced-motion coverage for components with meaningful motion.
- Do not create a combinatorial matrix of unrelated props. Cover each supported state/variant clearly enough to review the public component contract.
- When a component or supported state changes, update its stories in the same change. Component work is not complete while Storybook is stale.

The `/demo` workspace renders the production app, with the demo answers served by Mock Service Worker in place of the API. It's not a demo-only copy of the shell. It also doesn't replace isolated Storybook coverage. Stories get the same demo answers from the worker that Storybook's loader starts.

## Accessibility

Follow `accessibility.md`.

Use established primitives for dialogs, popovers, menus, and forms instead of rebuilding focus and keyboard behavior from scratch.

Follow [Keyboard and Focus](accessibility.md#keyboard-and-focus). Use `--field-edge` at rest and `--field-edge-active` when a text field has focus. During rename, draw the edge around the row or card.

The keyboard focus ring follows the shape it outlines. Draw it on the element that carries the corner radius, so a rounded row gets a rounded ring and a pill button a pill ring. A row with several focusable parts uses the shared `nido-focus-row` (`styles/globals.css`): one ring around the whole row, none on its parts.

Choose text sizes by the role each piece of text plays. For rows, tabs, fields, and messages in a list, use the selected style’s size for that control, such as `text-navigation`. Use `text-sub` for sections within a category, counts, dates, and hints. Keep supporting text at most as large as the label it belongs to. Keep the fixed `text-ui-*` sizes for page content, chat replies, folder contents, previews, and the right side of Settings. The stories in `apps/web/src/components/nido/TextLevels.stories.tsx` compare text sizes across all seven styles.

Use named shapes such as `rounded-card` or `var(--radius-card)` for corners and `--focus-ring-width` for focus rings. Use `rounded-round` for bars and handles. The test in `packages/ui/src/radius-classes.integration.test.ts` flags fixed radii, including `rounded-full`, and fixed ring widths. Document each exception there and remove it when the component follows the style.

Anything that expands and collapses (a Settings subsection, an Explorer folder) uses the shadcn Collapsible (`Collapsible` from `@nido/ui`). Give its trigger a fixed name, such as "planning contents" or "Icon overrides", and let `aria-expanded` say whether it's open. Never put "Expand" or "Collapse" in the name.

An item's right-click menu is `ItemContextMenu` (`components/nido/ItemContextMenu.tsx`), on shadcn's ContextMenu (`ContextMenu` from `@nido/ui`, styled like the DropdownMenu): it opens at the pointer, or under the item from the Menu key or Shift+F10, with focus going back to the item when it closes. Wrap the item's element in it; a `SidebarEntry` passes right-clicks on its padding and arrow to its main button.

Every entry in both sidebars (Projects, Explorer and Pages rows, the workspace sidebar's Settings, the Settings sidebar's categories and sections) is a `SidebarEntry` (`components/nido/SidebarEntry.tsx`). Never build a sidebar row manually. The whole row is one pointer target (cursor and click), which `SidebarEntry` provides. Don't use the shadcn Sidebar component: it brings its own provider, cookie state, mobile sheet and color variables, and would change the sidebars' look. A sidebar group's label (App, Workspace, Content, Features, Help in the Settings sidebar) isn't an entry or a control: it's a plain label that names its list. List section links only under the selected Settings category. Skip sections marked `wholePage` because the page title already serves as the heading.

## Floating Surfaces

Use `--floating-edge` for the single line around a floating panel, except on Preview controls (`nido-floating-surface`). Never add a second border or choose a separate border color.

Controls that float over content, such as Preview controls, use `nido-floating-surface` (`styles/globals.css`), never a background or blur of their own; Appearance → Surface style picks its look. All glass takes its color, opacity, blur and text colors from the `--glass-*` tokens in `packages/ui/src/tokens.css`. Never lower their contrast; `surface-contrast.test.ts` checks it. An icon-only button in such a bar is a ghost `Button` with `size="icon-control"`. Spread `useGlassTheme()` from `@nido/ui` on the element, which gives it the opposite theme with Inverted glass (dark in light mode, light in dark mode), and wrap its file icons in `OnGlass`. Check floating controls with each Surface style in both themes, which Storybook's toolbar switches.

Menus, submenus, popovers and selects get their fill, blur and theme from `useMenuSurface` in `packages/ui`. Never set their own fill or blur. This includes menus in Preview controls, the zoom list, the block menu, the page search and the list of times in a date. A list that opens from a field on glass goes in `ListAtField`, so it can blur the page. Keep `nido-floating-surface` on the bar only.

In popovers, use `FIELD_ON_GLASS` for tinted text fields and `bg-popover` for clear ones so the page never shows through. Keep colored fills behind text in menus and popovers opaque so the page underneath can’t reduce contrast. For destructive actions, use `--destructive-tint` and `--destructive-tint-hover`.

The message box in a chat uses the same glass (`nido-message-glass`) and `useGlassTheme`. Put a footer that floats over page content in the `footer` prop of `WorkspacePage`.

Buttons that float over content follow Appearance → Surface style, except for the "New" pill below. Use `nido-button-glass` in a chat and `nido-floating-surface` elsewhere, with `useGlassTheme` on both.

A color that differs between the themes goes in both the `:root, .light` and the `.dark` block of `tokens.css`. A token made from such a color with `var()` goes in `:root, .dark, .light`.

Exception, decided 2026-12-12: the floating "New" pill over a list on a phone (`NewItemFloat`) uses the primary `Button` style instead.

## Dialogs and Sheets

When a dialog or sheet uses a two-column layout for buttons, let the last button span both columns if it’s alone in its row.

## Settings Page Type

Settings pages use six type levels, through the `nido-settings-*` classes in `styles/globals.css`. Never set sizes on a Settings page manually; the Settings sidebar keeps its navigation type.

| Level           | Class                           | Token        | Style                   |
| --------------- | ------------------------------- | ------------ | ----------------------- |
| Page title      | `nido-settings-page-title`      | `ui-title`   | semibold                |
| Section heading | `nido-settings-section-heading` | `ui-heading` | semibold, divider under |
| Row title       | `nido-settings-row-title`       | `ui-base`    | medium                  |
| Description     | `nido-settings-description`     | `ui-sm`      | regular, muted          |
| Note            | `nido-settings-note`            | `ui-xs`      | regular, muted          |
| Small meta      | `nido-settings-meta`            | `ui-sm`      | regular                 |

## Interaction Cursors

Use the shared Web cursor policy. Don't sprinkle `cursor-pointer` across components.

- Prefer semantic elements: `button`, `a`, `select`, and the established menu primitives. The global Web base layer already gives enabled controls a pointer cursor.
- Use `data-clickable="true"` only on a truly interactive custom surface that can't be a semantic element.
- Disabled controls get the disabled cursor. They shouldn't look clickable.
- Don't make every table row, cell, or heading look clickable. Put a real button (or other semantic control) inside sortable or actionable headings. Plain table structure keeps the default cursor.

## Motion

Use the shared Nido motion tokens/classes. Don't hardcode timings per component.

- `nido-motion-fast`: quick state feedback.
- `nido-motion-standard`: view/representation transitions.
- `nido-motion-panel`: sidebar/panel transitions.
- `--motion-duration-loading` with `--motion-ease-linear`: a repeating loading animation, such as the loading bar's sweep.
- `--motion-duration-highlight` with `--motion-ease-linear`: a highlight that shows, then fades, such as a block changed elsewhere on a Page. Reduced motion doesn't shorten it; the highlight holds without fading instead.
- Use the shared ease-out curve unless an approved spec says otherwise; a repeating loading animation uses the linear one.
- All Web motion must stay usable under `prefers-reduced-motion`. The shared reduced-motion policy already collapses transitions and animations to near-instant, so don't write per-component fallbacks.
- Don't rely on animation alone to communicate state or navigation.

## Icon System

Nido has two kinds of icons:

- **Icon roles** for UI and Nido semantic icons. A role is a purpose-named ID (`ui.*`, `nido.*`) registered once in Core's browser-safe `packages/core/src/icons/icon-roles.ts`. The Web imports it from `@nido/core/icon-roles` under Core's names; never re-export it under other names.
- **Content icons** for files, folders, and provider objects. These come from icon providers.

The role system lives in `@nido/ui`; `repo-structure.md` ("`packages/ui`") says what it holds and how the app gives it the user's chosen icons. `ItemIcon` and the content icon providers stay in Web's `components/nido/`.

### Icon Roles

- Render role icons with `<UiIcon icon="…" />`, passing a role ID.
- Name roles in components, `@nido/ui`'s basic components, and stories. Don't import `@hugeicons/*`, `@solar-icons/react`, or `lucide-react` there.
- Only `@nido/ui`'s `ui-icon-sources.ts` imports icon libraries. `icon-library-imports.test.ts`, in `packages/ui/src/icons/` and in `apps/web/src/components/icons/`, fails on any other icon-library import.
- Only the provider-brand provider (`simple-provider-icon-provider.ts`) imports `simple-icons`. The Web app's test enforces this.
- A role's default is Hugeicons Stroke Rounded, Solar (Linear/Bold), or Lucide artwork, or another role it inherits from.
- Add a new role (with a title) instead of reusing one with a different purpose, even if the artwork matches. Inherit from another role only when the child should follow its parent everywhere.
- Resolve roles through Core's `resolveIconRole`. It checks override layers (user overrides first, then the icon theme) across the whole inheritance chain before falling back to the default.
- `UiIcon` owns stroke and active treatment:
  - Hugeicons: 1.5 stroke, 2.0 when active.
  - Lucide: 2.0 stroke, never filled.
  - Solar: Linear, Bold when active.
  - Roles without an active state ignore `active`. Checkmarks always use Solar Bold.
- Don't reintroduce Phosphor imports into Web code.

**Current State:** `UiIcon` passes one override layer, the user's chosen icons for the current interface icon theme (from `UiIconProvider`), plus an item's own icon when it has one. Icon themes add no layer of their own yet.

### Icon Sizing

- Use `size="file"` by default for `ItemIcon` and its placeholder. **File icon size** under **Appearance → Icons** sets the icon to 1.4, 1.55, or 1.7 times the adjacent text size. The default is 1.55. For other icons beside a label, use `size="text"` (`1.4em`).
- Use `size="activity-bar"` for activity bar icons (18, 21, or 24 px) and `size="top-row"` for buttons at the top of a panel (18, 20, or 22 px). Both follow **Interface icon size**. Use `size="tree-arrow"` for the arrow beside a folder (12, 14, or 16 px). It follows **File icon size**. Keep the values in `tokens.css` and leave button sizes and row heights unchanged.
- Standalone UI icons default to `1.125rem` (18px at the normal root size).
- `UiIcon` sets its size inline, so it beats container rules like `Button`'s SVG sizing. Keep the default 18 px icon in other icon-only buttons. Reserve `size="text"` for icons beside labels.
- Override size only for deliberate compact indicators/disclosures or standalone illustrative icons.

### Icon Licenses

UI icon artwork is compiled into the bundle, so Vite copies each library's license into the build:

| Library   | License                                  | Build path                                                         |
| --------- | ---------------------------------------- | ------------------------------------------------------------------ |
| Solar     | MIT code, CC BY 4.0 artwork (480 Design) | `licenses/solar-icons/`                                            |
| Lucide    | ISC, plus MIT for Feather-derived icons  | `licenses/lucide/`                                                 |
| Hugeicons | MIT                                      | `licenses/hugeicons/core-free-icons/`, `licenses/hugeicons/react/` |

Keep these shipping. Add a copy for any new icon library.

### Content Icons and Providers

- Resolve content icons through the shared icon-provider boundary. Keep filesystem, Nido-semantic, and provider-brand providers separate, so switching icon sources doesn't mean rewriting product components.
- Keep concrete icon packages inside provider implementations. Product components like `ItemIcon` consume normalized resolved icons. They don't branch on Modern File Icons, Hugeicons, Simple Icons, or future packs.
- Use filesystem theme assets for local files/folders and provider-native brand artwork for provider objects. Don't swap those for icon roles.
- The default filesystem provider is Modern File Icons: a pinned GitHub Release tarball, resolved through the shared VS Code icon-theme manifest resolver (`src/lib/vscode-icon-theme-manifest.ts`).
- Vite copies its artwork and license notices to `icon-themes/modern-file-icons/<version>/` under the base URL. Never load filesystem artwork from a CDN or the network at runtime.
- Unrecognized files and folders use the filesystem theme's default artwork. In lists, use `nido.container.collapsed` (Lucide `Folder`) and `nido.container.expanded` (Lucide `FolderOpen`) when the theme has no default folder icon. In menus, always use `nido.container.collapsed` for **New folder** and `nido.file` for **New file**, regardless of the file icon pack.
- Filesystem artwork follows the selected Nido theme's light/dark mode (`useAppearanceMode`), not the OS preference.
- Image icons keep their logical layout size. Manifest bleed and fixed-size artwork draw around that box, and the SVGs are never recolored.
- Pass `filesystemOptions` only from real Core/workspace data. Don't guess them:
  - no paths from display names or a tree's depth order;
  - no language IDs from file extensions (extensions are already matched);
  - no `root` from tree depth (depth-0 rows are children of the Nest root, not roots).

**Current State:** Workspace items carry their Nest path but no language ID or root flag, and the icon components don't take the path yet. So the Explorer's `SidebarEntry` rows, `ContentsGrid`, `ContentsTable`, `AppTabs`, and `PreviewMode` match filesystem icons by name only. Parent-qualified, language-ID, and root-folder mappings stay inactive there.

## Performance

- Avoid giant components. They're hard to review and tend to rerender more than they need to (see `modularity.md`).
- Avoid prop patterns that cause unnecessary rerenders.
- Avoid oversized client dependencies when a smaller existing option works. Every one of them adds to the bundle.
- Measure before adding broad memoization. It adds complexity and can hide the real cause.
