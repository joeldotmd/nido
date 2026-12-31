import type { FieldDefinition } from "@nido/core/fields-contract";
import { useQueryClient } from "@tanstack/react-query";
import { collectionViewQuery, localDay } from "@/api/collection-queries";
import { fetchNow } from "@/api/read-again";
import { useWorkspace } from "../workspace-context";
import type { ChoiceChange } from "./ChoiceMenu";
import { choiceChangeProblem, failedSave, quoted, type Place } from "./field-sentences";
import type { SaveResult } from "./use-item-saves";
import { usePropertyChanges, type PropertyOwner } from "./use-property-changes";

/**
 * Changes a choice's color or group in the file that defines its property. Only that choice changes
 * in what the file holds then.
 */
export function useChoiceChanges(owner: PropertyOwner) {
  const { nest } = useWorkspace();
  const client = useQueryClient();
  const change = usePropertyChanges(owner);
  const place: Place =
    owner.kind === "page"
      ? { kind: "page", title: null }
      : { kind: "collection", title: owner.title };

  /** The definitions a Collection's page gives its items. */
  const readCollection = async (path: string) => {
    const asked = { view: null, today: localDay(new Date()) };
    const { collection } = await fetchNow(
      client,
      collectionViewQuery(nest.id, path, asked, { id: owner.id }),
    );
    return collection?.fields ?? [];
  };

  return async (
    { name }: Pick<FieldDefinition, "name">,
    choice: string,
    settings: ChoiceChange,
  ): Promise<SaveResult> => {
    try {
      const answer = await change(async ({ fields }, path) => {
        const definition =
          owner.kind === "page"
            ? fields.find((field) => field.name === name)?.definition
            : (await readCollection(path)).find((field) => field.name === name);
        if (!definition?.choices.some((known) => known.name === choice)) return null;
        const choices = definition.choices.map((known) =>
          known.name === choice ? { ...known, ...settings } : known,
        );
        return { kind: "choices", name, choices };
      });
      const problem = choiceChangeProblem(answer?.status ?? null, choice, place);
      return problem === null ? { saved: true } : { saved: false, problem };
    } catch (error) {
      return failedSave(error, { what: quoted(choice), done: "changed" }, place);
    }
  };
}
