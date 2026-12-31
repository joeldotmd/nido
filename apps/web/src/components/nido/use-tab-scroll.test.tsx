import type { NestSummary } from "@nido/core/content-contract";
import { cleanup, renderHook } from "@testing-library/react";
import { useLayoutEffect, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scrollPlaces, useTabScroll } from "./use-tab-scroll";
import { forgetTabPlaces } from "./tab-places";
import { WorkspaceContext, type WorkspaceTab } from "./workspace-context";

const NEST = "nest-1";
const openTabs = new Set(["tab-1"]);

const workspace = {
  nest: { id: NEST } as NestSummary,
  nestParam: "Personal-1",
  showTab: () => undefined,
  showNoTab: () => undefined,
  beginOpen: () => undefined,
  tabAddress: () => null,
  tabFor: (key: string) => (openTabs.has(key) ? ({ key } as WorkspaceTab) : null),
  revealFolders: () => undefined,
  revealInExplorer: () => undefined,
  closeTabsWhere: () => undefined,
  explorerFolder: () => null,
  openTabs: () => [],
  showDetails: () => undefined,
  canReopenTabs: false,
  reopenTabs: () => undefined,
};

const wrapper = ({ children }: { children: ReactNode }) => (
  <WorkspaceContext value={workspace}>{children}</WorkspaceContext>
);

/** Start the page busy to test where it scrolls once its content arrives. */
function showPage(tabKey: string | null, busy: boolean, startAtEnd = false) {
  const element = document.createElement("div");
  document.body.append(element);
  const scrollRef = { current: element };
  const hook = renderHook(
    ({ busy: pageBusy }: { busy: boolean }) =>
      useTabScroll(scrollRef, tabKey, pageBusy, startAtEnd),
    { wrapper, initialProps: { busy } },
  );
  return { element, ...hook };
}

function scrollTo(element: HTMLElement, top: number) {
  element.scrollTop = top;
  element.dispatchEvent(new Event("scroll"));
}

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  forgetTabPlaces();
  vi.restoreAllMocks();
});

describe("useTabScroll", () => {
  it("keeps how far its tab's page is scrolled", () => {
    const { element } = showPage("tab-1", false);
    scrollTo(element, 120);
    expect(scrollPlaces.kept(NEST, "tab-1")).toEqual({ top: 120, anchor: null });
  });

  it("scrolls the tab's page back once it's loaded", () => {
    scrollPlaces.keep(NEST, "tab-1", { top: 300, anchor: null });
    const { element, rerender } = showPage("tab-1", true);
    expect(element.scrollTop).toBe(0);
    rerender({ busy: false });
    expect(element.scrollTop).toBe(300);
  });

  it("opens at the end when asked, and at the tab's place once it has one", () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    const opened = showPage("tab-1", true, true);
    expect(opened.element.scrollTop).toBe(0);
    opened.rerender({ busy: false });
    expect(opened.element.scrollTop).toBe(900);
    opened.unmount();
    scrollPlaces.keep(NEST, "tab-1", { top: 300, anchor: null });
    expect(showPage("tab-1", false, true).element.scrollTop).toBe(300);
  });

  it("keeps nothing for an item without an open tab", () => {
    const { element } = showPage("tab-2", false);
    scrollTo(element, 120);
    expect(scrollPlaces.kept(NEST, "tab-2")).toBeNull();
  });

  it("stops scrolling back once the reader scrolls", () => {
    scrollPlaces.keep(NEST, "tab-1", { top: 300, anchor: null });
    const { element } = showPage("tab-1", false);
    element.dispatchEvent(new Event("wheel"));
    scrollTo(element, 40);
    expect(scrollPlaces.kept(NEST, "tab-1")).toEqual({ top: 40, anchor: null });
  });

  it("scrolls to the bottom before each paint as more rows load", () => {
    const element = document.createElement("div");
    Object.defineProperty(element, "clientHeight", { value: 600 });
    let height = 700;
    Object.defineProperty(element, "scrollHeight", { get: () => height });
    const scrollRef = { current: element };
    // Simulate rows arriving after the last animation callback before paint.
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
    const painted: number[] = [];
    const { rerender } = renderHook(
      ({ busy }) => {
        useTabScroll(scrollRef, "tab-1", busy, true);
        useLayoutEffect(() => void painted.push(element.scrollTop));
      },
      { wrapper, initialProps: { busy: true } },
    );
    rerender({ busy: false });
    height = 2000;
    rerender({ busy: false });
    expect(painted).toEqual([0, 100, 1400]);
  });
});
