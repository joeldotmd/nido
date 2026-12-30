import type { CollectionViewRun, FieldType } from "@nido/core/fields-contract";
import { toast } from "@nido/ui";
import { useQueryClient } from "@tanstack/react-query";
import { collectionViewQuery, localDay } from "@/api/collection-queries";
import { fetchNow } from "@/api/read-again";
import { useWorkspace } from "../workspace-context";
import { failedSave, propertyChangeProblem } from "./field-sentences";
import type { SaveResult } from "./use-item-saves";
import type { PagePlace } from "./use-page-turns";
import { usePropertyChanges, useViewChanges } from "./use-property-changes";

const failed = (error: unknown, name: string) => failedSave(error, name, undefined, "collection");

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
      const problem = answer && propertyChangeProblem(answer, name, name, title);
      return problem === null ? { saved: true } : { saved: false, problem };
    } catch (error) {
      return failed(error, name);
    }
  };

  return {
    /** Shows a property the view hides. */
    show: async (name: string) => {
      const result = await save(name);
      if (result.saved || result.problem === null) return;
      if (result.mayBeSaved) {
        toast.add({
          title: `The “${name}” column may still be hidden in “${view.name}”.`,
        });
        return;
      }
      toast.add({
        title: `This view couldn't show the “${name}” column.`,
        description: result.problem,
      });
    },
    /** Adds a property to the Collection, then shows it in this view only. */
    add: async (name: string, type: FieldType): Promise<SaveResult> => {
      try {
        const answer = await changeProperties(() => ({ kind: "add", name, type }));
        const problem = propertyChangeProblem(answer, name, name, title);
        if (problem !== null) return { saved: false, problem };
      } catch (error) {
        return failed(error, name);
      }
      const shown = await save(name);
      if (!shown.saved && shown.problem !== null) {
        toast.add({
          title: `“${name}” was added to the Collection.`,
          description: shown.mayBeSaved
            ? `The new column may not appear in “${view.name}”.`
            : `Choose “${name}” under Hidden to show the column.`,
        });
      }
      return { saved: true };
    },
  };
}
