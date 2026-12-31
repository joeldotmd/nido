import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  markUsed,
  placeTab,
  showsTarget,
  tabAfterClose,
  tabBeside,
  tabsOverLimit,
  tabSwitchOrder,
  useWorkspaceTabs,
} from "./use-workspace-tabs";
import { FIXED_TAB_KEYS, tabPanel, type WorkspaceTab } from "./workspace-context";

afterEach(() => localStorage.clear());

const tab = (key: string, href = `/${key}`): WorkspaceTab => ({
  id: `tab-${key}`,
  key,
  label: key,
  kind: "container",
  path: key,
  href,
});
const keys = (tabs: WorkspaceTab[]) => tabs.map((open) => open.key);

describe("placeTab", () => {
  const open = [tab("a"), tab("b"), tab("c")];

  it("puts a page in the current tab's place", () => {
    expect(keys(placeTab(open, tab("x"), "b", false))).toEqual(["a", "x", "c"]);
  });

  it("puts it in a new tab right after the current one when asked", () => {
    expect(keys(placeTab(open, tab("x"), "b", true))).toEqual(["a", "b", "x", "c"]);
  });

  it("adds a tab at the end when there's no current tab", () => {
    expect(keys(placeTab(open, tab("x"), null, false))).toEqual(["a", "b", "c", "x"]);
    expect(keys(placeTab(open, tab("x"), "gone", false))).toEqual(["a", "b", "c", "x"]);
  });

  it("brings an item's own tab up to date instead of opening it twice", () => {
    // `useOpenInWorkspace` goes to that tab's own address, so its mode is kept.
    const moved = placeTab(open, tab("c", "/c?mode=source"), "a", true);
    expect(keys(moved)).toEqual(["a", "b", "c"]);
    expect(moved[2]?.href).toBe("/c?mode=source");
    expect(placeTab(open, tab("c"), "a", false)).toBe(open);
  });

  it("brings a Collection's tab up to date when its first view's layout changes", () => {
    const board = placeTab(open, { ...tab("c"), layout: "board" }, "a", false);
    expect(board[2]?.layout).toBe("board");
    expect(placeTab(board, { ...tab("c"), layout: "list" }, "a", false)[2]?.layout).toBe("list");
  });

  it("keeps when a tab was last used while bringing it up to date", () => {
    const used = markUsed(open, "c", 7);
    expect(placeTab(used, tab("c", "/c?mode=source"), "a", false)[2]?.usedAt).toBe(7);
  });

  it("keeps every tab, however many are open", () => {
    const many = Array.from({ length: 30 }, (_, index) => tab(String(index)));
    expect(placeTab(many, tab("x"), "29", true)).toHaveLength(31);
  });
});

describe("tabsOverLimit", () => {
  const used = (key: string, usedAt?: number): WorkspaceTab => ({ ...tab(key), usedAt });

  it("closes none with no limit", () => {
    const many = Array.from({ length: 30 }, (_, index) => tab(String(index)));
    expect(tabsOverLimit(many, 0, new Set())).toEqual([]);
  });

  it("closes the tabs used longest ago until the rest fit", () => {
    const open = [used("a", 3), used("b", 1), used("c", 4), used("d", 2)];
    expect(keys(tabsOverLimit(open, 2, new Set()))).toEqual(["b", "d"]);
    expect(tabsOverLimit(open, 4, new Set())).toEqual([]);
  });

  it("closes tabs saved without a time first, the leftmost of them first", () => {
    const open = [used("a", 1), used("b"), used("c"), used("d", 2)];
    expect(keys(tabsOverLimit(open, 3, new Set()))).toEqual(["b"]);
  });

  it("never closes a kept tab, even when fewer close then", () => {
    const open = [used("a", 1), used("b", 2), used("c", 3)];
    expect(keys(tabsOverLimit(open, 2, new Set(["a"])))).toEqual(["b"]);
    expect(tabsOverLimit(open, 1, new Set(["a", "b", "c"]))).toEqual([]);
  });
});

describe("tabAfterClose", () => {
  it("shows the tab used last, wherever it is in the row", () => {
    const rest = [markUsed([tab("a")], "a", 3)[0]!, tab("b"), markUsed([tab("c")], "c", 1)[0]!];
    expect(tabAfterClose(rest)?.key).toBe("a");
  });

  it("shows the last tab in the row when none has a time, as tabs saved before them", () => {
    expect(tabAfterClose([tab("a"), tab("b"), tab("c")])?.key).toBe("c");
    expect(tabAfterClose([])).toBeNull();
  });
});

describe("tabSwitchOrder", () => {
  const used = (key: string, usedAt?: number): WorkspaceTab => ({ ...tab(key), usedAt });
  const open = [used("a", 3), used("b"), used("c", 4), used("d"), used("e", 1)];

  it("goes from the tab shown to the tabs used before it, the one used last first", () => {
    expect(keys(tabSwitchOrder(open, "a", "most-recent"))).toEqual(["a", "c", "e", "d", "b"]);
  });

  it("puts tabs saved without a time last, the last in the row first", () => {
    expect(keys(tabSwitchOrder(open, "d", "most-recent"))).toEqual(["d", "c", "a", "e", "b"]);
  });

  it("starts from the tab used last when no tab is shown", () => {
    expect(keys(tabSwitchOrder(open, null, "most-recent"))).toEqual(["c", "a", "e", "d", "b"]);
  });

  it("keeps the tabs row's order in row order", () => {
    expect(tabSwitchOrder(open, "c", "row-order")).toBe(open);
  });
});

describe("tabBeside", () => {
  const open = [tab("a"), tab("b"), tab("c"), tab("d")];

  it("shows the tab to the right of the closed one, else the one to its left", () => {
    expect(tabBeside(open, "b", new Set(["b"]))?.key).toBe("c");
    expect(tabBeside(open, "d", new Set(["d"]))?.key).toBe("c");
  });

  it("skips the other tabs closing with it", () => {
    expect(tabBeside(open, "b", new Set(["b", "c"]))?.key).toBe("d");
    expect(tabBeside(open, "b", new Set(["b", "c", "d"]))?.key).toBe("a");
  });

  it("shows none when the tab isn't open or no tab stays", () => {
    expect(tabBeside(open, "gone", new Set(["gone"]))).toBeNull();
    expect(tabBeside([tab("a")], "a", new Set(["a"]))).toBeNull();
  });
});

