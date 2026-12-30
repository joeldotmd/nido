import type { ChangeFavoriteBody, FavoritesAnswer, RecentChoice } from "@nido/chats/contract";
import { isFavoritesAnswer } from "@nido/chats/contract/guards";
import { sameChoice } from "@nido/chats/client";
import { toast } from "@nido/ui";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { ApiError, apiGet, apiSend } from "./api-client";

const path = "/v1/chats/favorites";

export const favoritesKey = ["chats", "favorites"] as const;

/** An older list could briefly undo a change while this window saves it. */
export function followFavorites(client: QueryClient, answer: unknown): void {
  if (!isFavoritesAnswer(answer) || client.isMutating({ mutationKey: favoritesKey }) > 0) return;
  client.setQueryData(favoritesKey, answer);
}

/** A single toast covers several refusals when one click removes multiple matches. */
function showRefusal(error: unknown, { saved }: ChangeFavoriteBody): void {
  const change = saved ? "saved" : "removed";
  const unsure = error instanceof ApiError && error.kind === "unreachable";
  toast.add({
    id: "favorite-refused",
    type: "error",
    title: unsure ? `The favorite may not have been ${change}.` : `The favorite wasn’t ${change}.`,
    // Unexpected server errors give no reason to show.
    description: error instanceof ApiError && error.kind !== "server" ? error.message : undefined,
  });
}

/** Show changes immediately if the list has loaded. Reload it after the last request settles. */
export function useFavorites() {
  const client = useQueryClient();
  const { data, isError, errorUpdateCount } = useQuery({
    queryKey: favoritesKey,
    queryFn: ({ signal }) => apiGet(path, isFavoritesAnswer, { signal }),
    retry: false,
    staleTime: 0,
  });
  const { mutate } = useMutation({
    mutationKey: favoritesKey,
    mutationFn: (change: ChangeFavoriteBody) => apiSend("PUT", path, change, isFavoritesAnswer),
    // Send changes in order so a quick second click wins.
    scope: { id: "chat-favorites" },
    onError: showRefusal,
    onSettled: () => {
      if (client.isMutating({ mutationKey: favoritesKey }) > 1) return;
      return client.invalidateQueries({ queryKey: favoritesKey });
    },
  });
  return {
    // A retry clears isError. Keep both stars visible after a failed first read.
    favorites:
      isError || (!data && errorUpdateCount > 0) ? ("failed" as const) : (data?.favorites ?? null),
    onFavorite: (choice: RecentChoice, saved: boolean) => {
      // Cancel any read that could replace the updated list.
      void client.cancelQueries({ queryKey: favoritesKey });
      client.setQueryData<FavoritesAnswer>(favoritesKey, (shown) => {
        // Starting from an empty list would hide any favorites already saved.
        if (!shown) return undefined;
        const others = shown.favorites.filter((each) => !sameChoice(each, choice));
        return { favorites: saved ? [...others, choice] : others };
      });
      mutate({ choice, saved });
    },
  };
}
