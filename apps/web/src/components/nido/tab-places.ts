import { useMemo, useState } from "react";
import { useWorkspace } from "./workspace-context";

type Kept<Value> = { nestId: string; tabKey: string; value: Value };

/** Every part's places, so a closed tab's go in one sweep. */
const allParts = new Set<Map<string, Kept<unknown>>>();

const keyOf = (nestId: string, tabKey: string) => `${nestId}:${tabKey}`;

/**
 * One part of where a tab was left, such as its scroll or a file's zoom. Only the current tab's
 * page is drawn, so a tab that shows again reads its place back from here. It's gone when the tab
 * closes or the page reloads.
 */
export type TabPart<Value> = {
  kept(nestId: string, tabKey: string): Value | null;
  keep(nestId: string, tabKey: string, value: Value): void;
};

export function tabPart<Value>(): TabPart<Value> {
  const places = new Map<string, Kept<Value>>();
  allParts.add(places);
  return {
    kept: (nestId, tabKey) => places.get(keyOf(nestId, tabKey))?.value ?? null,
    keep: (nestId, tabKey, value) =>
      void places.set(keyOf(nestId, tabKey), { nestId, tabKey, value }),
  };
}

/** Forgets every part of `nestId`'s tabs that are gone (`isOpen` false). */
export function forgetClosedTabs(nestId: string, isOpen: (tabKey: string) => boolean): void {
  for (const places of allParts) {
    for (const [key, kept] of places) {
      if (kept.nestId === nestId && !isOpen(kept.tabKey)) places.delete(key);
    }
  }
}

/** Forgets every tab's place, for tests. */
export function forgetTabPlaces(): void {
  for (const places of allParts) places.clear();
}

/** A part's place for one tab: what it was left at, and keeping where it is now. */
export type TabPlace<Value> = { kept(): Value | null; keep(value: Value): void };

/**
 * While the tab isn't open, reads give null and nothing is kept, so a page shown without a tab, or
 * still drawn as its tab closes, leaves nothing behind.
 */
export function useTabPart<Value>(part: TabPart<Value>, tabKey: string | null): TabPlace<Value> {
  const { nest, tabFor } = useWorkspace();
  return useMemo(() => {
    const openKey = () => (tabKey !== null && tabFor(tabKey) ? tabKey : null);
    return {
      kept: () => {
        const key = openKey();
        return key === null ? null : part.kept(nest.id, key);
      },
      keep: (value: Value) => {
        const key = openKey();
        if (key !== null) part.keep(nest.id, key, value);
      },
    };
  }, [part, nest.id, tabKey, tabFor]);
}

/** Keep the choice across tab switches. Null means no choice yet. */
export function useTabChoice<Value>(
  part: TabPart<Value>,
  tabKey: string | null,
): [Value | null, (value: Value) => void] {
  const place = useTabPart(part, tabKey);
  const [chosen, setChosen] = useState<Value | null>(null);
  const choose = (value: Value) => {
    setChosen(value);
    place.keep(value);
  };
  return [chosen ?? place.kept(), choose];
}