describe("showsTarget", () => {
  it("matches by ID, or by path between tabs and targets without one", () => {
    expect(showsTarget({ key: "id-x", path: "notes.md" }, { id: "id-x" })).toBe(true);
    expect(showsTarget({ key: "draft.md", path: "draft.md" }, { path: "draft.md" })).toBe(true);
  });

  it("never takes another item at the same path for it", () => {
    const tab = { key: "id-x", path: "notes.md" };
    expect(showsTarget(tab, { id: "id-y", path: "notes.md" })).toBe(false);
    // A tab's path is only as fresh as its last showing: a new item there has no ID yet.
    expect(showsTarget(tab, { id: null, path: "notes.md" })).toBe(false);
  });
});

describe("fixed tabs", () => {
  /** The tab a page that isn't an item shows in, as its view asks for it. */
  const fixedTab = (key: string): WorkspaceTab => ({ ...tab(key), path: null, href: "/fixed" });

  it.each(Object.entries(FIXED_TAB_KEYS))(
    "keeps the %s tab apart from a top-level item of that name",
    (name, key) => {
      const item = { ...tab(name), href: "/item" };
      expect(showsTarget(fixedTab(key), { path: name })).toBe(false);
      expect(showsTarget(item, { id: key })).toBe(false);

      const hook = renderHook(() => useWorkspaceTabs("n"));
      act(() => hook.result.current.showTab(fixedTab(key)));
      act(() => hook.result.current.showActive(key));
      act(() => hook.result.current.beginOpen({ path: name }, true));
      act(() => hook.result.current.showTab(item));
      act(() => hook.result.current.showActive(name));
      expect(keys(hook.result.current.tabs)).toEqual([key, name]);
      expect(hook.result.current.tabAddress({ id: key })).toBe("/fixed");
      expect(hook.result.current.tabAddress({ path: name })).toBe("/item");
    },
  );

  it("loads tabs saved without a panel into the main panel, and keeps a saved panel", () => {
    sessionStorage.setItem(
      "nido.tabs.n",
      JSON.stringify([tab("a"), { ...tab("b"), panel: "right" }, { ...tab("c"), panel: "main" }]),
    );
    const hook = renderHook(() => useWorkspaceTabs("n"));
    expect(hook.result.current.tabs.map(tabPanel)).toEqual(["main", "right", "main"]);
  });

  it("keeps a Collection's layout across reloads, and doesn't load one it doesn't know", () => {
    const load = (layout: string) => {
      // The Nest's tabs are kept here too, for a window with none of its own.
      localStorage.clear();
      sessionStorage.setItem("nido.tabs.n", JSON.stringify([{ ...tab("a"), layout }]));
      const { result, unmount } = renderHook(() => useWorkspaceTabs("n"));
      const { tabs } = result.current;
      unmount();
      return tabs.map((open) => open.layout);
    };
    expect(load("board")).toEqual(["board"]);
    expect(load("shelf")).toEqual([]);
  });

  it("doesn't load saved tabs with a panel it doesn't know", () => {
    sessionStorage.setItem("nido.tabs.n", JSON.stringify([{ ...tab("a"), panel: "bottom" }]));
    const hook = renderHook(() => useWorkspaceTabs("n"));
    expect(hook.result.current.tabs).toEqual([]);
  });

  it("gives fixed tabs saved under their old keys the new ones, open and closed", () => {
    const old = (name: string) => ({ ...fixedTab(name), id: `old-${name}` });
    sessionStorage.setItem("nido.tabs.n", JSON.stringify([old("projects"), tab("projects")]));
    sessionStorage.setItem(
      "nido.closedTabs.n",
      JSON.stringify([
        {
          tabs: [{ ...old("trash"), place: 1 }],
          current: "trash",
          closedAt: 1,
        },
      ]),
    );
    const hook = renderHook(() => useWorkspaceTabs("n"));
    expect(keys(hook.result.current.tabs)).toEqual([FIXED_TAB_KEYS.projects, "projects"]);
    let reopened: ReturnType<typeof hook.result.current.reopenTabs> = null;
    act(() => {
      reopened = hook.result.current.reopenTabs();
    });
    expect(keys(reopened!.tabs)).toEqual([FIXED_TAB_KEYS.trash]);
    expect(reopened!.show.key).toBe(FIXED_TAB_KEYS.trash);
  });

  it("drops open and closed tabs for the old pages list but keeps the tab for an item named “pages”", () => {
    const pages = { ...fixedTab("pages"), key: "/pages" };
    sessionStorage.setItem("nido.tabs.n", JSON.stringify([pages, fixedTab("pages"), tab("pages")]));
    sessionStorage.setItem(
      "nido.closedTabs.n",
      JSON.stringify([{ tabs: [{ ...pages, place: 0 }], current: "/pages", closedAt: 1 }]),
    );
    const hook = renderHook(() => useWorkspaceTabs("n"));
    // An item at the path "pages" keeps its tab.
    expect(hook.result.current.tabs.map((open) => open.path)).toEqual([tab("pages").path]);
    expect(hook.result.current.canReopen).toBe(false);
  });
});

