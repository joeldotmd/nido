import { describe, expect, it } from "vitest";
import {
  canReopen,
  isClosedList,
  MAX_CLOSED,
  nextReopen,
  rememberClosed,
  restoreTabs,
  takeClosedTab,
  type ClosedEntry,
} from "./closed-tabs";
import type { WorkspaceTab } from "./workspace-context";

const tab = (key: string, usedAt?: number): WorkspaceTab => {
  const base: WorkspaceTab = {
    id: `tab-${key}`,
    key,
    label: key,
    kind: "container",
    path: key,
    href: `/${key}`,
  };
  return usedAt === undefined ? base : { ...base, usedAt };
};
const keys = (tabs: WorkspaceTab[]) => tabs.map((open) => open.key);
/** A close of `places`, each tab's key and its place then, in row order. */
const entry = (
  places: [string, number, number?][],
  current: string | null = null,
  closedAt = 1,
): ClosedEntry => ({
  tabs: places.map(([key, place, usedAt]) => ({ ...tab(key, usedAt), place })),
  current,
  closedAt,
});
const isAnyTab = (value: unknown): value is WorkspaceTab =>
  typeof value === "object" && value !== null && "key" in value;

describe("rememberClosed", () => {
  it("keeps the newest closes first, and only the newest 20", () => {
    let closed: ClosedEntry[] = [];
    for (let at = 1; at <= MAX_CLOSED + 2; at++) {
      closed = rememberClosed(closed, entry([[`t${at}`, 0]], null, at));
    }
    expect(MAX_CLOSED).toBe(20);
    expect(closed).toHaveLength(20);
    expect(closed[0]?.closedAt).toBe(22);
    expect(closed.at(-1)?.closedAt).toBe(3);
  });
});

describe("isClosedList", () => {
  it("takes closes as they're saved, and nothing else", () => {
    expect(isClosedList([entry([["a", 0]], "a")], isAnyTab)).toBe(true);
    expect(isClosedList([], isAnyTab)).toBe(true);
    expect(isClosedList([{ ...entry([["a", 0]]), tabs: [] }], isAnyTab)).toBe(false);
    expect(isClosedList([{ ...entry([["a", 0]]), closedAt: "1" }], isAnyTab)).toBe(false);
    expect(isClosedList([entry([["a", -1]])], isAnyTab)).toBe(false);
    expect(isClosedList([{ tabs: [tab("a")], current: null, closedAt: 1 }], isAnyTab)).toBe(false);
    expect(isClosedList({}, isAnyTab)).toBe(false);
  });
});

describe("nextReopen", () => {
  it("takes the newest close, and skips closes whose tabs are all open again", () => {
    const closed = [entry([["b", 1]]), entry([["a", 0]]), entry([["c", 0]])];
    expect(nextReopen(closed, [tab("b")])).toEqual({
      entry: closed[1],
      rest: closed.slice(2),
    });
    expect(nextReopen(closed, [])).toEqual({ entry: closed[0], rest: closed.slice(1) });
  });

  it("finds nothing when every closed tab is open again", () => {
    const closed = [entry([["a", 0]])];
    expect(nextReopen(closed, [tab("a")])).toBeNull();
    expect(nextReopen([], [])).toBeNull();
    expect(canReopen(closed, [tab("a")])).toBe(false);
    expect(canReopen(closed, [tab("b")])).toBe(true);
    expect(canReopen([], [])).toBe(false);
  });
});

describe("takeClosedTab", () => {
  it("takes one tab out of its close by its own ID, and the rest of the close stays", () => {
    const closed = [
      entry([["a", 0]]),
      entry(
        [
          ["b", 1],
          ["c", 2],
        ],
        "c",
      ),
    ];
    const taken = takeClosedTab(closed, "tab-c");
    expect(taken?.tab).toEqual({ ...tab("c"), place: 2 });
    expect(taken?.rest).toEqual([entry([["a", 0]]), { ...entry([["b", 1]]), current: "c" }]);
  });

  it("forgets a close once its last tab is taken", () => {
    const closed = [entry([["a", 0]]), entry([["b", 1]])];
    expect(takeClosedTab(closed, "tab-a")?.rest).toEqual([entry([["b", 1]])]);
  });

  it("takes nothing when no close remembers the tab", () => {
    expect(takeClosedTab([entry([["a", 0]])], "tab-x")).toBeNull();
  });
});

describe("restoreTabs", () => {
  it("puts each tab back at its old place, counting the ones before it that come back", () => {
    const restored = restoreTabs(
      [tab("b"), tab("d")],
      entry([
        ["a", 0],
        ["c", 2],
        ["e", 4],
      ]),
      20,
      9,
    );
    expect(keys(restored.tabs)).toEqual(["a", "b", "c", "d", "e"]);
    expect(keys(restored.reopened)).toEqual(["a", "c", "e"]);
  });

  it("puts a tab whose place is past the row at the end", () => {
    expect(keys(restoreTabs([tab("a")], entry([["b", 5]]), 20, 9).tabs)).toEqual(["a", "b"]);
  });

  it("shows the tab that was current, used now, else the one used last", () => {
    const group = entry(
      [
        ["a", 0, 3],
        ["b", 1, 1],
        ["c", 2, 2],
      ],
      "b",
    );
    const restored = restoreTabs([], group, 20, 9);
    expect(restored.show).toEqual(expect.objectContaining({ key: "b", usedAt: 9 }));
    expect(restored.tabs.find((open) => open.key === "b")?.usedAt).toBe(9);
    expect(restored.tabs.find((open) => open.key === "a")?.usedAt).toBe(3);
    expect(restoreTabs([], { ...group, current: null }, 20, 9).show.key).toBe("a");
  });

  it("leaves the tabs already open again as they are", () => {
    const restored = restoreTabs(
      [tab("b", 5)],
      entry([
        ["a", 0],
        ["b", 1],
      ]),
      20,
      9,
    );
    expect(keys(restored.tabs)).toEqual(["a", "b"]);
    expect(keys(restored.reopened)).toEqual(["a"]);
    expect(restored.tabs[1]?.usedAt).toBe(5);
  });

  it("brings back only as many as there's room for, the ones used last first, and always one", () => {
    const group = entry([
      ["a", 0, 1],
      ["b", 1, 3],
      ["c", 2, 2],
    ]);
    expect(keys(restoreTabs([], group, 2, 9).reopened)).toEqual(["b", "c"]);
    expect(keys(restoreTabs([], group, 0, 9).reopened)).toEqual(["b"]);
  });
});
