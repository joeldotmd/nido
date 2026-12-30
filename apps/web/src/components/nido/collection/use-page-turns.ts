import { useCallback } from "react";
import { readAgain } from "@/api/read-again";
import { queueTitleSave, seenPath, titleKey, withFreshPaths, type SeenPath } from "@/api/readings";
import { pageSaveQueues } from "../page/use-page-saving";
import { useWorkspace } from "../workspace-context";

/** The path, ID, and reading from when the page was shown. */
export type PagePlace = SeenPath & { id: string | null };

/** Return the page's location and reading from the response that supplied this item. */
export const placeOf = (item: { id: string | null; path: string }): PagePlace => ({
  ...seenPath(item),
  id: item.id,
});

/**
 * Queue title, property, and text edits to the same file. Pass the latest path and reading to each
 * write because a title change can move the page.
 */
export function usePageTurns({ id, path, seen }: PagePlace) {
  const { nest } = useWorkspace();
  const key = titleKey(nest.id, id, path);
  return useCallback(
    <Answer>(write: (at: SeenPath) => Promise<Answer>) => {
      const shown = { path, seen, id };
      return queueTitleSave(key, () =>
        withFreshPaths(nest.id, [shown], readAgain, ([at = shown]) => {
          const texts =
            id === null ? null : pageSaveQueues.get({ nestId: nest.id, id, path: at.path });
          return texts ? texts.between(() => write(at)) : write(at);
        }),
      );
    },
    [key, id, path, seen, nest.id],
  );
}
