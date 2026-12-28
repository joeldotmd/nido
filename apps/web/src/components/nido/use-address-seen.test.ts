import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { createElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { markRead } from "@/api/readings";
import { server } from "@/test/msw-server";
import { useAddressSeen } from "./use-address-seen";
import { WorkspaceContext, type WorkspaceContextValue } from "./workspace-context";

const file = (seen: string, modifiedAt = "2026-12-01T10:00:00Z", size = 100) =>
  markRead({ path: "docs/doc.pdf", modifiedAt, size }, seen);

const refusal = (code: string) =>
  HttpResponse.json({ error: { code, message: code } }, { status: 409 });

/**
 * Record each lookup’s reading before calling `answer` so tests can check the requests even while a
 * response is pending.
 */
function answerLookups(answer: (seen: string | null) => Response | Promise<Response>) {
  const asked: (string | null)[] = [];
  server.use(
    http.get("/v1/nests/:nestId/items/by-path", ({ request }) => {
      const seen = new URL(request.url).searchParams.get("seen");
      asked.push(seen);
      return answer(seen);
    }),
  );
  return asked;
}

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient();
  const workspace = { nest: { id: "nest-1" } } as unknown as WorkspaceContextValue;
  return createElement(
    QueryClientProvider,
    { client: queryClient },
    createElement(WorkspaceContext.Provider, { value: workspace }, children),
  );
}

const render = (first: ReturnType<typeof file>) =>
  renderHook(({ item }) => useAddressSeen(item), { initialProps: { item: first }, wrapper });

/** Give queued lookups time to run before checking that nothing changed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("useAddressSeen", () => {
  it("keeps the first reading when only the move count changes", async () => {
    const asked = answerLookups(() => HttpResponse.json({}));
    const { result, rerender } = render(file("run.3"));
    rerender({ item: file("run.4") });
    await waitFor(() => expect(asked).toEqual(["run.3"]));
    await settle();
    expect(result.current).toBe("run.3");
  });

  it.each([
    ["modified", file("run.4", "2026-12-02T10:00:00Z")],
    ["resized", file("run.4", undefined, 200)],
  ])("uses the new reading when the file is %s", (_change, replaced) => {
    const asked = answerLookups(() => HttpResponse.json({}));
    const { result, rerender } = render(file("run.3"));
    rerender({ item: replaced });
    expect(result.current).toBe("run.4");
    expect(asked).toEqual([]);
  });

  it("uses the replacement’s reading after a refusal and keeps it after an unrelated title edit", async () => {
    // The tab sees the new size with the old reading because the API hasn’t recorded the
    // replacement yet.
    const asked = answerLookups((seen) =>
      seen === "run.3" ? refusal("item-gone") : HttpResponse.json({}),
    );
    const { result, rerender } = render(file("run.3"));
    rerender({ item: file("run.3", undefined, 200) });
    expect(result.current).toBe("run.3");
    rerender({ item: file("run.4", undefined, 200) });
    await waitFor(() => expect(result.current).toBe("run.4"));

    // Editing another page’s title advances the count, but `run.4` still works for this file.
    rerender({ item: file("run.5", undefined, 200) });
    await waitFor(() => expect(asked).toEqual(["run.3", "run.4"]));
    await settle();
    expect(result.current).toBe("run.4");
  });

  it("keeps the address after a server error and checks again when the reading changes", async () => {
    let offline = true;
    const asked = answerLookups(() =>
      offline
        ? HttpResponse.json({ error: { code: "internal" } }, { status: 500 })
        : refusal("reading-stale"),
    );
    const { result, rerender } = render(file("run.3"));
    rerender({ item: file("run.4") });
    await waitFor(() => expect(asked).toEqual(["run.3"]));
    await settle();
    expect(result.current).toBe("run.3");

    offline = false;
    rerender({ item: file("run.5") });
    await waitFor(() => expect(result.current).toBe("run.5"));
    expect(asked).toEqual(["run.3", "run.3"]);
  });

  it("ignores a late refusal from an earlier lookup", async () => {
    let release: () => void = () => undefined;
    const late = new Promise<void>((resolve) => (release = resolve));
    let lookups = 0;
    answerLookups(async () => {
      lookups += 1;
      if (lookups === 1) {
        await late;
        return refusal("item-gone");
      }
      return HttpResponse.json({});
    });
    const { result, rerender } = render(file("run.3"));
    rerender({ item: file("run.4") });
    await waitFor(() => expect(lookups).toBe(1));
    rerender({ item: file("run.5") });
    await waitFor(() => expect(lookups).toBe(2));
    release();
    await settle();
    expect(result.current).toBe("run.3");
  });

  it("shares one path lookup across viewers of the same item", async () => {
    const asked = answerLookups(() => refusal("item-gone"));
    const { result, rerender } = renderHook(
      ({ item }) => [useAddressSeen(item), useAddressSeen(item)],
      { initialProps: { item: file("run.3") }, wrapper },
    );
    rerender({ item: file("run.4") });
    await waitFor(() => expect(result.current).toEqual(["run.4", "run.4"]));
    expect(asked).toEqual(["run.3"]);
  });
});
