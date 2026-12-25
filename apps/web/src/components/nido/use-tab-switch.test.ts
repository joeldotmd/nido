import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { NidoSettings } from "@nido/core/settings-contract";
import { useTabSwitch, type SwitchHeld } from "./use-tab-switch";
import type { WorkspaceTab } from "./workspace-context";

const tab = (key: string, usedAt?: number): WorkspaceTab => ({
  id: `tab-${key}`,
  key,
  label: key,
  kind: "container",
  path: key,
  href: `/${key}`,
  usedAt,
});

// Used last in the order c, a, d, b.
const open = [tab("a", 3), tab("b", 1), tab("c", 4), tab("d", 2)];

function setup(
  order: NidoSettings["editor.tabSwitchOrder"],
  tabs = open,
  activeKey: string | null = "c",
) {
  const beginSwitch = vi.fn();
  const endSwitch = vi.fn();
  const shown: [string, boolean][] = [];
  const show = vi.fn((shownTab: WorkspaceTab, replace: boolean) => {
    shown.push([shownTab.key, replace]);
  });
  const hook = renderHook(
    (props: { tabs: WorkspaceTab[]; activeKey: string | null }) =>
      useTabSwitch({ ...props, order, beginSwitch, endSwitch, show }),
    { initialProps: { tabs, activeKey } },
  );
  const step = (by: 1 | -1, held: SwitchHeld = "altKey") => {
    const shownNow: { tab: WorkspaceTab | null } = { tab: null };
    act(() => {
      shownNow.tab = hook.result.current(by, held);
    });
    return shownNow.tab?.key ?? null;
  };
  const letGoOfAlt = () =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt", code: "AltLeft" }));
    });
  return { hook, step, letGoOfAlt, shown, beginSwitch, endSwitch };
}

describe("useTabSwitch", () => {
  it("goes further back through the tabs used last while Alt stays held", () => {
    const { step, shown, beginSwitch } = setup("most-recent");
    expect(step(1)).toBe("a");
    expect(step(1)).toBe("d");
    expect(step(1)).toBe("b");
    // Past the end, it starts again from the tab shown first.
    expect(step(1)).toBe("c");
    expect(step(-1)).toBe("b");
    // One step in history for the whole switch.
    expect(shown).toEqual([
      ["a", false],
      ["d", true],
      ["b", true],
      ["c", true],
      ["b", true],
    ]);
    expect(beginSwitch).toHaveBeenCalled();
  });

  it("ends the switch once Alt is let go, and starts the next from the tab shown then", () => {
    const { hook, step, letGoOfAlt, shown, endSwitch } = setup("most-recent");
    expect(step(1)).toBe("a");
    expect(step(1)).toBe("d");
    letGoOfAlt();
    expect(endSwitch).toHaveBeenCalledExactlyOnceWith("d");
    // d is now the tab used last, and shown.
    hook.rerender({
      tabs: open.map((open) => (open.key === "d" ? { ...open, usedAt: 5 } : open)),
      activeKey: "d",
    });
    expect(step(1)).toBe("c");
    expect(shown.at(-1)).toEqual(["c", false]);
    letGoOfAlt();
    expect(endSwitch).toHaveBeenCalledTimes(2);
  });

  it("goes back to the tab used before with one press each time", () => {
    const { hook, step, letGoOfAlt } = setup("most-recent");
    expect(step(1)).toBe("a");
    letGoOfAlt();
    hook.rerender({
      tabs: open.map((open) => (open.key === "a" ? { ...open, usedAt: 5 } : open)),
      activeKey: "a",
    });
    expect(step(1)).toBe("c");
  });

  it("goes along the tabs row in row order, around its ends", () => {
    const { step, letGoOfAlt } = setup("row-order");
    expect(step(1)).toBe("d");
    expect(step(1)).toBe("a");
    letGoOfAlt();
    const back = setup("row-order", open, "a");
    expect(back.step(-1)).toBe("d");
    expect(back.step(-1)).toBe("c");
  });

  it("starts at either end when no tab is shown", () => {
    expect(setup("row-order", open, null).step(1)).toBe("a");
    expect(setup("row-order", open, null).step(-1)).toBe("d");
    expect(setup("most-recent", open, null).step(1)).toBe("c");
  });

  it("does nothing with one tab or none", () => {
    const one = setup("most-recent", [tab("a", 1)], "a");
    expect(one.step(1)).toBeNull();
    expect(one.shown).toEqual([]);
    expect(one.beginSwitch).not.toHaveBeenCalled();
    expect(setup("most-recent", [], null).step(-1)).toBeNull();
  });

  it("starts its order again from the tab shown when a tab closes during a switch", () => {
    const { hook, step } = setup("most-recent");
    expect(step(1)).toBe("a");
    hook.rerender({ tabs: open.filter((open) => open.key !== "d"), activeKey: "a" });
    // From a, the tab now shown: c is used last, then b.
    expect(step(1)).toBe("c");
    expect(step(1)).toBe("b");
  });

  it("ends the switch on another key, a click, or when the window loses focus", () => {
    for (const end of [
      () => new KeyboardEvent("keydown", { key: "x", code: "KeyX" }),
      // Alt+W with Alt still held.
      () => new KeyboardEvent("keydown", { key: "∑", code: "KeyW", altKey: true }),
      () => new PointerEvent("pointerdown", { altKey: true }),
      () => new FocusEvent("blur"),
    ]) {
      const { step, endSwitch } = setup("most-recent");
      step(1);
      // Alt repeating, Shift, and the switch keys themselves go on with it.
      act(() => {
        for (const [key, code] of [
          ["Alt", "AltLeft"],
          ["Shift", "ShiftLeft"],
          ["≥", "Period"],
        ]) {
          window.dispatchEvent(new KeyboardEvent("keydown", { key, code, altKey: true }));
        }
      });
      expect(endSwitch).not.toHaveBeenCalled();
      act(() => {
        window.dispatchEvent(end());
      });
      expect(endSwitch).toHaveBeenCalledTimes(1);
    }
  });

  it("is held by Ctrl when Ctrl+Tab started it, in an app window", () => {
    const { step, letGoOfAlt, endSwitch } = setup("most-recent");
    expect(step(1, "ctrlKey")).toBe("a");
    // Ctrl+Tab and Ctrl+Shift+Tab go on with it; Alt's release, without Ctrl, ends it.
    act(() => {
      for (const [key, code, shiftKey] of [
        ["Tab", "Tab", false],
        ["Shift", "ShiftLeft", true],
        ["Tab", "Tab", true],
      ] as const) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key, code, ctrlKey: true, shiftKey }));
      }
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Tab", code: "Tab", ctrlKey: true }));
    });
    expect(step(1, "ctrlKey")).toBe("d");
    expect(endSwitch).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Control", code: "ControlLeft" }));
    });
    expect(endSwitch).toHaveBeenCalledExactlyOnceWith("d");
    letGoOfAlt();
    expect(endSwitch).toHaveBeenCalledTimes(1);
  });
});
