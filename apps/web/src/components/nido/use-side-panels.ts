import type { ItemSummary } from "@nido/core/content-contract";
import { SIDE_PANEL_WIDTH, sidePanelWidth, type SidePanelPosition } from "@nido/ui";
import { useCallback, useState } from "react";
import { readStored, writeStored } from "@/lib/browser-storage";

const WIDTH_KEYS = {
  left: "nido.leftPanel.width",
  right: "nido.rightPanel.width",
} as const satisfies Record<SidePanelPosition, string>;

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** A side panel's width beside the main panel, which this browser remembers. */
function useStoredWidth(position: SidePanelPosition) {
  const [width, setStoredWidth] = useState(() => {
    const stored = readStored(WIDTH_KEYS[position], isNumber);
    return stored === undefined
      ? SIDE_PANEL_WIDTH[position].initial
      : sidePanelWidth(position, stored);
  });
  const setWidth = useCallback(
    (next: number) => {
      setStoredWidth(next);
      writeStored(WIDTH_KEYS[position], next);
    },
    [position],
  );
  return { width, setWidth };
}

const OPEN_KEYS = {
  left: "nido.leftPanel.open",
  right: "nido.rightPanel.open",
} as const satisfies Record<SidePanelPosition, string>;

// Beside the main panel, until the browser remembers otherwise.
const OPEN_AT_FIRST = { left: true, right: false } as const;

const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";

/** Whether a side panel starts open: beside the main panel, as the browser remembers; else closed. */
export function startsOpen(position: SidePanelPosition, beside: boolean): boolean {
  return beside && (readStored(OPEN_KEYS[position], isBoolean) ?? OPEN_AT_FIRST[position]);
}

/**
 * Whether a side panel is open. Beside the main panel, the browser remembers it; over the page,
 * it starts closed. Crossing that width starts it the new layout's way.
 */
function useStoredOpen(position: SidePanelPosition, beside: boolean) {
  const startOpen = () => startsOpen(position, beside);
  const [state, setState] = useState(() => ({ beside, open: startOpen() }));
  if (state.beside !== beside) setState({ beside, open: startOpen() });
  const setOpen = useCallback(
    (open: boolean) => {
      setState((current) => ({ ...current, open }));
      if (beside) writeStored(OPEN_KEYS[position], open);
    },
    [beside, position],
  );
  const close = useCallback(() => setOpen(false), [setOpen]);
  return { open: state.open, setOpen, close };
}

/** An item "View details" picked, and the key of the tab shown then, or null with none. */
export type PickedDetails = { item: ItemSummary; tab: string | null };

/**
 * The side panels' state for the workspace shell, for each position: whether it's open, and its
 * width beside the main panel, both of which this browser remembers (`beside` says whether the
 * panels sit beside the main panel). `switchSides` swaps the widths and open states.
 * Track which item “View details” opened and which tab was
 * active at the time. Call `unpick` to follow the active tab again.
 */
export function useSidePanels(beside: boolean) {
  const left = useStoredOpen("left", beside);
  const leftWidth = useStoredWidth("left");
  const right = useStoredOpen("right", beside);
  const rightWidth = useStoredWidth("right");
  const [picked, setPicked] = useState<PickedDetails | null>(null);
  const pick = useCallback((item: ItemSummary, tab: string | null) => setPicked({ item, tab }), []);
  const unpick = useCallback(() => setPicked(null), []);
  /** The left panel can’t hide an empty Details view, so an empty right panel counts as closed. */
  const switchSides = (rightIsEmpty: boolean) => {
    if (!beside) {
      // In narrow windows, setOpen leaves the saved wide layout untouched.
      const [leftOpens, rightOpens] = [startsOpen("left", true), startsOpen("right", true)];
      writeStored(OPEN_KEYS.left, rightOpens && !rightIsEmpty);
      writeStored(OPEN_KEYS.right, leftOpens);
    }
    left.setOpen(right.open && !rightIsEmpty);
    right.setOpen(left.open);
    leftWidth.setWidth(sidePanelWidth("left", rightWidth.width));
    rightWidth.setWidth(sidePanelWidth("right", leftWidth.width));
  };

  return {
    left: { ...left, ...leftWidth },
    right: { ...right, ...rightWidth },
    picked,
    pick,
    unpick,
    switchSides,
  };
}
