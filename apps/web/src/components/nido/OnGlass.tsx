import { useInvertedGlassMode } from "@nido/ui";
import type { ReactNode } from "react";
import { AppearanceModeContext, useAppearanceMode } from "@/appearance/appearance-mode";

/**
 * Gives file icons on a glass surface the variant for the surface's mode, which Inverted glass
 * makes the opposite of the page's. Pass false for `glass` while the surface is solid.
 */
export function OnGlass({ glass = true, children }: { glass?: boolean; children: ReactNode }) {
  const page = useAppearanceMode();
  const inverted = useInvertedGlassMode();
  return (
    <AppearanceModeContext.Provider value={(glass ? inverted : null) ?? page}>
      {children}
    </AppearanceModeContext.Provider>
  );
}