describe("useWorkspaceTabs", () => {
  /** The shell: shows a page, then marks the tab at its address current. */
  function setup() {
    const hook = renderHook(() => useWorkspaceTabs("n"));
    const show = (key: string) => {
      act(() => hook.result.current.showTab(tab(key)));
      act(() => hook.result.current.showActive(key));
    };
    return { hook, show };
  }

  it("puts an opened page in the current tab, or a new one after it", () => {
    const { hook, show } = setup();
    show("a");
    act(() => hook.result.current.beginOpen({ path: "b" }, true));
    show("b");
    act(() => hook.result.current.showActive("a"));
    act(() => hook.result.current.beginOpen({ path: "x" }, true));
    show("x");
    expect(keys(hook.result.current.tabs)).toEqual(["a", "x", "b"]);
    act(() => hook.result.current.beginOpen({ path: "y" }, false));
    show("y");
    expect(keys(hook.result.current.tabs)).toEqual(["a", "y", "b"]);
  });

  it("keeps the tab an open came from when its page never shows", () => {
    const { hook, show } = setup();
    show("a");
    act(() => hook.result.current.beginOpen({ path: "gone" }, true));
    // "gone" fails to load: its address, with no tab, shows an error.
    act(() => hook.result.current.showNoTab("/gone"));
    act(() => hook.result.current.beginOpen({ path: "b" }, false));
    show("b");
    expect(keys(hook.result.current.tabs)).toEqual(["a", "b"]);
  });

  it("takes the tab switched to after an open that failed", () => {
    const { hook, show } = setup();
    show("a");
    act(() => hook.result.current.beginOpen({ path: "c" }, true));
    show("c");
    act(() => hook.result.current.beginOpen({ path: "gone" }, true));
    act(() => hook.result.current.showNoTab("/gone"));
    act(() => hook.result.current.showActive("c"));
    act(() => hook.result.current.beginOpen({ path: "d" }, false));
    show("d");
    expect(keys(hook.result.current.tabs)).toEqual(["a", "d"]);
  });

  it("keeps the current tab when its own address fails to load, and after Try again", () => {
    const { hook, show } = setup();
    show("a");
    act(() => hook.result.current.showNoTab("/a"));
    act(() => hook.result.current.beginOpen({ path: "b" }, false));
    show("b");
    expect(keys(hook.result.current.tabs)).toEqual(["b"]);
  });

  it("puts a page whose first load failed where it was asked for, after Try again", () => {
    const { hook, show } = setup();
    show("a");
    act(() => hook.result.current.beginOpen({ path: "b" }, false));
    act(() => hook.result.current.showNoTab("/b"));
    show("b");
    expect(keys(hook.result.current.tabs)).toEqual(["b"]);
  });

  it("still uses the current tab after a double-click", () => {
    const { hook, show } = setup();
    show("a");
    act(() => hook.result.current.beginOpen({ path: "b" }, false));
    act(() => hook.result.current.beginOpen({ path: "b" }, false));
    show("b");
    expect(keys(hook.result.current.tabs)).toEqual(["b"]);
  });

  it("puts a page shown by Back in the tab being left", () => {
    const { hook, show } = setup();
    show("a");
    show("b");
    expect(keys(hook.result.current.tabs)).toEqual(["b"]);
  });
});

describe("closing a tab", () => {
  function setup() {
    const hook = renderHook(() => useWorkspaceTabs("n"));
    const show = (key: string) => {
      act(() => hook.result.current.beginOpen({ path: key }, true));
      act(() => hook.result.current.showTab(tab(key)));
      act(() => hook.result.current.showActive(key));
    };
    /** Closes a tab; `shown` says whether the address shown is that tab's. */
    const close = (key: string, shown: boolean) => {
      let closed: ReturnType<typeof hook.result.current.closeTabs> = null;
      act(() => {
        closed = hook.result.current.closeTabs([key], shown);
      });
      return closed;
    };
    return { hook, show, close };
  }

  it("shows the tab used last after closing the current one, which is current from then on", () => {
    const { hook, show, close } = setup();
    const now = vi.spyOn(Date, "now");
    for (const [time, key] of [
      [1, "a"],
      [2, "b"],
      [3, "c"],
      [4, "a"],
      [5, "c"],
    ] as const) {
      now.mockReturnValue(time);
      show(key);
    }
    now.mockRestore();
    expect(keys(hook.result.current.tabs)).toEqual(["a", "b", "c"]);
    expect(close("c", true)).toEqual({ next: expect.objectContaining({ key: "a" }) });
    expect(keys(hook.result.current.tabs)).toEqual(["a", "b"]);
    // The next open comes from the tab shown instead.
    act(() => hook.result.current.beginOpen({ path: "x" }, true));
    act(() => hook.result.current.showTab(tab("x")));
    expect(keys(hook.result.current.tabs)).toEqual(["a", "x", "b"]);
  });

  it("changes nothing else when the tab closed isn't current", () => {
    const { hook, show, close } = setup();
    show("a");
    show("b");
    expect(close("a", false)).toEqual({ next: null });
    expect(keys(hook.result.current.tabs)).toEqual(["b"]);
  });

  it("lets an open still loading go on when the tab it came from closes", () => {
    const { hook, show, close } = setup();
    show("a");
    show("b");
    act(() => hook.result.current.beginOpen({ path: "x" }, false));
    // The address is x's now, so b isn't shown, though the open came from it.
    expect(close("b", false)).toEqual({ next: null });
    act(() => hook.result.current.showTab(tab("x")));
    expect(keys(hook.result.current.tabs)).toEqual(["a", "x"]);
  });

  it("closes the last tab, and leaves no tab current", () => {
    const { hook, show, close } = setup();
    show("a");
    expect(close("gone", false)).toBeNull();
    expect(close("a", true)).toEqual({ next: null });
    expect(hook.result.current.tabs).toEqual([]);
    // The next page gets a tab of its own, used from when it shows.
    const now = vi.spyOn(Date, "now").mockReturnValue(7);
    show("a");
    now.mockRestore();
    expect(hook.result.current.tabs).toEqual([expect.objectContaining({ key: "a", usedAt: 7 })]);
  });

  it("closes two tabs in a row before the tabs show again", () => {
    const { hook, show } = setup();
    show("a");
    show("b");
    show("c");
    act(() => {
      expect(hook.result.current.closeTabs(["c"], true)?.next?.key).toBe("b");
      expect(hook.result.current.closeTabs(["b"], true)?.next?.key).toBe("a");
    });
    expect(keys(hook.result.current.tabs)).toEqual(["a"]);
  });

  it("closes several tabs at once, and shows the tab asked for when it stays open", () => {
    const { hook, show } = setup();
    show("a");
    show("b");
    show("c");
    show("d");
    let closed: ReturnType<typeof hook.result.current.closeTabs> = null;
    act(() => {
      closed = hook.result.current.closeTabs(["c", "d", "gone"], true, "a");
    });
    expect(closed).toEqual({ next: expect.objectContaining({ key: "a" }) });
    expect(keys(hook.result.current.tabs)).toEqual(["a", "b"]);
    // The next open comes from the tab shown instead.
    act(() => hook.result.current.beginOpen({ path: "x" }, true));
    act(() => hook.result.current.showTab(tab("x")));
    expect(keys(hook.result.current.tabs)).toEqual(["a", "x", "b"]);
  });

  it("shows the tab used last when the tab asked for closes too, and none after closing all", () => {
    const { hook, show } = setup();
    show("a");
    show("b");
    show("c");
    act(() => {
      expect(hook.result.current.closeTabs(["c", "a"], true, "c")?.next?.key).toBe("b");
      expect(hook.result.current.closeTabs(["a", "b"], true, "b")).toEqual({ next: null });
      expect(hook.result.current.closeTabs(["b"], true)).toBeNull();
    });
    expect(hook.result.current.tabs).toEqual([]);
  });

  it("shows the tab beside the current one in row order, whichever was used last", () => {
    const { hook, show } = setup();
    const now = vi.spyOn(Date, "now");
    for (const [time, key] of [
      [1, "a"],
      [2, "b"],
      [3, "c"],
      [4, "a"],
      [5, "b"],
    ] as const) {
      now.mockReturnValue(time);
      show(key);
    }
    now.mockRestore();
    expect(keys(hook.result.current.tabs)).toEqual(["a", "b", "c"]);
    act(() => {
      // Used last, a would show in most recent order.
      expect(hook.result.current.closeTabs(["b"], true, undefined, "row-order")?.next?.key).toBe(
        "c",
      );
      expect(hook.result.current.closeTabs(["c"], true, undefined, "row-order")?.next?.key).toBe(
        "a",
      );
    });
    expect(keys(hook.result.current.tabs)).toEqual(["a"]);
  });

  it("still shows the tab asked for in row order when it stays open", () => {
    const { hook, show } = setup();
    show("a");
    show("b");
    show("c");
    act(() => hook.result.current.showActive("a"));
    act(() => {
      expect(hook.result.current.closeTabs(["a", "b"], true, "c", "row-order")?.next?.key).toBe(
        "c",
      );
    });
  });

  it("remembers when each tab was used across reloads", () => {
    const { hook, show } = setup();
    show("a");
    show("b");
    hook.unmount();
    const reloaded = renderHook(() => useWorkspaceTabs("n"));
    const [a, b] = reloaded.result.current.tabs;
    expect(a?.usedAt).toBeLessThanOrEqual(b!.usedAt!);
    act(() => {
      reloaded.result.current.showActive("b");
      expect(reloaded.result.current.closeTabs(["b"], true)?.next?.key).toBe("a");
    });
  });
});

