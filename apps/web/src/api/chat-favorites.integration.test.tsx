import type { ChangeFavoriteBody, RecentChoice } from "@nido/chats/contract";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { toast } from "@nido/ui";
import { server } from "@/test/msw-server";
import { followFavorites, useFavorites } from "./chat-favorites";
import { createNidoQueryClient } from "./query-client";

const wrapperFor = (client: ReturnType<typeof createNidoQueryClient>) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };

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
        const error = {
          code: "favorites-full",
          message: "Limit of 100 favorites reached.",
        };
        return HttpResponse.json({ error }, { status: 409 });
      }
      const others = saved.filter(({ model }) => model !== change.choice.model);
      saved = change.saved ? [...others, change.choice] : others;
      return HttpResponse.json({ favorites: saved });
    }),
  );
  const client = createNidoQueryClient();
  const { result } = renderHook(useFavorites, { wrapper: wrapperFor(client) });
  const models = () => {
    const { favorites } = result.current;
    return Array.isArray(favorites) ? favorites.map(({ model }) => model) : favorites;
  };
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

it("explains failed changes while the favorites list is unreadable", async () => {
  const add = vi.spyOn(toast, "add");
  const failed = () => HttpResponse.json({ error: { code: "internal-error" } }, { status: 500 });
  let puts: () => Response = failed;
  let readable = false;
  server.use(
    http.get("/v1/chats/favorites", () =>
      readable ? HttpResponse.json({ favorites: [favorite("a")] }) : failed(),
    ),
    http.put("/v1/chats/favorites", () => puts()),
  );
  const client = createNidoQueryClient();
  const { result } = renderHook(useFavorites, { wrapper: wrapperFor(client) });
  await waitFor(() => expect(result.current.favorites).toBe("failed"));

  const refused = async (saved: boolean) => {
    add.mockClear();
    act(() => result.current.onFavorite(favorite("a"), saved));
    expect(result.current.favorites).toBe("failed");
    await waitFor(() => expect(client.isMutating() + client.isFetching()).toBe(0));
    expect(result.current.favorites).toBe("failed");
    const { title, description } = add.mock.calls[0]![0];
    return [title, description];
  };
  expect(await refused(true)).toEqual(["Favorite not saved.", undefined]);
  puts = () =>
    HttpResponse.json({ error: { code: "disk-full", message: "Disk full." } }, { status: 409 });
  expect(await refused(false)).toEqual(["Favorite not removed.", "Disk full."]);
  puts = () =>
    HttpResponse.json(
      { error: { code: "chats-not-running", message: "Chats isn't running." } },
      { status: 503 },
    );
  expect(await refused(true)).toEqual(["Favorite not saved.", "Chats isn't running."]);
  puts = () => HttpResponse.error();
  expect(await refused(true)).toEqual(["Favorite not saved.", "Unable to connect to the server."]);

  readable = true;
  await act(() => client.invalidateQueries());
  await waitFor(() => expect(result.current.favorites).toEqual([favorite("a")]));
});
