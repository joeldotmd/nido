// These are bundled through static import() targets, so later Appearance settings can
// switch families offline without requiring a font catalog or remote CDN.
export const bundledFonts = {
  manrope: { family: '"Manrope Variable", "Manrope", sans-serif', category: "sans" },
  inter: { family: '"Inter Variable", "Inter", sans-serif', category: "sans" },
  geist: { family: '"Geist Variable", "Geist", sans-serif', category: "sans" },
  "source-sans-3": {
    family: '"Source Sans 3 Variable", "Source Sans 3", sans-serif',
    category: "sans",
  },
  "ibm-plex-mono": { family: '"IBM Plex Mono", ui-monospace, monospace', category: "mono" },
  "jetbrains-mono": {
    family: '"JetBrains Mono Variable", "JetBrains Mono", monospace',
    category: "mono",
  },
  "geist-mono": { family: '"Geist Mono Variable", "Geist Mono", monospace', category: "mono" },
} as const;

export type BundledFontId = keyof typeof bundledFonts;
export const SANS_FONT_IDS = ["manrope", "inter", "geist", "source-sans-3"] as const;
export const MONO_FONT_IDS = ["ibm-plex-mono", "jetbrains-mono", "geist-mono"] as const;
export type SansFontId = (typeof SANS_FONT_IDS)[number];
export type MonoFontId = (typeof MONO_FONT_IDS)[number];

export function isSansFontId(value: unknown): value is SansFontId {
  return SANS_FONT_IDS.some((id) => id === value);
}

export function isMonoFontId(value: unknown): value is MonoFontId {
  return MONO_FONT_IDS.some((id) => id === value);
}
export type FontSlot = "ui" | "content" | "editor";

const fontLoaders: Record<BundledFontId, () => Promise<unknown>> = {
  manrope: () => import("@fontsource-variable/manrope/index.css"),
  inter: () => import("@fontsource-variable/inter/index.css"),
  geist: () => import("@fontsource-variable/geist/index.css"),
  "source-sans-3": () => import("@fontsource-variable/source-sans-3/index.css"),
  "ibm-plex-mono": () => import("@fontsource/ibm-plex-mono/400.css"),
  "jetbrains-mono": () => import("@fontsource-variable/jetbrains-mono/index.css"),
  "geist-mono": () => import("@fontsource-variable/geist-mono/index.css"),
};

const loadedFonts = new Map<BundledFontId, Promise<unknown>>();

export function loadBundledFont(fontId: BundledFontId) {
  let load = loadedFonts.get(fontId);
  if (!load) {
    load = fontLoaders[fontId]().catch((error: unknown) => {
      loadedFonts.delete(fontId);
      throw error;
    });
    loadedFonts.set(fontId, load);
  }
  return load;
}

const fontSlotVars: Record<FontSlot, string> = {
  ui: "--font-ui-family",
  content: "--font-content-family",
  editor: "--font-editor-family",
};

export async function applyBundledFont(
  element: HTMLElement,
  slot: FontSlot,
  fontId: BundledFontId,
) {
  const font = bundledFonts[fontId];
  if ((slot === "editor") !== (font.category === "mono")) {
    throw new Error(`Font ${fontId} is not valid for the ${slot} slot.`);
  }
  await loadBundledFont(fontId);
  element.style.setProperty(fontSlotVars[slot], font.family);
}

export function clearBundledFont(element: HTMLElement, slot: FontSlot) {
  element.style.removeProperty(fontSlotVars[slot]);
}