describe("Back and Forward", () => {
  function setup() {
    const hook = renderHook(() => useWorkspaceTabs("n"));
    const idOf = (key: string) => hook.result.current.tabs.find((open) => open.key === key)?.id;
    /** Opens `key` in a new tab, or the current one. */
    const open = (key: string, newTab = true) => {
      act(() => hook.result.current.beginOpen({ path: key }, newTab));
      act(() => void hook.result.current.showTab(tab(key)));
      act(() => hook.result.current.showActive(key));
    };
    /** Shows `key` from a step in history that notes the tab `stepTab`. */
    const step = (key: string, stepTab: string | null) => {
      let shown: ReturnType<typeof hook.result.current.showTab> | null = null;
      act(() => {
        shown = hook.result.current.showTab(tab(key), stepTab);
      });
      act(() => hook.result.current.showActive(key));
      return shown!;
    };
    return { hook, idOf, open, step };
  }

  it("gives each new tab its own ID, which it keeps whatever it shows", () => {
    const { hook, idOf, open } = setup();
    open("a");
    open("b");
    const first = idOf("a")!;
    expect(idOf("b")).not.toBe(first);
    open("x", false);
    expect(keys(hook.result.current.tabs)).toEqual(["a", "x"]);
    expect(idOf("x")).not.toBe(first);
    act(() => hook.result.current.showActive("a"));
    open("y", false);
    expect(idOf("y")).toBe(first);
  });

  it("shows a step's page in the tab it notes, not the current one", () => {
    const { hook, idOf, open, step } = setup();
    open("a");
    open("b");
    const first = idOf("a")!;
    expect(step("x", first)).toEqual({ id: first, reopened: null, closed: [] });
    expect(keys(hook.result.current.tabs)).toEqual(["x", "b"]);
    // The next page shown without a note goes on in that tab.
    step("y", null);
    expect(keys(hook.result.current.tabs)).toEqual(["y", "b"]);
  });

  it("shows an item that has a tab of its own in that tab, whatever the step notes", () => {
    const { hook, idOf, open, step } = setup();
    open("a");
    open("b");
    expect(step("b", idOf("a")!).id).toBe(idOf("b"));
    expect(keys(hook.result.current.tabs)).toEqual(["a", "b"]);
  });

  it("brings a closed tab back at its place for a step of it, with its ID", () => {
    const { hook, idOf, open, step } = setup();
    for (const key of ["a", "b", "c", "d"]) open(key);
    const second = idOf("b")!;
    act(() => void hook.result.current.closeTabs(["b", "c"], false));
    act(() => hook.result.current.showActive("a"));

    const shown = step("x", second);
    expect(shown).toEqual({
      id: second,
      reopened: expect.objectContaining({ key: "x", id: second }),
      closed: [],
    });
    expect(keys(hook.result.current.tabs)).toEqual(["a", "x", "d"]);
    // The rest of its close still reopens; the tab that came back doesn't come back twice.
    act(() => void hook.result.current.reopenTabs());
    expect(keys(hook.result.current.tabs)).toEqual(["a", "x", "c", "d"]);
    expect(hook.result.current.canReopen).toBe(false);
  });

  it("opens a closed tab no longer remembered after the current one, with the same ID", () => {
    const { hook, idOf, open, step } = setup();
    open("a");
    open("b");
    act(() => hook.result.current.showActive("a"));
    expect(step("x", "forgotten")).toEqual({ id: "forgotten", reopened: null, closed: [] });
    expect(keys(hook.result.current.tabs)).toEqual(["a", "x", "b"]);
    // Its other steps find it.
    step("y", "forgotten");
    expect(keys(hook.result.current.tabs)).toEqual(["a", "y", "b"]);
    expect(idOf("y")).toBe("forgotten");
  });

  it("puts an opened page where it was asked for, whatever the step notes", () => {
    const { hook, idOf, open } = setup();
    open("a");
    open("b");
    act(() => hook.result.current.beginOpen({ path: "x" }, false));
    act(() => void hook.result.current.showTab(tab("x"), idOf("a")!));
    expect(keys(hook.result.current.tabs)).toEqual(["a", "x"]);
  });

  it("keeps each tab's ID across reloads and reopens, and gives tabs saved without one an ID", () => {
    const { hook, idOf, open } = setup();
    open("a");
    open("b");
    const ids = [idOf("a"), idOf("b")];
    act(() => void hook.result.current.closeTabs(["b"], true));
    hook.unmount();
    const reloaded = renderHook(() => useWorkspaceTabs("n"));
    act(() => void reloaded.result.current.reopenTabs());
    expect(reloaded.result.current.tabs.map((open) => open.id)).toEqual(ids);

    reloaded.unmount();
    const { id: _a, ...oldA } = tab("a");
    const { id: _b, ...oldB } = tab("b");
    sessionStorage.setItem("nido.tabs.n", JSON.stringify([oldA, oldB]));
    const [first, second] = renderHook(() => useWorkspaceTabs("n")).result.current.tabs;
    expect(first?.id).toEqual(expect.any(String));
    expect(second?.id).toEqual(expect.any(String));
    expect(first?.id).not.toBe(second?.id);
  });

  it("keeps a tab's own icon across reloads, and loads tabs saved without one", () => {
    const trash: WorkspaceTab = {
      ...tab(FIXED_TAB_KEYS.trash),
      label: "Trash",
      path: null,
      icon: "ui.navigation.trash",
    };
    sessionStorage.setItem("nido.tabs.n", JSON.stringify([tab("a"), trash]));
    const [first, second] = renderHook(() => useWorkspaceTabs("n")).result.current.tabs;
    expect(first?.key).toBe("a");
    expect(first?.icon).toBeUndefined();
    expect(second?.icon).toBe("ui.navigation.trash");
  });

  it("drops saved tabs whose icon isn't an icon role", () => {
    sessionStorage.setItem(
      "nido.tabs.n",
      JSON.stringify([{ ...tab("trash"), icon: "no.such.role" }]),
    );
    expect(renderHook(() => useWorkspaceTabs("n")).result.current.tabs).toEqual([]);
  });
});

