import type { ChangeFavoriteBody, FavoritesAnswer, RecentChoice } from "@nido/chats/contract";
import { isFavoritesAnswer } from "@nido/chats/contract/guards";
import { sameChoice } from "@nido/chats/client";
import { toast } from "@nido/ui";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { apiGet, apiSend } from "./api-client";
import { refusalText } from "./install-store";

const path = "/v1/chats/favorites";

export const favoritesKey = ["chats", "favorites"] as const;

/** An older list could briefly undo a change while this window saves it. */
export function followFavorites(client: QueryClient, answer: unknown): void {
  if (!isFavoritesAnswer(answer) || client.isMutating({ mutationKey: favoritesKey }) > 0) return;
  client.setQueryData(favoritesKey, answer);
}

/** Show changes immediately and fetch the saved list after the last request settles. */
export function useFavorites() {
  const client = useQueryClient();
  const { data } = useQuery({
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
    onError: (error) => toast.add({ type: "error", title: refusalText(error) }),
    onSettled: () => {
      if (client.isMutating({ mutationKey: favoritesKey }) > 1) return;
      return client.invalidateQueries({ queryKey: favoritesKey });
    },
  });
  return {
    favorites: data?.favorites ?? null,
    onFavorite: (choice: RecentChoice, saved: boolean) => {
      // Cancel any read that could replace the updated list.
      void client.cancelQueries({ queryKey: favoritesKey });
      client.setQueryData<FavoritesAnswer>(favoritesKey, (shown) => {
        const others = (shown?.favorites ?? []).filter((each) => !sameChoice(each, choice));
        return { favorites: saved ? [...others, choice] : others };
      });
      mutate({ choice, saved });
    },
  };
}
