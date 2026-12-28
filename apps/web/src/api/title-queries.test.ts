import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { contentKeys } from "./content-queries";
import { refreshAfterMove } from "./title-queries";

describe("refreshAfterMove", () => {
  it("cancels a list request for a closed view and ignores its late response", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const queryKey = [...contentKeys.nest("nest-1"), "folder", "in"];
    let answer: (value: string) => void = () => {};
    let aborted = false;
    // Prefetch without an observer to simulate a view that closed while the request was running.
    void queryClient.prefetchQuery({
      queryKey,
      queryFn: ({ signal }) =>
        new Promise<string>((done) => {
          answer = done;
          signal.addEventListener("abort", () => (aborted = true));
        }),
    });
    expect(queryClient.isFetching({ queryKey })).toBe(1);

    refreshAfterMove(queryClient, "nest-1");
    await new Promise((done) => setTimeout(done, 0));

    expect(aborted).toBe(true);
    expect(queryClient.isFetching({ queryKey })).toBe(0);
    // Return the old list after cancellation and check that the cache stays empty.
    answer("listed before the move");
    await new Promise((done) => setTimeout(done, 0));
    expect(queryClient.getQueryData(queryKey)).toBeUndefined();
  });
});