describe("switching tabs from the keyboard", () => {
  it("marks only the tab a switch stops on as used, once it ends", () => {
    const hook = renderHook(() => useWorkspaceTabs("n"));
    const now = vi.spyOn(Date, "now");
    const show = (key: string, time: number) => {
      now.mockReturnValue(time);
      act(() => hook.result.current.beginOpen({ path: key }, true));
      act(() => hook.result.current.showTab(tab(key)));
      act(() => hook.result.current.showActive(key));
    };
    show("a", 1);
    show("b", 2);
    show("c", 3);
    const usedAt = () => hook.result.current.tabs.map((open) => [open.key, open.usedAt]);
    expect(usedAt()).toEqual([
      ["a", 1],
      ["b", 2],
      ["c", 3],
    ]);

    now.mockReturnValue(4);
    act(() => hook.result.current.beginSwitch());
    act(() => hook.result.current.showActive("b"));
    expect(usedAt()).toEqual([
      ["a", 1],
      ["b", 2],
      ["c", 3],
    ]);
    // Keys let go quickly: the tab it stopped on is used before its page shows.
    act(() => hook.result.current.endSwitch("a"));
    expect(usedAt()).toEqual([
      ["a", 4],
      ["b", 2],
      ["c", 3],
    ]);
    now.mockReturnValue(5);
    act(() => hook.result.current.showActive("a"));
    expect(usedAt()).toEqual([
      ["a", 4],
      ["b", 2],
      ["c", 3],
    ]);
    // A second end, or one without a switch, marks nothing.
    act(() => hook.result.current.endSwitch("c"));
    expect(usedAt()).toEqual([
      ["a", 4],
      ["b", 2],
      ["c", 3],
    ]);
    // Once it's over, a tab shown is used again.
    act(() => hook.result.current.showActive("b"));
    now.mockRestore();
    expect(usedAt()).toEqual([
      ["a", 4],
      ["b", 5],
      ["c", 3],
    ]);
  });

  it("ends a switch at a close or a reopen, so the tab shown after it is used", () => {
    const hook = renderHook(() => useWorkspaceTabs("n"));
    const now = vi.spyOn(Date, "now");
    const show = (key: string, time: number) => {
      now.mockReturnValue(time);
      act(() => hook.result.current.beginOpen({ path: key }, true));
      act(() => hook.result.current.showTab(tab(key)));
      act(() => hook.result.current.showActive(key));
    };
    show("a", 1);
    show("b", 2);
    show("c", 3);
    const usedAt = () => hook.result.current.tabs.map((open) => [open.key, open.usedAt]);

    // Alt+. to b, then Alt+W with Alt still held: b closes, and the tab shown instead is used.
    now.mockReturnValue(4);
    act(() => hook.result.current.beginSwitch());
    act(() => hook.result.current.showActive("b"));
    let next: string | undefined;
    act(() => {
      next = hook.result.current.closeTabs(["b"], true)?.next?.key;
    });
    expect(next).toBe("c");
    now.mockReturnValue(5);
    act(() => hook.result.current.showActive("c"));
    // Letting go of Alt then changes nothing more.
    act(() => hook.result.current.endSwitch("b"));
    expect(usedAt()).toEqual([
      ["a", 1],
      ["c", 5],
    ]);

    // Alt+. to a, then Alt+Shift+T: b comes back, and a stays where the switch stopped.
    now.mockReturnValue(6);
    act(() => hook.result.current.beginSwitch());
    act(() => hook.result.current.showActive("a"));
    let reopened: string | undefined;
    act(() => {
      reopened = hook.result.current.reopenTabs()?.show.key;
    });
    expect(reopened).toBe("b");
    act(() => hook.result.current.showTab(tab("b")));
    act(() => hook.result.current.showActive("b"));
    act(() => hook.result.current.endSwitch("a"));
    now.mockRestore();
    expect(usedAt()).toEqual([
      ["a", 6],
      ["b", 6],
      ["c", 5],
    ]);
  });
});

