import { useEffect, useLayoutEffect, type ReactNode } from "react";
import {
  applyNidoTheme,
  bundledFonts,
  bundledThemes,
  loadBundledFont,
  themeForChoice,
  type FontSlot,
  type SansFontId,
  type MonoFontId,
} from "@nido/ui";
import type { ColorThemeChoice, NidoSettings } from "@nido/core/settings-contract";
import {
  applySize,
  applyStyleTemplate,
  defaultSize,
  defaultStyleTemplate,
} from "@nido/ui/style-templates";
import { AppearanceModeContext, useSystemMode } from "./appearance-mode";

export type NidoAppearanceSelection = {
  /** Color theme's value; System follows the system's light or dark mode as it changes. */
  theme: ColorThemeChoice;
  /** Surface style's value, for floating surfaces such as Preview's controls. */
  surfaceStyle: NidoSettings["appearance.surfaceStyle"];
  /** Style template's value: the shapes and sizes of buttons, fields, menus and rows. */
  styleTemplate: NidoSettings["appearance.styleTemplate"];
  /** Size's value: how much room buttons, fields, menus and rows take, on any template. */
  size: NidoSettings["appearance.size"];
  uiFont: SansFontId;
  contentFont: SansFontId;
  editorFont: MonoFontId;
};

export const defaultAppearance: NidoAppearanceSelection = {
  theme: "nido-light",
  surfaceStyle: "glass",
  styleTemplate: defaultStyleTemplate,
  size: defaultSize,
  uiFont: "manrope",
  contentFont: "manrope",
  editorFont: "ibm-plex-mono",
};

function useSelectedFont(slot: FontSlot, id: SansFontId | MonoFontId) {
  useEffect(() => {
    const root = document.documentElement;
    const cssToken = `--font-${slot}-family`;
    let active = true;
    void loadBundledFont(id)
      .then(() => {
        if (active) root.style.setProperty(cssToken, bundledFonts[id].family);
      })
      .catch(() => {
        // Keep the CSS-bundled default/fallback when a local asset is unavailable.
      });
    return () => {
      active = false;
      root.style.removeProperty(cssToken);
    };
  }, [id, slot]);
}

export function AppearanceProvider({
  children,
  theme: choice = defaultAppearance.theme,
  surfaceStyle = defaultAppearance.surfaceStyle,
  styleTemplate = defaultAppearance.styleTemplate,
  size = defaultAppearance.size,
  uiFont = defaultAppearance.uiFont,
  contentFont = defaultAppearance.contentFont,
  editorFont = defaultAppearance.editorFont,
}: { children: ReactNode } & Partial<NidoAppearanceSelection>) {
  const theme = themeForChoice(choice, useSystemMode());
  useEffect(() => {
    applyNidoTheme(document.documentElement, theme);
    return () => document.documentElement.classList.remove("dark");
  }, [theme]);
  // `@nido/ui/tokens.css` switches the floating-surface tokens on this attribute.
  useEffect(() => {
    document.documentElement.dataset.surface = surfaceStyle;
    return () => document.documentElement.removeAttribute("data-surface");
  }, [surfaceStyle]);
  // Before the first paint, so a change draws in the new template at once and a play function
  // measures the template it asked for.
  useLayoutEffect(() => {
    applyStyleTemplate(styleTemplate);
    return () => applyStyleTemplate(defaultStyleTemplate);
  }, [styleTemplate]);
  useLayoutEffect(() => {
    applySize(size);
    return () => applySize(defaultSize);
  }, [size]);

  useSelectedFont("ui", uiFont);
  useSelectedFont("content", contentFont);
  useSelectedFont("editor", editorFont);

  return (
    <AppearanceModeContext.Provider value={bundledThemes[theme].mode}>
      {children}
    </AppearanceModeContext.Provider>
  );
}
