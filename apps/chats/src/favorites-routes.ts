import { ChangeFavoriteBodySchema, type FavoritesAnswer } from "@nido/chats/contract";
import type { Favorites } from "@nido/chats/server";
import type { FastifyInstance } from "fastify";
import { checked } from "./checked.js";

export function registerFavoritesRoutes(app: FastifyInstance, favorites: Favorites): void {
  app.get("/v1/chats/favorites", async (): Promise<FavoritesAnswer> => favorites.answer());

  app.put("/v1/chats/favorites", async (request): Promise<FavoritesAnswer> =>
    favorites.change(checked(ChangeFavoriteBodySchema, request.body)),
  );
}
