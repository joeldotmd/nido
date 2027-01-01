import type { FieldDefinition, PageFieldChange } from "@nido/core/fields-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { collectionViewQuery, localDay } from "@/api/collection-queries";
import { fetchNow } from "@/api/read-again";
import { useWorkspace } from "../workspace-context";
import type { ChoiceChange } from "./ChoiceMenu";
import {
  changingChoice,
  choiceChangeProblem,
  failedSave,
  type ChoiceAction,
} from "./field-sentences";
import { saySkipped } from "./skipped-pages";
import type { SaveResult } from "./use-item-saves";
import {
  usePropertyChanges,
  type PropertyChangeAnswer,
  type PropertyOwner,
} from "./use-property-changes";

type Property = Pick<FieldDefinition, "name">;

/**
 * Save changes where the property is defined. Renaming or deleting a shared choice also updates
 * pages that use it.
 */
export function useChoiceChanges(owner: PropertyOwner) {
  const { nest } = useWorkspace();
  const client = useQueryClient();
  const send = usePropertyChanges(owner);
  const sendToItems = usePropertyChanges(owner, { removeFromItems: true });
  // A click can finish a rename and pick a color. Apply the color to the new name.
  const renames = useRef(new Map<string, Promise<string>>());
  const nameNow = async (choice: string) => (await renames.current.get(choice)) ?? choice;

  /** The definitions a Collection's page gives its items. */
  const readCollection = async (path: string) => {
    const asked = { view: null, today: localDay(new Date()) };
    const { collection: read } = await fetchNow(
      client,
      collectionViewQuery(nest.id, path, asked, { id: owner.id }),
    );
    return read?.fields ?? [];
  };

  const resultOf = async (
    { name }: Property,
    choice: string,
    done: ChoiceAction,
    sending: Promise<PropertyChangeAnswer>,
    to = choice,
  ): Promise<SaveResult> => {
    const attempt = changingChoice(choice, owner, done);
    try {
      const answer = await sending;
      const problem = choiceChangeProblem(answer, attempt, { property: name, to }, owner);
      if (problem !== null) return { saved: false, problem };
      saySkipped(answer, choice, done === "deleted" ? "choice" : undefined);
      return { saved: true };
    } catch (error) {
      return failedSave(error, attempt, owner);
    }
  };

  return {
    /** What `names` are called once the running renames are done, or null when none runs. */
    afterRenames(names: readonly string[]): Promise<string[]> | null {
      if (renames.current.size === 0) return null;
      const now = Promise.all(names.map(nameNow));
      return Promise.all(renames.current.values()).then(() => now);
    },

    /** Changes its color or group. Only that choice changes in what the file holds then. */
    async change(property: Property, was: string, settings: ChoiceChange): Promise<SaveResult> {
      const choice = await nameNow(was);
      const { name } = property;
      const sending = send(async ({ fields }, path) => {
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
      return resultOf(property, choice, "changed", sending);
    },

    rename(property: Property, choice: string, to: string): Promise<SaveResult> {
      const made: PageFieldChange = { kind: "rename-choice", name: property.name, choice, to };
      const result = resultOf(
        property,
        choice,
        "renamed",
        send(() => made),
        to,
      );
      const name = result.then(({ saved }) => (saved ? to : choice));
      renames.current.set(choice, name);
      // By then the menu shows the new name, and a new choice may take the old one.
      void name.then(() => {
        if (renames.current.get(choice) === name) renames.current.delete(choice);
      });
      return result;
    },

    /**
     * If any pages use this choice, `asks` returns the page count. Pass `fromPages` after
     * confirmation to remove the choice from those pages too.
     */
    async remove(
      property: Property,
      was: string,
      { fromPages = false } = {},
    ): Promise<SaveResult | { asks: number; choice: string }> {
      const choice = await nameNow(was);
      const made: PageFieldChange = { kind: "remove-choice", name: property.name, choice };
      const sending = (fromPages ? sendToItems : send)(() => made);
      const result = await resultOf(property, choice, "deleted", sending);
      const answer = result.saved ? null : await sending.catch(() => null);
      return answer?.status === "items-have-choice"
        ? { asks: answer.paths.length, choice }
        : result;
    },
  };
}
