import { chatsStatePlaces } from "@nido/core";
import { z } from "zod";
import {
  ChatsLimits,
  RecentChoiceSchema,
  type ChangeFavoriteBody,
  type FavoritesAnswer,
  type RecentChoice,
} from "../../contract";
import { inOrder, readJsonFile, writeTextFile } from "../thread-state/files";
import { ChatsRequestError } from "../threads/request-error";

const fileVersion = 1;

const FavoritesFileSchema = z.strictObject({
  version: z.literal(fileVersion),
  favorites: z.array(RecentChoiceSchema).max(ChatsLimits.favorites),
});

type Follower = (answer: FavoritesAnswer) => void;

/** All windows in a Home share one list in the order favorites were added. */
export class Favorites {
  readonly #path: string;
  readonly #followers = new Set<Follower>();

  constructor(
    stateFolder: string,
    private readonly knownAgent: (agentId: string) => boolean,
  ) {
    this.#path = chatsStatePlaces(stateFolder).favorites;
  }

  answer(): Promise<FavoritesAnswer> {
    return inOrder(this.#path, async () => this.#answer(await this.#read()));
  }

  /** Read and write in one queue so concurrent changes from different windows survive. */
  change({ choice, saved }: ChangeFavoriteBody): Promise<FavoritesAnswer> {
    if (saved && !this.knownAgent(choice.agent)) {
      throw new ChatsRequestError("agent-not-found", "Agent not found.");
    }
    return inOrder(this.#path, async () => {
      const favorites = await this.#read();
      const isSaved = favorites.some((each) => Bun.deepEquals(each, choice));
      if (isSaved === saved) return this.#answer(favorites);
      if (saved && favorites.length >= ChatsLimits.favorites) {
        throw new ChatsRequestError(
          "favorites-full",
          `You can save up to ${ChatsLimits.favorites} favorites. Remove one first.`,
        );
      }
      const next = saved
        ? [...favorites, choice]
        : favorites.filter((each) => !Bun.deepEquals(each, choice));
      const file = { version: fileVersion, favorites: next };
      try {
        await writeTextFile(this.#path, `${JSON.stringify(file, null, 2)}\n`);
      } catch (error) {
        if (Reflect.get(Object(error), "code") !== "ENOSPC") throw error;
        throw new ChatsRequestError("disk-full", "The disk is full.");
      }
      const answer = this.#answer(next);
      for (const follower of this.#followers) follower(answer);
      return answer;
    });
  }

  follow(follower: Follower): () => void {
    this.#followers.add(follower);
    return () => this.#followers.delete(follower);
  }

  // Only a missing file means an empty list. Other errors must stop the next write.
  async #read(): Promise<RecentChoice[]> {
    return (await readJsonFile(this.#path, FavoritesFileSchema, fileVersion))?.favorites ?? [];
  }

  #answer(favorites: readonly RecentChoice[]): FavoritesAnswer {
    return { favorites: favorites.filter(({ agent }) => this.knownAgent(agent)) };
  }
}
