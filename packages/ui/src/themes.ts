import type { ColorThemeChoice, ThemeId } from "@nido/core/settings-contract";
import { BRAND_INK } from "./brand";

// Core owns accepted theme IDs and display names. Components consume semantic tokens independently
// of theme identity.
export type NidoThemeId = ThemeId;
export type NidoColorTheme = {
  mode: "light" | "dark";
  /**
   * The tabs row's color (`--chrome` in `tokens.css`), for an installed app's title bar. The Web
   * app's `index.html` paints Dark's before the app loads, so keep the three in step.
   */
  chrome: string;
  editor: {
    canvas: string;
    foreground: string;
    lineNumber: string;
    selection: string;
    border: string;
  };
};

export const bundledThemes: Record<NidoThemeId, NidoColorTheme> = {
  "nido-light": {
    mode: "light",
    chrome: "#F6F6F6",
    editor: {
      canvas: "#FFFFFF",
      foreground: BRAND_INK,
      lineNumber: "#656565",
      selection: "#DBE3FF",
      border: "#DADADA",
    },
  },
  "nido-dark": {
    mode: "dark",
    chrome: "#1A1A1A",
    editor: {
      canvas: BRAND_INK,
      foreground: "#F0F0F0",
      lineNumber: "#BDBDBD",
      selection: "#293554",
      border: "#424242",
    },
  },
};

/** The theme Color theme's `choice` shows: System picks Light or Dark by `systemMode`. */
export function themeForChoice(
  choice: ColorThemeChoice,
  systemMode: NidoColorTheme["mode"],
): NidoThemeId {
  if (choice !== "system") return choice;
  return systemMode === "dark" ? "nido-dark" : "nido-light";
}

export function applyNidoTheme(element: HTMLElement, themeId: NidoThemeId) {
  const theme = bundledThemes[themeId];
  element.classList.toggle("dark", theme.mode === "dark");
  element.ownerDocument
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme.chrome);
}

/** True when this build can render `id`. Guards against a newer API sending a theme it doesn't ship. */
export function isBundledThemeId(id: string): id is NidoThemeId {
  return Object.hasOwn(bundledThemes, id);
}

/** True when this build can show Color theme's `value`: a theme it ships, or System. */
export function isColorThemeChoice(value: string): value is ColorThemeChoice {
  return value === "system" || isBundledThemeId(value);
}
