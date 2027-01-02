import { useMemo, useSyncExternalStore } from "react";
import {
  defaultSize,
  defaultStyleTemplate,
  sizeAttribute,
  styleTemplateAttribute,
} from "../style-templates/templates";

const GLASS =
  "nido-menu-surface bg-[var(--glass-fill,var(--popover))] text-popover-foreground backdrop-blur-(--glass-blur)";

/** A local theme can reset the page’s font, spacing and icon sizes. */
const copied = [
  styleTemplateAttribute,
  sizeAttribute,
  "data-interface-icon-size",
  "data-file-icon-size",
];

/** Layer the field tint over a solid base so the page can’t show through the field. */
export const FIELD_ON_GLASS =
  "bg-popover bg-[linear-gradient(var(--field-fill),var(--field-fill))] dark:bg-popover";

/** The page can omit default settings, but a nested theme still needs them. */
const defaults = new Map<string, string>([
  [styleTemplateAttribute, defaultStyleTemplate],
  [sizeAttribute, defaultSize],
]);

const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

/** Share one observer so open popups follow changes to the page’s appearance. */
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (observer === null) {
    observer = new MutationObserver(() => {
      for (const each of listeners) each();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-surface", ...copied],
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    observer?.disconnect();
    observer = null;
  };
}

type Mode = "light" | "dark";

/** The mode of glass surfaces while Surface style is Inverted glass, and null for other styles. */
function invertedMode(): Mode | null {
  const page = document.documentElement;
  if (page.dataset.surface !== "inverted-glass") return null;
  return page.classList.contains("dark") ? "light" : "dark";
}

/** A string keeps the snapshot stable when the surface’s theme and settings haven’t changed. */
function invertedAttributes(): string {
  const mode = invertedMode();
  if (mode === null) return "";
  const page = document.documentElement;
  const attributes = copied.flatMap((name) => {
    const value = page.getAttribute(name) ?? defaults.get(name);
    return value === undefined ? [] : [[name, value]];
  });
  return JSON.stringify({ ...Object.fromEntries(attributes), className: mode });
}

type SurfaceProps = { className?: string } & Record<`data-${string}`, string>;

/**
 * Props for an element drawn as glass. With Inverted glass they give it the whole opposite theme,
 * so the text, fields and buttons inside match it. Pass false while the element isn't glass.
 */
export function useGlassTheme(glass = true): SurfaceProps {
  const inverted = useSyncExternalStore(subscribe, invertedAttributes, () => "");
  return useMemo(() => (glass && inverted !== "" ? JSON.parse(inverted) : {}), [glass, inverted]);
}

/** The mode of glass surfaces that differ from the page, for artwork with light and dark variants. */
export function useInvertedGlassMode(): Mode | null {
  return useSyncExternalStore(subscribe, invertedMode, () => null);
}

/** The fill, blur and theme of a menu or popover. */
export function useMenuSurface(): SurfaceProps & { className: string } {
  const theme = useGlassTheme();
  return useMemo(
    () => ({ ...theme, className: theme.className ? `${theme.className} ${GLASS}` : GLASS }),
    [theme],
  );
}
