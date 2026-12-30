import { ChangeFavoriteBodySchema, type FavoritesAnswer } from "@nido/chats/contract";
import { ChatsRequestError, type Favorites } from "@nido/chats/server";
import type { FastifyInstance } from "fastify";
import { checked } from "./checked.js";

/** Log unexpected failures here because the API leaves the reason out of its response. */
async function logged(answer: Promise<FavoritesAnswer>): Promise<FavoritesAnswer> {
  try {
    return await answer;
  } catch (error) {
    if (!(error instanceof ChatsRequestError)) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error(`Unable to read or save favorites: ${reason}`);
    }
    throw error;
  }
}

export function registerFavoritesRoutes(app: FastifyInstance, favorites: Favorites): void {
  app.get("/v1/chats/favorites", async (): Promise<FavoritesAnswer> => logged(favorites.answer()));

  app.put("/v1/chats/favorites", async (request): Promise<FavoritesAnswer> =>
    logged(favorites.change(checked(ChangeFavoriteBodySchema, request.body))),
  );
}