describe("remembering tabs per window", () => {
  const show = (
    hook: { result: { current: ReturnType<typeof useWorkspaceTabs> } },
    key: string,
  ) => {
    act(() => hook.result.current.beginOpen({ path: key }, true));
    act(() => hook.result.current.showTab(tab(key)));
    act(() => hook.result.current.showActive(key));
  };
  /** Leaves the window shown so far, and returns its own storage to come back to it later. */
  const leaveWindow = () => {
    const own = Object.keys(sessionStorage).map((key) => [key, sessionStorage.getItem(key)!]);
    sessionStorage.clear();
    return () => {
      sessionStorage.clear();
      for (const [key, value] of own) sessionStorage.setItem(key!, value!);
    };
  };

  it("keeps each window's tabs its own across reloads", () => {
    const first = renderHook(() => useWorkspaceTabs("n"));
    show(first, "a");
    show(first, "b");
    first.unmount();
    const backToFirst = leaveWindow();

    // A new window starts from the window used last, then changes on its own.
    const second = renderHook(() => useWorkspaceTabs("n"));
    expect(keys(second.result.current.tabs)).toEqual(["a", "b"]);
    show(second, "c");
    act(() => second.result.current.closeTabs(["a"], false));
    second.unmount();
    const backToSecond = leaveWindow();

    backToFirst();
    expect(keys(renderHook(() => useWorkspaceTabs("n")).result.current.tabs)).toEqual(["a", "b"]);
    backToSecond();
    expect(keys(renderHook(() => useWorkspaceTabs("n")).result.current.tabs)).toEqual(["b", "c"]);
  });

  it("starts a new window from the window used last", () => {
    const first = renderHook(() => useWorkspaceTabs("n"));
    show(first, "a");
    const backToFirst = leaveWindow();
    const second = renderHook(() => useWorkspaceTabs("n"));
    show(second, "b");
    leaveWindow();
    backToFirst();
    show(first, "c");
    first.unmount();
    leaveWindow();

    expect(keys(renderHook(() => useWorkspaceTabs("n")).result.current.tabs)).toEqual(["a", "c"]);
  });

  it("keeps a window with no tabs empty, while another window has tabs", () => {
    const first = renderHook(() => useWorkspaceTabs("n"));
    show(first, "a");
    act(() => first.result.current.closeTabs(["a"], true));
    first.unmount();
    const backToFirst = leaveWindow();
    const second = renderHook(() => useWorkspaceTabs("n"));
    show(second, "b");
    second.unmount();
    leaveWindow();

    backToFirst();
    expect(renderHook(() => useWorkspaceTabs("n")).result.current.tabs).toEqual([]);
  });
});

describe("reopening closed tabs", () => {
  function setup() {
    const hook = renderHook(() => useWorkspaceTabs("n"));
    const show = (key: string) => {
      act(() => hook.result.current.beginOpen({ path: key }, true));
      act(() => hook.result.current.showTab(tab(key)));
      act(() => hook.result.current.showActive(key));
    };
    const reopen = () => {
      const reopened: ReturnType<typeof hook.result.current.reopenTabs>[] = [];
      act(() => {
        reopened.push(hook.result.current.reopenTabs());
      });
      return reopened[0] ?? null;
    };
    return { hook, show, reopen };
  }

  it("brings back a group closed together at once, with the tab that was current shown", () => {
    const { hook, show, reopen } = setup();
    for (const key of ["a", "b", "c", "d"]) show(key);
    show("b");
    expect(hook.result.current.canReopen).toBe(false);
    act(() => hook.result.current.closeTabs(["d"], false));
    act(() => hook.result.current.closeTabs(["a", "b"], true, "c"));
    expect(keys(hook.result.current.tabs)).toEqual(["c"]);
    expect(hook.result.current.canReopen).toBe(true);

    expect(reopen()).toEqual({
      tabs: [expect.objectContaining({ key: "a" }), expect.objectContaining({ key: "b" })],
      show: expect.objectContaining({ key: "b" }),
      closed: [],
    });
    expect(keys(hook.result.current.tabs)).toEqual(["a", "b", "c"]);
    // The tab shown is current: the next open comes from it.
    act(() => hook.result.current.beginOpen({ path: "x" }, true));
    act(() => hook.result.current.showTab(tab("x")));
    expect(keys(hook.result.current.tabs)).toEqual(["a", "b", "x", "c"]);

    expect(reopen()?.show.key).toBe("d");
    expect(keys(hook.result.current.tabs)).toEqual(["a", "b", "x", "d", "c"]);
    expect(hook.result.current.canReopen).toBe(false);
    expect(reopen()).toBeNull();
  });

  it("skips a close whose tab is open again", () => {
    const { hook, show, reopen } = setup();
    show("a");
    show("b");
    act(() => hook.result.current.closeTabs(["a"], false));
    act(() => hook.result.current.closeTabs(["b"], true));
    show("b");
    expect(reopen()?.show.key).toBe("a");
    expect(keys(hook.result.current.tabs)).toEqual(["a", "b"]);
    expect(reopen()).toBeNull();
  });

  it("remembers the newest 20 closes across reloads", () => {
    const { hook, show } = setup();
    for (let at = 0; at < 22; at++) {
      show(`t${at}`);
      act(() => hook.result.current.closeTabs([`t${at}`], true));
    }
    hook.unmount();
    const reloaded = renderHook(() => useWorkspaceTabs("n"));
    const reopened: string[] = [];
    act(() => {
      for (let result = reloaded.result.current.reopenTabs(); result;) {
        reopened.push(result.show.key);
        result = reloaded.result.current.reopenTabs();
      }
    });
    expect(reopened).toEqual(Array.from({ length: 20 }, (_, at) => `t${21 - at}`));
  });

  it("closes a reopened tab again when its page fails to load, and leaves no tab current", () => {
    const { hook, show, reopen } = setup();
    show("a");
    show("b");
    act(() => hook.result.current.closeTabs(["b"], true));
    reopen();
    act(() => hook.result.current.showActive("b"));
    act(() => hook.result.current.showNoTab("/b"));
    expect(keys(hook.result.current.tabs)).toEqual(["a"]);
    // The next page gets a tab of its own.
    act(() => hook.result.current.showTab(tab("x")));
    expect(keys(hook.result.current.tabs)).toEqual(["a", "x"]);
  });

  it("keeps a reopened tab once its page has shown", () => {
    const { hook, show, reopen } = setup();
    show("a");
    act(() => hook.result.current.closeTabs(["a"], true));
    reopen();
    show("a");
    act(() => hook.result.current.showNoTab("/a"));
    expect(keys(hook.result.current.tabs)).toEqual(["a"]);
  });

  it("keeps each window's closed tabs with its own tabs", () => {
    const { hook, show } = setup();
    show("a");
    show("b");
    act(() => hook.result.current.closeTabs(["a"], false));
    hook.unmount();
    const own = Object.entries(sessionStorage);
    sessionStorage.clear();

    // A new window starts from the window used last, closed tabs included.
    const second = renderHook(() => useWorkspaceTabs("n"));
    expect(second.result.current.canReopen).toBe(true);
    act(() => second.result.current.reopenTabs());
    second.unmount();

    sessionStorage.clear();
    for (const [key, value] of own) sessionStorage.setItem(key, value);
    const first = renderHook(() => useWorkspaceTabs("n"));
    expect(keys(first.result.current.tabs)).toEqual(["b"]);
    expect(first.result.current.canReopen).toBe(true);
  });
});

