import type { ItemSummary } from "@nido/core/content-contract";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createNidoQueryClient } from "@/api/query-client";
import { demoAnswers } from "@/demo/demo-answers";
import { pageSummary } from "@/test/page-summary";
import { WorkspaceContext } from "../workspace-context";
import { usePageSearch } from "./use-page-search";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const health = pageSummary("areas/health.md");
const quokka = pageSummary("trips/Quokka packing list.md");

/**
 * The API: the Pages list at once; each name search only once `answer()` is called, so a test
 * can hold a search back.
 */
function api() {
  const held: Array<() => void> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input), "http://nido.test");
    const body = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
    if (url.pathname.endsWith("/pages")) {
      return body({ groups: [{ groupPath: "areas", groupName: "areas", pages: [health] }] });
    }
    const name = url.searchParams.get("name") ?? "";
    const items: ItemSummary[] = quokka.name.toLowerCase().includes(name) ? [quokka] : [];
    return new Promise((resolve) => held.push(() => resolve(body({ items, truncated: false }))));
  });
  const answer = () => {
    for (const release of held.splice(0)) release();
  };
  return { answer };
}

function searching() {
  const queryClient = createNidoQueryClient();
  const workspace = {
    nest: demoAnswers.nest,
    nestParam: "Personal-1",
    showTab: () => undefined,
    showNoTab: () => undefined,
    beginOpen: () => undefined,
    tabAddress: () => null,
    tabFor: () => null,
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
    <QueryClientProvider client={queryClient}>
      <WorkspaceContext value={workspace}>{children}</WorkspaceContext>
    </QueryClientProvider>
  );
  const initialProps: { query: string | null } = { query: "" };
  return renderHook(({ query }) => usePageSearch(query, "notes.md"), { wrapper, initialProps });
}

describe("usePageSearch", () => {
  it("says which letters the Pages shown answer, so an older list isn't taken for the new one", async () => {
    const { answer } = api();
    const { result, rerender } = searching();
    await waitFor(() => expect(result.current).toEqual({ query: "", pages: [health] }));

    // The letters' search is still to answer: the list before a letter stays, marked as such.
    rerender({ query: " quokka " });
    expect(result.current).toEqual({ query: "", pages: [health] });

    await waitFor(() => expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledTimes(2));
    act(answer);
    await waitFor(() => expect(result.current).toEqual({ query: "quokka", pages: [quokka] }));

    // A letter more: the last answer stays, still for "quokka", until "quokkas" answers.
    rerender({ query: "quokkas" });
    expect(result.current).toEqual({ query: "quokka", pages: [quokka] });
    await waitFor(() => expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledTimes(3));
    act(answer);
    await waitFor(() => expect(result.current).toEqual({ query: "quokkas", pages: [] }));
  });

  it("finds nothing while the search is closed", () => {
    api();
    const { result, rerender } = searching();
    rerender({ query: null });
    expect(result.current).toBeNull();
  });
});
