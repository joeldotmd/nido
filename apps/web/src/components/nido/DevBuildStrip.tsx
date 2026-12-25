import { useEffect, useLayoutEffect, useRef } from "react";
import { InlineCode } from "./code/InlineCode";

/** Put in front of the browser tab's title while a dev build's pages are open. */
export const DEV_BUILD_TITLE_PREFIX = "dev · ";

/**
 * A strip across the top of every page that says it's a dev build and which Home it uses. It also
 * puts "dev" in front of the tab's title. Only a dev build's answer names them, so an installed
 * copy never draws it.
 */
export function DevBuildStrip({ checkout, homePath }: { checkout: string; homePath: string }) {
  const strip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const title = document.title;
    document.title = `${DEV_BUILD_TITLE_PREFIX}${title}`;
    return () => {
      document.title = title;
    };
  }, []);

  // Pages that fill the screen (`h-app`, `min-h-app`) leave room for the strip's measured height,
  // however many lines its paths wrap to on a narrow screen.
  useLayoutEffect(() => {
    const element = strip.current;
    if (!element) return;
    const root = document.documentElement.style;
    const measure = () =>
      root.setProperty("--nido-dev-strip-height", `${element.getBoundingClientRect().height}px`);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      root.removeProperty("--nido-dev-strip-height");
    };
  }, []);

  return (
    <div
      ref={strip}
      className="bg-status-warning text-status-warning-foreground text-ui-sm px-4 py-1 text-center [overflow-wrap:anywhere]"
    >
      <p>
        Dev build from <InlineCode>{checkout}</InlineCode>. Using Home at{" "}
        <InlineCode>{homePath}</InlineCode>.
      </p>
    </div>
  );
}
