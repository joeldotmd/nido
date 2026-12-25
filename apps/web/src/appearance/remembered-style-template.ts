import { readStored, writeStored } from "@/lib/browser-storage";
import { isStyleTemplate, type StyleTemplate } from "@nido/ui/style-templates";

// The inline script in `index.html` reads this key before the first paint; keep the two in step.
const STORAGE_KEY = "nido.styleTemplate";

/** Remembers Style template from settings, for this browser's next first paint. */
export function rememberStyleTemplate(template: StyleTemplate) {
  writeStored(STORAGE_KEY, template);
}

/** The style template this browser showed last, for when settings haven't arrived. */
export function rememberedStyleTemplate(): StyleTemplate | undefined {
  return readStored(STORAGE_KEY, isStyleTemplate);
}
