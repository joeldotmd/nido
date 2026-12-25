import type { NidoSettings } from "@nido/core/settings-contract";
import { useCallback, useEffect, useRef } from "react";
import { COMMAND_SHORTCUTS } from "./keyboard-shortcuts";
import { tabSwitchOrder } from "./use-workspace-tabs";
import type { WorkspaceTab } from "./workspace-context";

// The keys a switch goes on with while its modifier is held: its own, and the modifiers.
const SWITCH_CODES = new Set<string>(
  [...COMMAND_SHORTCUTS["tabs.next"], ...COMMAND_SHORTCUTS["tabs.previous"]].map(
    (shortcut) => shortcut.code,
  ),
);
const MODIFIER_KEYS = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"]);

type TabSwitchOptions = {
  tabs: WorkspaceTab[];
  /** The shown tab's key; null when the page shown has no tab. */
  activeKey: string | null;
  order: NidoSettings["editor.tabSwitchOrder"];
  /** `useWorkspaceTabs()`'s: the tabs a switch passes aren't used, only the one it stops on. */
  beginSwitch(): void;
  endSwitch(key: string): void;
  /** Shows `tab`, in place of the step in history when `replace`. */
  show(tab: WorkspaceTab, replace: boolean): void;
};

/**
 * The modifier that holds a switch: Alt (Option on a Mac), or Ctrl for Ctrl+Tab in an app window.
 */
export type SwitchHeld = "altKey" | "ctrlKey";

/**
 * `step` is 1 for the next tab in `order` and -1 for the previous, wrapping at the ends. Returns
 * the tab shown, or null with one tab or none. Presses while `held` stays down are one switch
 * through the order its first press saw, so in most recent order each press goes one tab further
 * back. Only the tab it stops on is used, and one switch adds one step to history.
 */
export function useTabSwitch({
  tabs,
  activeKey,
  order,
  beginSwitch,
  endSwitch,
  show,
}: TabSwitchOptions): (step: 1 | -1, held: SwitchHeld) => WorkspaceTab | null {
  // The switch going on: the tabs' keys in its order, where it is in them, and what holds it.
  const current = useRef<{ keys: string[]; at: number; held: SwitchHeld } | null>(null);

  const end = useCallback(() => {
    const going = current.current;
    if (!going) return;
    current.current = null;
    endSwitch(going.keys[going.at]!);
  }, [endSwitch]);

  useEffect(() => {
    // A key without the modifier ends the switch, and so does leaving the window, since the release
    // never arrives when the modifier is let go elsewhere, such as in an HTML file's frame. A click
    // or another key, such as Alt+W, ends it even with the modifier held.
    const onKey = (event: KeyboardEvent) => {
      const going = current.current;
      if (!going) return;
      const other =
        event.type === "keydown" && !SWITCH_CODES.has(event.code) && !MODIFIER_KEYS.has(event.key);
      if (!event[going.held] || other) end();
    };
    window.addEventListener("keyup", onKey);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", end);
    window.addEventListener("blur", end);
    return () => {
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", end);
      window.removeEventListener("blur", end);
    };
  }, [end]);

  return useCallback(
    (step: 1 | -1, held: SwitchHeld) => {
      if (tabs.length < 2) return null;
      const going = current.current;
      // A tab opened or closed during a switch starts its order again from the tab shown.
      const sameTabs =
        going !== null &&
        going.keys.length === tabs.length &&
        tabs.every((tab) => going.keys.includes(tab.key));
      const keys = sameTabs
        ? going.keys
        : tabSwitchOrder(tabs, activeKey, order).map((tab) => tab.key);
      const at = sameTabs ? going.at : activeKey === null ? -1 : keys.indexOf(activeKey);
      const next =
        at === -1 ? (step === 1 ? 0 : keys.length - 1) : (at + step + keys.length) % keys.length;
      const tab = tabs.find((open) => open.key === keys[next]);
      if (!tab) return null;
      current.current = { keys, at: next, held };
      beginSwitch();
      show(tab, going !== null);
      return tab;
    },
    [activeKey, beginSwitch, order, show, tabs],
  );
}