describe("the open tab limit", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Each open, switch and reopen happens a moment after the one before. */
  function setup(limit: number) {
    let time = 0;
    vi.spyOn(Date, "now").mockImplementation(() => ++time);
    const hook = renderHook((props: { limit: number }) => useWorkspaceTabs("n", props.limit), {
      initialProps: { limit },
    });
    /** Opens `key` in a new tab, or switches to its tab; returns the tabs the limit closed. */
    const show = (key: string) => {
      let closed: WorkspaceTab[] = [];
      act(() => hook.result.current.beginOpen({ path: key }, true));
      act(() => {
        closed = hook.result.current.showTab(tab(key)).closed;
      });
      act(() => hook.result.current.showActive(key));
      return keys(closed);
    };
    const reopen = () => {
      const reopened: ReturnType<typeof hook.result.current.reopenTabs>[] = [];
      act(() => {
        reopened.push(hook.result.current.reopenTabs());
      });
      const result = reopened[0] ?? null;
      if (result) act(() => hook.result.current.showActive(result.show.key));
      return result && { tabs: keys(result.tabs), closed: keys(result.closed) };
    };
    return { hook, show, reopen };
  }

  it("keeps every tab open with no limit", () => {
    const { hook, show } = setup(0);
    for (let at = 0; at < 25; at++) expect(show(`t${at}`)).toEqual([]);
    expect(hook.result.current.tabs).toHaveLength(25);
    expect(hook.result.current.canReopen).toBe(false);
  });

  it("closes the tab used longest ago when a new tab goes past the limit, and remembers it", () => {
    const { hook, show, reopen } = setup(3);
    for (const key of ["a", "b", "c", "a"]) show(key);
    expect(show("d")).toEqual(["b"]);
    expect(keys(hook.result.current.tabs)).toEqual(["a", "d", "c"]);
    expect(hook.result.current.canReopen).toBe(true);
    // At the limit, the reopen closes the tab used longest ago in turn.
    expect(reopen()).toEqual({ tabs: ["b"], closed: ["c"] });
    expect(keys(hook.result.current.tabs)).toEqual(["a", "d", "b"]);
  });

  it("keeps one tab at a limit of 1, closing the tab an open came from", () => {
    const { hook, show, reopen } = setup(1);
    show("a");
    expect(show("b")).toEqual(["a"]);
    expect(keys(hook.result.current.tabs)).toEqual(["b"]);
    expect(reopen()).toEqual({ tabs: ["a"], closed: ["b"] });
    expect(keys(hook.result.current.tabs)).toEqual(["a"]);
  });

  it("never closes the new tab, which has no time yet", () => {
    const { hook, show } = setup(2);
    for (const key of ["a", "b"]) show(key);
    act(() => hook.result.current.beginOpen({ path: "x" }, true));
    let closed: WorkspaceTab[] = [];
    act(() => {
      closed = hook.result.current.showTab(tab("x")).closed;
    });
    expect(keys(closed)).toEqual(["a"]);
    expect(keys(hook.result.current.tabs)).toEqual(["b", "x"]);
  });

  it("closes none when a page takes the current tab's place", () => {
    const { hook, show } = setup(0);
    for (const key of ["a", "b", "c"]) show(key);
    hook.rerender({ limit: 2 });
    act(() => hook.result.current.beginOpen({ path: "x" }, false));
    act(() => hook.result.current.showTab(tab("x")));
    expect(keys(hook.result.current.tabs)).toEqual(["a", "b", "x"]);
  });

  it("closes nothing when the limit drops, then closes the extra tabs as one close at the next new tab", () => {
    const { hook, show, reopen } = setup(0);
    for (const key of ["a", "b", "c", "d", "e"]) show(key);
    hook.rerender({ limit: 2 });
    expect(hook.result.current.tabs).toHaveLength(5);

    expect(show("x")).toEqual(["a", "b", "c", "d"]);
    expect(keys(hook.result.current.tabs)).toEqual(["e", "x"]);
    // One reopen brings the group back, as many as fit and at least one, the one used last first.
    expect(reopen()).toEqual({ tabs: ["d"], closed: ["e"] });
    expect(keys(hook.result.current.tabs)).toEqual(["x", "d"]);
  });

  it("brings back as many of a group as fit, the ones used last first", () => {
    const { hook, show, reopen } = setup(0);
    for (const key of ["a", "b", "c", "d"]) show(key);
    act(() => hook.result.current.closeTabs(["a", "b", "c", "d"], true));
    hook.rerender({ limit: 2 });
    expect(reopen()).toEqual({ tabs: ["c", "d"], closed: [] });
    expect(keys(hook.result.current.tabs)).toEqual(["c", "d"]);
    expect(hook.result.current.canReopen).toBe(false);
  });

  it("remembers a tab a reopen closes behind the closes still waiting", () => {
    const { hook, show, reopen } = setup(0);
    for (const key of ["a", "b", "c", "d"]) show(key);
    act(() => hook.result.current.closeTabs(["d"], true));
    act(() => hook.result.current.closeTabs(["c"], true));
    hook.rerender({ limit: 2 });
    expect(keys(hook.result.current.tabs)).toEqual(["a", "b"]);

    // Each reopen goes back through the older closes, then to the tabs the limit closed.
    expect(reopen()).toEqual({ tabs: ["c"], closed: ["a"] });
    expect(reopen()).toEqual({ tabs: ["d"], closed: ["b"] });
    expect(reopen()).toEqual({ tabs: ["a"], closed: ["c"] });
    expect(reopen()).toEqual({ tabs: ["b"], closed: ["d"] });
    expect(keys(hook.result.current.tabs)).toEqual(["b", "a"]);
  });

  it("holds a new tab in the right panel at the end of the row, closing past the limit", () => {
    const { hook, show } = setup(3);
    for (const key of ["a", "b", "c"]) show(key);
    const held: { id: string; closed: WorkspaceTab[] }[] = [];
    act(() => {
      held.push(
        hook.result.current.holdTab(
          { key: "d", label: "d", kind: "container", path: "d", href: "/d" },
          "right",
        ),
      );
    });
    expect(keys(held[0]?.closed ?? [])).toEqual(["a"]);
    expect(keys(hook.result.current.tabs)).toEqual(["b", "c", "d"]);
    expect(hook.result.current.tabs.map(tabPanel)).toEqual(["main", "main", "right"]);
    expect(hook.result.current.tabs.at(-1)?.id).toBe(held[0]?.id);
    expect(hook.result.current.canReopen).toBe(true);
  });
});

