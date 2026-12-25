import { readStored, writeStored } from "@/lib/browser-storage";
import { isSize, type Size } from "@nido/ui/style-templates";

// The inline script in `index.html` reads this key before the first paint; keep the two in step.
const STORAGE_KEY = "nido.size";

/** Remembers Size from settings, for this browser's next first paint. */
export function rememberSize(size: Size) {
  writeStored(STORAGE_KEY, size);
}

/** The size this browser showed last, for when settings haven't arrived. */
export function rememberedSize(): Size | undefined {
  return readStored(STORAGE_KEY, isSize);
}
