import { useMemo, useSyncExternalStore } from "react";
import {
  defaultSize,
  defaultStyleTemplate,
  sizeAttribute,
  styleTemplateAttribute,
} from "../style-templates/templates";

const GLASS =
  "nido-menu-surface bg-[var(--glass-fill,var(--popover))] text-popover-foreground backdrop-blur-(--glass-blur)";

/** A local dark theme can reset the page’s font, spacing and icon sizes. */
const copied = [
  styleTemplateAttribute,
  sizeAttribute,
  "data-interface-icon-size",
  "data-file-icon-size",
];

/** Layer the field tint over a solid base so the page can’t show through the field. */
export const FIELD_ON_GLASS =
  "bg-popover bg-[linear-gradient(var(--field-fill),var(--field-fill))] dark:bg-popover";

/** The page can omit default settings, but a nested dark theme still needs them. */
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

/** A string keeps the snapshot stable when the dark popup’s settings haven’t changed. */
function darkAttributes(): string {
  const page = document.documentElement;
  if (page.dataset.surface !== "dark-glass" || page.classList.contains("dark")) return "";
  return JSON.stringify(
    copied.flatMap((name) => {
      const value = page.getAttribute(name) ?? defaults.get(name);
      return value === undefined ? [] : [[name, value]];
    }),
  );
}

/** Dark glass on a light page needs the full dark theme so fields and buttons match the popup. */
export function useMenuSurface(): { className: string } & Record<`data-${string}`, string> {
  const dark = useSyncExternalStore(subscribe, darkAttributes, () => "");
  return useMemo(() => {
    if (dark === "") return { className: GLASS };
    const pairs: [`data-${string}`, string][] = JSON.parse(dark);
    const attributes = Object.fromEntries(pairs);
    return { ...attributes, className: `dark ${GLASS}` };
  }, [dark]);
}
