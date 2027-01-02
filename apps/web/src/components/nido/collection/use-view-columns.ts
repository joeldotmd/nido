import type { CollectionViewRun, FieldType } from "@nido/core/fields-contract";
import { useQueryClient } from "@tanstack/react-query";
import { collectionViewQuery, localDay } from "@/api/collection-queries";
import { fetchNow } from "@/api/read-again";
import { useWorkspace } from "../workspace-context";
import {
  couldnt,
  failedSave,
  propertyChangeProblem,
  quoted,
  readOnlyReason,
  UNCONFIRMED,
  type Attempt,
  type Place,
} from "./field-sentences";
import { sayLines, sayNotSaved } from "./say-not-saved";
import type { SaveResult } from "./use-item-saves";
import type { PagePlace } from "./use-page-turns";
import { usePropertyChanges, useViewChanges } from "./use-property-changes";

/** Append a column to the current Collection view. */
export function useViewColumns({
  id,
  path,
  seen,
  title,
  run: { collection, view },
}: {
  title: string;
  run: Pick<CollectionViewRun, "collection" | "view">;
} & PagePlace) {
  const { nest } = useWorkspace();
  const client = useQueryClient();
  const changeProperties = usePropertyChanges({ kind: "collection", id, path, seen });
  const changeViews = useViewChanges({ id, path, seen });
  // With no view saved, the one table shows every property.
  const saved = collection?.views.some(({ name }) => name === view.name) ?? false;

  const place: Place = { kind: "collection", title };
  const showing = (name: string): Attempt => ({
    what: quoted(name),
    done: `shown in ${quoted(view.name)}`,
  });

  const save = async (name: string): Promise<SaveResult> => {
    if (!saved) return { saved: true };
    try {
      // Read the file revision before the view so the save detects changes made between the two
      // reads.
      const answer = await changeViews(async (_, now) => {
        const asked = { view: view.name, today: localDay(new Date()) };
        const query = collectionViewQuery(nest.id, now, asked, { id });
        const { show } = (await fetchNow(client, query)).view;
        if (show.includes(name)) return null;
        return { kind: "view", name: view.name, settings: { show: [...show, name] } };
      });
      const viewChanged =
        answer?.status === "field-changed" ||
        (answer?.status === "refused" && answer.reason === "no-such-view");
      if (viewChanged) {
        const problem = `${couldnt(showing(name))}\n${quoted(view.name)} changed elsewhere.`;
        return { saved: false, problem };
      }
      const problem = answer && propertyChangeProblem(answer, showing(name), name, place);
      return problem === null ? { saved: true } : { saved: false, problem };
    } catch (error) {
      return failedSave(error, showing(name), place);
    }
  };

  return {
    /** Shows a property the view hides. */
    show: async (name: string) => {
      const result = await save(name);
      if (!result.saved && result.mayBeSaved) {
        return sayLines(`${quoted(name)} may still be hidden in ${quoted(view.name)}.`, [
          UNCONFIRMED,
        ]);
      }
      sayNotSaved(couldnt(showing(name)), result);
    },
    /** Adds a property to the Collection, then shows it in this view only. */
    add: async (name: string, type: FieldType): Promise<SaveResult> => {
      const attempt = { what: quoted(name), done: "added" };
      try {
        const answer = await changeProperties(() => ({ kind: "add", name, type }));
        const problem = propertyChangeProblem(answer, attempt, name, place);
        if (problem !== null) return { saved: false, problem };
      } catch (error) {
        return failedSave(error, attempt, place);
      }
      const shown = await save(name);
      if (!shown.saved && shown.problem !== null) {
        const readOnly = readOnlyReason(place);
        if (shown.problem.endsWith(readOnly))
          sayLines(`${quoted(name)} was added, but the column is hidden.`, [readOnly]);
        else
          sayLines(`${quoted(name)} was added to the Collection.`, [
            `The column ${shown.mayBeSaved ? "may still be hidden" : "couldn't be shown"} in ${quoted(view.name)}.`,
          ]);
      }
      return { saved: true };
    },
  };
}
