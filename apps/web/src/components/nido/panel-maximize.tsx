import { createContext, use, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { MaximizeButton } from "./MaximizeButton";
import { hiddenRowClasses, useMaximizedLayout } from "./use-maximize";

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
  return panel ? (
    <MaximizeButton maximized={panel.maximized} onToggle={panel.onToggle} iconSize="default" />
  ) : null;
}

/**
 * Give pages without a toolbar a Restore button while the panel is maximized.
 * Without it, touchscreen users have no way to bring the side panels back.
 */
export function PageWithoutRow({ children }: { children: ReactNode }) {
  const panel = use(PanelMaximizeContext);
  const layout = useMaximizedLayout();
  const pageRef = useRef<HTMLDivElement>(null);
  const rowHidden = layout?.hides === "everything-else";
  return (
    <div ref={pageRef} tabIndex={-1} className="flex h-full flex-col outline-none">
      {panel?.maximized ? (
        <div
          data-maximize-row={rowHidden || undefined}
          className={cn(
            "flex h-10 shrink-0 items-center justify-end px-5",
            rowHidden && ["bg-canvas", hiddenRowClasses("item", layout.revealed)],
          )}
        >
          <MaximizeButton
            maximized
            iconSize="default"
            onToggle={() => {
              panel.onToggle();
              // Move focus to the page before the Restore button disappears.
              pageRef.current?.focus();
            }}
          />
        </div>
      ) : null}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}
