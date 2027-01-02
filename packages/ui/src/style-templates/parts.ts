import type { ShadcnStyle } from "./shadcn-values";

/**
 * Each part of Nido's basic components (`../components/`) and the shadcn part it matches. A key is
 * the part's `data-slot`, then a variant where shadcn styles that variant as a part of its own
 * (`"button size=sm"`). A value is the part's class in shadcn's style files (`cn-…`). A part those
 * files style in no style, such as `card-action`, is left out.
 */
export const nidoParts = {
  alert: "cn-alert",
  "alert variant=default": "cn-alert-variant-default",
  "alert variant=destructive": "cn-alert-variant-destructive",
  "alert-title": "cn-alert-title",
  "alert-description": "cn-alert-description",

  button: "cn-button",
  "button variant=default": "cn-button-variant-default",
  "button variant=destructive": "cn-button-variant-destructive",
  "button variant=outline": "cn-button-variant-outline",
  "button variant=secondary": "cn-button-variant-secondary",
  "button variant=ghost": "cn-button-variant-ghost",
  "button variant=link": "cn-button-variant-link",
  "button size=default": "cn-button-size-default",
  "button size=sm": "cn-button-size-sm",
  "button size=lg": "cn-button-size-lg",
  "button size=icon": "cn-button-size-icon",
  "button size=icon-sm": "cn-button-size-icon-sm",
  "button size=icon-lg": "cn-button-size-icon-lg",

  card: "cn-card",
  "card-header": "cn-card-header",
  "card-title": "cn-card-title",
  "card-description": "cn-card-description",
  "card-content": "cn-card-content",
  "card-footer": "cn-card-footer",

  checkbox: "cn-checkbox",
  "checkbox-indicator": "cn-checkbox-indicator",

  "context-menu-content": "cn-context-menu-content",
  "context-menu-item": "cn-context-menu-item",
  "context-menu-checkbox-item": "cn-context-menu-checkbox-item",
  "context-menu-radio-item": "cn-context-menu-radio-item",
  "context-menu-label": "cn-context-menu-label",
  "context-menu-separator": "cn-context-menu-separator",
  "context-menu-shortcut": "cn-context-menu-shortcut",
  "context-menu-sub-trigger": "cn-context-menu-sub-trigger",
  "context-menu-sub-content": "cn-context-menu-subcontent",

  "dialog-overlay": "cn-dialog-overlay",
  "dialog-content": "cn-dialog-content",
  "dialog-close": "cn-dialog-close",
  "dialog-header": "cn-dialog-header",
  "dialog-footer": "cn-dialog-footer",
  "dialog-title": "cn-dialog-title",
  "dialog-description": "cn-dialog-description",

  "dropdown-menu-content": "cn-dropdown-menu-content",
  "dropdown-menu-item": "cn-dropdown-menu-item",
  "dropdown-menu-checkbox-item": "cn-dropdown-menu-checkbox-item",
  "dropdown-menu-radio-item": "cn-dropdown-menu-radio-item",
  "dropdown-menu-label": "cn-dropdown-menu-label",
  "dropdown-menu-separator": "cn-dropdown-menu-separator",
  "dropdown-menu-shortcut": "cn-dropdown-menu-shortcut",
  "dropdown-menu-sub-trigger": "cn-dropdown-menu-sub-trigger",
  "dropdown-menu-sub-content": "cn-dropdown-menu-sub-content",

  input: "cn-input",
  label: "cn-label",

  "radio-group": "cn-radio-group",
  "radio-group-item": "cn-radio-group-item",
  "radio-group-indicator": "cn-radio-group-indicator",

  "select-trigger": "cn-select-trigger",
  "select-value": "cn-select-value",
  "select-content": "cn-select-content",
  "select-group": "cn-select-group",
  "select-label": "cn-select-label",
  "select-item": "cn-select-item",
  "select-separator": "cn-select-separator",
  "select-scroll-up-button": "cn-select-scroll-up-button",
  "select-scroll-down-button": "cn-select-scroll-down-button",

  "sheet-overlay": "cn-sheet-overlay",
  "sheet-content": "cn-sheet-content",
  "sheet-close": "cn-sheet-close",
  "sheet-header": "cn-sheet-header",
  "sheet-footer": "cn-sheet-footer",
  "sheet-title": "cn-sheet-title",
  "sheet-description": "cn-sheet-description",

  skeleton: "cn-skeleton",

  switch: "cn-switch",
  "switch-thumb": "cn-switch-thumb",

  "table-container": "cn-table-container",
  table: "cn-table",
  "table-header": "cn-table-header",
  "table-body": "cn-table-body",
  "table-footer": "cn-table-footer",
  "table-row": "cn-table-row",
  "table-head": "cn-table-head",
  "table-cell": "cn-table-cell",
  "table-caption": "cn-table-caption",

  textarea: "cn-textarea",
  toast: "cn-toast",
  "tooltip-content": "cn-tooltip-content",
} as const satisfies Record<string, `cn-${string}`>;

