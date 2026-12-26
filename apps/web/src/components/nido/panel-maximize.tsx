import { createContext, use } from "react";
import { MaximizeButton } from "./MaximizeButton";

/**
 * The Maximize of the panel a page shows in: whether that panel is maximized, and what toggles
 * it. None where the panel opens over the page, which already fills the screen or most of it.
 */
export const PanelMaximizeContext = createContext<{
  maximized: boolean;
  onToggle(): void;
} | null>(null);

/**
 * The shown panel's Maximize, for a page's own top row: just before More actions where the row
 * has it, otherwise last. Nothing where the panel has no Maximize.
 */
export function PanelMaximizeButton() {
  const panel = use(PanelMaximizeContext);
  return panel ? <MaximizeButton maximized={panel.maximized} onToggle={panel.onToggle} /> : null;
}
