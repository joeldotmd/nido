import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Tailwind Merge doesn't know Nido's text-size names. Without these it takes `text-ui-base` for a
// color and drops `text-primary-foreground`, so a button loses its white label.
const mergeClasses = extendTailwindMerge({
  extend: {
    // The named shapes, so a caller's corner still replaces a component's (`rounded-small` over
    // `rounded-placeholder`).
    theme: {
      radius: [
        "placeholder",
        "small",
        "checkbox",
        "chip",
        "inset",
        "sheet",
        "dialog",
        "card",
        "notice",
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
