import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Tailwind Merge doesn't know Nido's text-size names. Without these it takes `text-ui-base` for a
// color and drops `text-primary-foreground`, so a button loses its white label.
const mergeClasses = extendTailwindMerge({
  extend: {
    // List every shape from `tokens.css` so a caller can override a component’s radius, for example
    // with `rounded-small` after `rounded-placeholder`. Otherwise both classes remain and CSS order
    // decides which wins. The radius test checks this list.
    theme: {
      radius: [
        "control",
        "control-sm",
        "field",
        "field-sm",
        "message-box",
        "tab",
        "tab-joined",
        "icon-button",
        "icon-button-sm",
        "viewer",
        "surface",
        "nested",
        "navigation",
        "menu",
        "menu-item",
        "tooltip",
        "toast",
        "dialog",
        "card",
        "notice",
        "multiline",
        "placeholder",
        "small",
        "checkbox",
        "radio",
        "switch",
        "chip",
        "inset",
        "sheet",
        "choice-card",
        "choice-preview",
        "corner-label",
        "round",
      ],
    },
    classGroups: {
      "font-size": [
        {
          text: [
            "page-title",
            "content-h1",
            "content-h2",
            "content-h3",
            "content-h4",
            "content-h5",
            "content-h6",
            "content-body",
            "ui-title",
            "ui-heading",
            "ui-base",
            "ui-sm",
            "ui-xs",
            "ui-tooltip",
            "editor-base",
            "control",
            "control-sm",
            "field",
            "label",
            "navigation",
            "sub",
            "menu",
            "menu-sm",
            "menu-shortcut",
            "tooltip",
            "toast",
            "dialog-title",
            "dialog-description",
            "sheet-title",
            "sheet-description",
            "card-body",
            "card-title",
            "card-description",
            "table",
            "table-caption",
            "contents",
            "dialog",
            "sheet",
            "notice",
          ],
        },
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return mergeClasses(clsx(inputs));
}
