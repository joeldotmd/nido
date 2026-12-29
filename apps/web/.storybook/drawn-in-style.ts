import { styleTemplateAttribute, type StyleTemplate } from "@nido/ui/style-templates";

/**
 * Run `measure` with transitions off so the browser reports the requested style's values
 * immediately. Restore the previous style afterward, even if the check fails.
 */
export function drawnInStyle<T>(style: StyleTemplate, measure: () => T): T {
  const root = document.documentElement;
  const before = root.getAttribute(styleTemplateAttribute);
  const still = document.createElement("style");
  still.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(still);
  root.setAttribute(styleTemplateAttribute, style);
  try {
    return measure();
  } finally {
    still.remove();
    if (before === null) root.removeAttribute(styleTemplateAttribute);
    else root.setAttribute(styleTemplateAttribute, before);
  }
}
