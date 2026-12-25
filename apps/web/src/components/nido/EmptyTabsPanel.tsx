import { useEffect, useRef, type ReactNode } from "react";

/**
 * The tab panel while no tab is open. Its title takes focus when it shows, as after the last tab
 * closes, unless a tab has focus, as when the last tab moved to a side panel.
 */
export function EmptyTabsPanel({ actions }: { actions: ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (document.activeElement?.getAttribute("role") !== "tab") title.current?.focus();
  }, []);
  return (
    <div className="bg-canvas text-foreground @container grid h-full place-items-center px-6 py-10">
      <div className="flex max-w-md flex-col items-center text-center">
        <h1 ref={title} tabIndex={-1} className="nido-page-title outline-none">
          No open tabs
        </h1>
        <p className="text-ui-base text-muted-foreground mt-3">Open an item from the sidebar.</p>
        <div className="mt-6 flex flex-col items-stretch gap-2 @sm:flex-row @sm:flex-wrap @sm:justify-center">
          {actions}
        </div>
      </div>
    </div>
  );
}