export type NidoPart = keyof typeof nidoParts;

/** A property the style test compares, as shadcn's style files write it. */
export type MeasuredProperty =
  "border-radius" | "height" | "width" | "padding" | "padding-inline" | "gap" | "font-size";

/**
 * Nido's own parts, which aren't shadcn components, and the shadcn part each follows: it takes that
 * part's values for the listed properties, and only those. A key is the part's `data-nido-part`,
 * then a size where one follows a different shadcn size (`"sidebar-row size=sm"`). Opened tabs are
 * document tabs, not shadcn's segmented tabs, so they follow the small button.
 */
export const followedParts = {
  "sidebar-row": {
    follows: ["cn-sidebar-menu-button", "cn-sidebar-menu-button-size-default"],
    properties: ["border-radius", "height", "font-size"],
  },
  // Compare the height and corners of a Settings section with the small row in shadcn. The section
  // uses `--sub-text` so its label stays smaller than the category name.
  "sidebar-row size=sm": {
    follows: ["cn-sidebar-menu-button", "cn-sidebar-menu-button-size-sm"],
    properties: ["border-radius", "height"],
  },
  "activity-bar-button": {
    follows: ["cn-button", "cn-button-size-icon"],
    properties: ["border-radius", "width", "height"],
  },
  tab: {
    follows: ["cn-button", "cn-button-size-sm"],
    properties: ["border-radius", "height", "font-size"],
  },
  "contents-card": { follows: ["cn-card"], properties: ["border-radius"] },
  "list-head": { follows: ["cn-table-head"], properties: ["height", "padding-inline"] },
  "list-cell": { follows: ["cn-table-cell"], properties: ["padding"] },
} as const satisfies Record<
  string,
  { follows: readonly `cn-${string}`[]; properties: readonly MeasuredProperty[] }
>;

export type FollowedPart = keyof typeof followedParts;

/**
 * Expected values for intentional differences from shadcn, grouped by style, part, and property. In
 * Sharp, radio buttons and switches have square corners like checkboxes. In Luma and Maia, a submenu
 * row has the same icon gap as the other rows, so their labels line up.
 */
export const agreedValues: Partial<
  Record<ShadcnStyle, Partial<Record<NidoPart, Partial<Record<MeasuredProperty, string>>>>>
> = {
  luma: { "dropdown-menu-sub-trigger": { gap: "calc(var(--spacing) * 2.5)" } },
  maia: { "dropdown-menu-sub-trigger": { gap: "calc(var(--spacing) * 2.5)" } },
  lyra: {
    "radio-group-item": { "border-radius": "0" },
    switch: { "border-radius": "0" },
    "switch-thumb": { "border-radius": "0" },
  },
};

/**
 * These differences from shadcn apply to every style. The radio indicator fills the space inside
 * the border. This test skips percentage dimensions, so `CenteredMarks.stories.tsx` checks the
 * dot’s position directly.
 */
export const agreedInEveryStyle: Partial<
  Record<NidoPart, Partial<Record<MeasuredProperty, string>>>
> = {
  "radio-group-indicator": { width: "100%", height: "100%" },
};

/** Every shadcn part in both lists, once each. */
export const mappedShadcnParts: readonly string[] = [
  ...new Set([
    ...Object.values(nidoParts),
    ...Object.values(followedParts).flatMap((part) => part.follows),
  ]),
].sort();
