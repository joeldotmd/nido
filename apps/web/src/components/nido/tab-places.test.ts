import { describe, expect, it } from "vitest";
import { forgetClosedTabs, tabPart } from "./tab-places";

const scroll = tabPart<number>();
const zoom = tabPart<{ scale: number }>();

describe("tab places", () => {
  it("keeps each part of each tab apart, by Nest", () => {
    scroll.keep("nest-a", "tab-1", 120);
    scroll.keep("nest-b", "tab-1", 40);
    zoom.keep("nest-a", "tab-1", { scale: 2 });
    expect(scroll.kept("nest-a", "tab-1")).toBe(120);
    expect(scroll.kept("nest-b", "tab-1")).toBe(40);
    expect(zoom.kept("nest-a", "tab-1")).toEqual({ scale: 2 });
    expect(scroll.kept("nest-a", "tab-2")).toBeNull();
  });

  it("keeps only the latest place", () => {
    scroll.keep("nest-a", "tab-1", 120);
    scroll.keep("nest-a", "tab-1", 0);
    expect(scroll.kept("nest-a", "tab-1")).toBe(0);
  });

  it("forgets every part of a Nest's closed tabs, and nothing else", () => {
    scroll.keep("nest-a", "open", 1);
    scroll.keep("nest-a", "closed", 2);
    zoom.keep("nest-a", "closed", { scale: 3 });
    scroll.keep("nest-b", "closed", 4);
    forgetClosedTabs("nest-a", (tabKey) => tabKey === "open");
    expect(scroll.kept("nest-a", "open")).toBe(1);
    expect(scroll.kept("nest-a", "closed")).toBeNull();
    expect(zoom.kept("nest-a", "closed")).toBeNull();
    expect(scroll.kept("nest-b", "closed")).toBe(4);
  });
});
