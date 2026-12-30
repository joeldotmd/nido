import type {
  CollectionChangeOutcome,
  PageFieldChange,
  PageFieldChangeOutcome,
  PageFieldsAt,
} from "@nido/core/fields-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useChangeCollection } from "@/api/collection-queries";
import { MOST_REQUESTS, pageFieldsQuery, useChangePageField } from "@/api/page-field-queries";
import { fetchNow, whereNow } from "@/api/read-again";
import type { SeenPath } from "@/api/readings";
import { useWorkspace } from "../workspace-context";
import { usePageTurns, type PagePlace } from "./use-page-turns";

/** The page whose file defines a property: its Collection, or the page itself. */
export type PropertyOwner = { kind: "collection" | "page" } & PagePlace;

/** Core's answer to a property's change; null when `make` found nothing to change. */
export type PropertyChangeAnswer = CollectionChangeOutcome | PageFieldChangeOutcome | null;

/**
 * Read the latest fields from the page or Collection that defines the property. Skip the write if
 * `make` returns null.
 */
export function usePropertyChanges(owner: PropertyOwner) {
  const { nest } = useWorkspace();
  const client = useQueryClient();
  const inTurn = usePageTurns(owner);
  const { mutateAsync: sendToCollection } = useChangeCollection(nest.id);
  const { mutateAsync: sendToPage } = useChangePageField(nest.id);

  return async (
    make: (
      now: PageFieldsAt,
      path: string,
    ) => PageFieldChange | null | Promise<PageFieldChange | null>,
  ): Promise<PropertyChangeAnswer> => {
    const write = async (at: SeenPath): Promise<PropertyChangeAnswer> => {
      for (let tries = 1; ; tries += 1) {
        const now = await fetchNow(client, pageFieldsQuery(nest.id, at.path, at.seen));
        const change = await make(now, at.path);
        if (change === null) return null;
        const start = { ...at, revision: now.revision };
        const answer =
          owner.kind === "page"
            ? await sendToPage({ start, change })
            : await sendToCollection({ start, change: { kind: "field", change } });
        // The file changed between the read and the save.
        if (answer.status !== "send-start-text" || tries >= MOST_REQUESTS) return answer;
      }
    };
    // Look up the page first to also find it after a move outside the app, which `seen` can't follow.
    return inTurn(async (at) => write(await whereNow(nest.id, at)));
  };
}
