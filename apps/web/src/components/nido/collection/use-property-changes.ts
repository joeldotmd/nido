import type {
  CollectionChange,
  CollectionChangeOutcome,
  PageFieldChange,
  PageFieldChangeOutcome,
  PageFieldsAt,
} from "@nido/core/fields-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useChangeCollection } from "@/api/collection-queries";
import {
  MOST_REQUESTS,
  pageFieldsQuery,
  useChangePageField,
  type PageStart,
} from "@/api/page-field-queries";
import { fetchNow, whereNow } from "@/api/read-again";
import type { SeenPath } from "@/api/readings";
import { useWorkspace } from "../workspace-context";
import type { Place } from "./field-sentences";
import { usePageTurns, type PagePlace } from "./use-page-turns";

/** Where a property is defined: its Collection's page, or the page itself. */
type OwnerPlace = { kind: "collection" | "page" } & PagePlace;

/** The page whose file defines a property. A null title means the current page. */
export type PropertyOwner = PagePlace & Place;

/** Core's answer to a property's change; null when `make` found nothing to change. */
export type PropertyChangeAnswer = CollectionChangeOutcome | PageFieldChangeOutcome | null;

/**
 * Read the current file before calling `make`. Send the resulting change unless `make` returns null.
 */
function useFileChanges<Change, Answer extends { status: string }>(
  owner: OwnerPlace,
  send: (start: PageStart, change: Change) => Promise<Answer>,
) {
  const { nest } = useWorkspace();
  const client = useQueryClient();
  const inTurn = usePageTurns(owner);

  return async (
    make: (now: PageFieldsAt, path: string) => Change | null | Promise<Change | null>,
  ): Promise<Answer | null> => {
    const write = async (at: SeenPath): Promise<Answer | null> => {
      for (let tries = 1; ; tries += 1) {
        const now = await fetchNow(client, pageFieldsQuery(nest.id, at.path, at.seen));
        const change = await make(now, at.path);
        if (change === null) return null;
        const answer = await send({ ...at, revision: now.revision }, change);
        // The file changed between the read and the save.
        if (answer.status !== "send-start-text" || tries >= MOST_REQUESTS) return answer;
      }
    };
    // Look up the page first to also find it after a move outside the app, which `seen` can't follow.
    return inTurn(async (at) => write(await whereNow(nest.id, at)));
  };
}

/**
 * Changes the properties `owner`'s file defines (`useFileChanges`). `removeFromItems` takes a
 * deleted choice out of a Collection's items.
 */
export function usePropertyChanges(owner: OwnerPlace, { removeFromItems = false } = {}) {
  const { nest } = useWorkspace();
  const { mutateAsync: sendToCollection } = useChangeCollection(nest.id);
  const { mutateAsync: sendToPage } = useChangePageField(nest.id);
  return useFileChanges<PageFieldChange, CollectionChangeOutcome | PageFieldChangeOutcome>(
    owner,
    (start, change) =>
      owner.kind === "page"
        ? sendToPage({ start, change })
        : sendToCollection({
            start,
            change: { kind: "field", change },
            removeFromItems: removeFromItems || undefined,
          }),
  );
}

/** Changes the views of the Collection at `path` (`useFileChanges`). */
export function useViewChanges(collection: PagePlace) {
  const { nest } = useWorkspace();
  const { mutateAsync: send } = useChangeCollection(nest.id);
  return useFileChanges<CollectionChange, CollectionChangeOutcome>(
    { kind: "collection", ...collection },
    (start, change) => send({ start, change }),
  );
}
