import { sizeAttribute, styleTemplateAttribute } from "@nido/ui/style-templates";
import { useSyncExternalStore } from "react";

/** The page attributes that change sizes in tokens.css: the style template and Appearance → Size. */
const sizingAttributes = [styleTemplateAttribute, sizeAttribute];

/** Each measured length, with the attributes' values it was measured for. */
const measured = new Map<string, { pixels: number; key: string }>();

function attributesKey(): string {
  const root = document.documentElement;
  return sizingAttributes.map((name) => root.getAttribute(name) ?? "").join("|");
}

/** A CSS length in pixels, read from a hidden box of that height. */
function measure(length: string, fallback: number): number {
  const probe = document.createElement("div");
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.height = length;
  document.body.append(probe);
  const pixels = probe.getBoundingClientRect().height;
  probe.remove();
  return pixels > 0 ? pixels : fallback;
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: sizingAttributes,
  });
  return () => observer.disconnect();
}

/**
 * Measures again when the template or the size changed, even while nothing was watching, as when
 * `AppearanceProvider` sets the size after the first render.
 */
function snapshot(length: string, fallback: number): number {
  const key = attributesKey();
  const known = measured.get(length);
  if (known && known.key === key) return known.pixels;
  const pixels = measure(length, fallback);
  measured.set(length, { pixels, key });
  return pixels;
}

/**
 * A CSS length from tokens.css in pixels, for a virtual list that needs a number. It follows the
 * style template and Appearance → Size. `fallback` is Luma's value at Normal, for a page without
 * the stylesheet, such as a unit test's.
 */
export function useCssPixels(length: string, fallback: number): number {
  return useSyncExternalStore(
    subscribe,
    () => snapshot(length, fallback),
    () => fallback,
  );
}
