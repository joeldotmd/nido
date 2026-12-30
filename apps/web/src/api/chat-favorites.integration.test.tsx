import type { ChangeFavoriteBody, RecentChoice } from "@nido/chats/contract";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { expect, it } from "vitest";
import { server } from "@/test/msw-server";
import { followFavorites, useFavorites } from "./chat-favorites";
import { createNidoQueryClient } from "./query-client";

const favorite = (model: string): RecentChoice => ({ agent: "fake", model, effort: null });

it("keeps quick changes in order and restores favorites after a refusal", async () => {
  let saved = [favorite("a")];
  let refuse = false;
  const gates: (() => void)[] = [];
  server.use(
    http.get("/v1/chats/favorites", () => HttpResponse.json({ favorites: saved })),
    http.put("/v1/chats/favorites", async ({ request }) => {
      const change = (await request.json()) as ChangeFavoriteBody;
      await new Promise<void>((resolve) => gates.push(resolve));
      if (refuse) {
        const error = { code: "favorites-full", message: "Favorites list is full." };
        return HttpResponse.json({ error }, { status: 409 });
      }
      const others = saved.filter(({ model }) => model !== change.choice.model);
      saved = change.saved ? [...others, change.choice] : others;
      return HttpResponse.json({ favorites: saved });
    }),
  );
  const client = createNidoQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(useFavorites, { wrapper });
  const models = () => result.current.favorites?.map(({ model }) => model);
  await waitFor(() => expect(models()).toEqual(["a"]));

  act(() => result.current.onFavorite(favorite("b"), true));
  act(() => result.current.onFavorite(favorite("a"), false));
  await waitFor(() => expect(models()).toEqual(["b"]));
  // The first save's event arrives before the removal finishes.
  act(() => followFavorites(client, { favorites: [favorite("a"), favorite("b")] }));
  expect(models()).toEqual(["b"]);
  await waitFor(() => expect(gates).toHaveLength(1));
  gates[0]?.();
  await waitFor(() => expect(gates).toHaveLength(2));
  expect(models()).toEqual(["b"]);
  gates[1]?.();
  await waitFor(() => expect(client.isMutating()).toBe(0));
  expect(models()).toEqual(["b"]);
  act(() => followFavorites(client, { favorites: [favorite("c")] }));
  await waitFor(() => expect(models()).toEqual(["c"]));

  // After a refusal, reload the server's list even if the last event showed a different one.
  refuse = true;
  act(() => result.current.onFavorite(favorite("d"), true));
  await waitFor(() => expect(models()).toEqual(["c", "d"]));
  await waitFor(() => expect(gates).toHaveLength(3));
  gates[2]?.();
  await waitFor(() => expect(models()).toEqual(["b"]));
});
