import type { FieldDefinition } from "@nido/core/fields-contract";
import { useQueryClient } from "@tanstack/react-query";
import { collectionViewQuery, localDay, useChangeCollection } from "@/api/collection-queries";
import { MOST_REQUESTS, pageFieldsQuery, useChangePageField } from "@/api/page-field-queries";
import { fetchNow, whereNow } from "@/api/read-again";
import type { SeenPath } from "@/api/readings";
import { useWorkspace } from "../workspace-context";
import type { ChoiceChange } from "./ChoiceMenu";
import { choiceChangeProblem, choiceNotSaved, fieldRequestProblem } from "./field-sentences";
import type { SaveResult } from "./use-item-saves";
import { usePageTurns, type PagePlace } from "./use-page-turns";

/** The page whose file defines a property: its Collection, or the page itself. */
export type PropertyOwner = { kind: "collection" | "page" } & PagePlace;

/**
 * Read the latest property definition before changing one choice's color or group. Preserve the
 * other choices.
 */
export function useChoiceChanges(owner: PropertyOwner) {
  const { nest } = useWorkspace();
  const client = useQueryClient();
  const inTurn = usePageTurns(owner);
  const { mutateAsync: sendToCollection } = useChangeCollection(nest.id);
  const { mutateAsync: sendToPage } = useChangePageField(nest.id);

  /** The property as its file has it now. */
  const readDefinition = async ({ path, seen }: SeenPath, name: string) => {
    // Read the revision first so the save detects any later changes to the file.
    const { revision, fields } = await fetchNow(client, pageFieldsQuery(nest.id, path, seen));
    if (owner.kind === "page") {
      return { revision, definition: fields.find((field) => field.name === name)?.definition };
    }
    const asked = { view: null, today: localDay(new Date()) };
    const { collection } = await fetchNow(
      client,
      collectionViewQuery(nest.id, path, asked, { id: owner.id }),
    );
    return { revision, definition: collection?.fields.find((field) => field.name === name) };
  };

  return async (
    { name }: Pick<FieldDefinition, "name">,
    choice: string,
    change: ChoiceChange,
  ): Promise<SaveResult> => {
    const write = async (at: SeenPath) => {
      for (let tries = 1; ; tries += 1) {
        const { revision, definition } = await readDefinition(at, name);
        if (!definition?.choices.some((known) => known.name === choice)) return null;
        const choices = definition.choices.map((known) =>
          known.name === choice ? { ...known, ...change } : known,
        );
        const start = { ...at, revision };
        const answer =
          owner.kind === "page"
            ? await sendToPage({ start, change: { kind: "choices", name, choices } })
            : await sendToCollection({
                start,
                change: { kind: "field", change: { kind: "choices", name, choices } },
              });
        if (answer.status !== "send-start-text" || tries >= MOST_REQUESTS) return answer;
      }
    };
    try {
      // Look up the page first to also find it after a move outside the app, which `seen` can't follow.
      const answer = await inTurn(async (at) => write(await whereNow(nest.id, at)));
      const problem = choiceChangeProblem(answer?.status ?? null, choice, owner.kind);
      return problem === null ? { saved: true } : { saved: false, problem };
    } catch (error) {
      const problem = fieldRequestProblem(error, choice, choiceNotSaved(choice), owner.kind);
      return { saved: false, problem };
    }
  };
}
