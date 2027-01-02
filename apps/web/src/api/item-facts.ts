import { MAX_PATHS_PER_LOOKUP } from "@nido/core/addresses";
import type { ItemFacts } from "@nido/core/content-contract";
import { queryOptions } from "@tanstack/react-query";
import { apiSend } from "./api-client";
import { isItemFactsByPath } from "./api-guards";
import { contentKeys, nestPath } from "./content-queries";

type Waiting = {
  path: string;
  resolve: (facts: ItemFacts | null) => void;
  reject: (error: unknown) => void;
};

/** Paths asked for since the last request, by Nest. */
const waiting = new Map<string, Waiting[]>();

/** Reads the facts of the item at `path`, in one request with the others asked for at that time. */
function readFacts(nestId: string, path: string): Promise<ItemFacts | null> {
  return new Promise((resolve, reject) => {
    const asked = { path, resolve, reject };
    const others = waiting.get(nestId);
    if (others) {
      others.push(asked);
      return;
    }
    waiting.set(nestId, [asked]);
    setTimeout(() => {
      const all = waiting.get(nestId) ?? [];
      waiting.delete(nestId);
      for (let start = 0; start < all.length; start += MAX_PATHS_PER_LOOKUP) {
        void send(nestId, all.slice(start, start + MAX_PATHS_PER_LOOKUP));
      }
    });
  });
}

async function send(nestId: string, asked: readonly Waiting[]) {
  try {
    const paths = [...new Set(asked.map(({ path }) => path))];
    const route = nestPath(nestId, "/items/facts");
    const { items } = await apiSend("POST", route, { paths }, isItemFactsByPath);
    for (const { path, resolve } of asked) resolve(items[path] ?? null);
  } catch (error) {
    for (const { reject } of asked) reject(error);
  }
}

/** What cards and tooltips show for the item at `path`, as it is now. */
export function itemFactsQuery(nestId: string, path: string) {
  return queryOptions({
    queryKey: contentKeys.itemFacts(nestId, path),
    queryFn: () => readFacts(nestId, path),
  });
}

/** Whether facts read for `path` say that nothing is there, so any change could alter them. */
export const areElsewhere = (facts: unknown, path: unknown) => {
  const known = facts as ItemFacts | null | undefined;
  return known != null && ("missing" in known || known.summary.path !== path);
};