describe("tabs in the right panel", () => {
  function setup() {
    const hook = renderHook(() => useWorkspaceTabs("n"));
    const show = (key: string) => {
      act(() => hook.result.current.beginOpen({ path: key }, true));
      act(() => hook.result.current.showTab(tab(key)));
      act(() => hook.result.current.showActive(key));
    };
    const panels = () => hook.result.current.tabs.map((open) => `${open.key}:${tabPanel(open)}`);
    return { hook, show, panels };
  }

  it("moves a tab to the right panel and back, keeping its place and ID, across reloads", () => {
    const { hook, show, panels } = setup();
    for (const key of ["a", "b", "c"]) show(key);
    const id = hook.result.current.tabs[1]!.id;
    act(() => hook.result.current.moveTab("b", "right"));
    expect(panels()).toEqual(["a:main", "b:right", "c:main"]);
    expect(hook.result.current.tabs[1]!.id).toBe(id);
    expect(renderHook(() => useWorkspaceTabs("n")).result.current.tabs.map(tabPanel)).toEqual([
      "main",
      "right",
      "main",
    ]);
    act(() => hook.result.current.moveTab("b", "main"));
    expect(panels()).toEqual(["a:main", "b:main", "c:main"]);
    expect(hook.result.current.tabs[1]?.panel).toBeUndefined();
  });

  it("shows only a main panel tab after closing the current one", () => {
    const { hook, show } = setup();
    for (const key of ["a", "b", "c"]) show(key);
    act(() => hook.result.current.moveTab("b", "right"));
    let closed: ReturnType<typeof hook.result.current.closeTabs> = null;
    act(() => {
      closed = hook.result.current.closeTabs(["c"], true);
    });
    expect(closed).toEqual({ next: expect.objectContaining({ key: "a" }) });
    act(() => {
      closed = hook.result.current.closeTabs(["a"], true, "b", "row-order");
    });
    // The right panel's tab stays there, and the main panel has none left.
    expect(closed).toEqual({ next: null });
    expect(keys(hook.result.current.tabs)).toEqual(["b"]);
  });

  it("reopens a right panel tab there, leaving the main panel's current tab as it is", () => {
    const { hook, show, panels } = setup();
    for (const key of ["a", "b"]) show(key);
    act(() => hook.result.current.moveTab("b", "right"));
    // The main panel shows the tab used before it.
    act(() => hook.result.current.showActive("a"));
    act(() => void hook.result.current.closeTabs(["b"], false));
    let reopened: ReturnType<typeof hook.result.current.reopenTabs> = null;
    act(() => {
      reopened = hook.result.current.reopenTabs();
    });
    expect(reopened).toMatchObject({ show: { key: "b", panel: "right" } });
    expect(panels()).toEqual(["a:main", "b:right"]);
    // The next open still comes from the main panel's current tab.
    act(() => hook.result.current.beginOpen({ path: "x" }, false));
    act(() => hook.result.current.showTab(tab("x")));
    expect(panels()).toEqual(["x:main", "b:right"]);
  });

  it("brings a right panel tab up to date as its page follows a link, keeping its ID and panel", () => {
    const { hook, show, panels } = setup();
    for (const key of ["a", "b"]) show(key);
    act(() => hook.result.current.moveTab("b", "right"));
    const id = hook.result.current.tabs[1]!.id;
    act(() => hook.result.current.updateTab("b", { ...tab("y", "/y?mode=source"), id: "other" }));
    expect(panels()).toEqual(["a:main", "y:right"]);
    expect(hook.result.current.tabs[1]).toMatchObject({ id, href: "/y?mode=source" });
    expect(hook.result.current.tabFor("y")?.id).toBe(id);
  });

  it("keeps a moved tab when the main panel's next open comes after its last tab moved", () => {
    const { hook, show, panels } = setup();
    show("a");
    act(() => hook.result.current.moveTab("a", "right"));
    act(() => hook.result.current.beginOpen({ path: "x" }, false));
    act(() => hook.result.current.showTab(tab("x")));
    expect(panels()).toEqual(["a:right", "x:main"]);
  });
});
