import type {
  CollectionItem,
  FieldType,
  FieldValue,
  FrontmatterValue,
  PageFieldSaveOutcome,
} from "@nido/core/fields-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { MOST_REQUESTS, pageFieldsQuery, useSavePageField } from "@/api/page-field-queries";
import { fetchNow, readAgain, whereNow } from "@/api/read-again";
import { queueTitleSave, seenPath, titleKey, withFreshPaths, type SeenPath } from "@/api/readings";
import { useSavePageTitle } from "@/api/title-queries";
import { pageSaveQueues } from "../page/use-page-saving";
import { titleError } from "../title-sentences";
import { useWorkspace } from "../workspace-context";
import { typedText } from "./field-text";
import { fieldAnswerProblem, fieldRequestProblem } from "./field-sentences";

/**
 * How a save went: `problem` is the sentence to show, null when something else reports it.
 * `changedElsewhere` when it stopped at a newer value.
 */
export type SaveResult =
  { saved: true } | { saved: false; problem: string | null; changedElsewhere?: boolean };

/** Format the value as `typedText` will when the page is read again. */
function savedText(value: FrontmatterValue | null): string {
  if (value === null) return "";
  if (typeof value === "object" && "date" in value) return value.date;
  return typedText({ kind: "written", written: value });
}

/**
 * Save titles, property values, and page text one at a time. They share a file, and a title change
 * can move it.
 */
export function useItemSaves(item: CollectionItem) {
  const { nest } = useWorkspace();
  const client = useQueryClient();
  const { mutateAsync: sendTitle } = useSavePageTitle(nest.id);
  const { mutateAsync: sendValue } = useSavePageField(nest.id);
  const key = titleKey(nest.id, item.id, item.path);

  // The last text saved here for each property, which the view may not show yet.
  const savedHere = useRef(new Map<string, string>());

  const inTurn = <Answer>(write: (at: SeenPath) => Promise<Answer>) => {
    const { id } = item;
    const shown = seenPath(item);
    return queueTitleSave(key, () =>
      withFreshPaths(nest.id, [shown], readAgain, ([at = shown]) => {
        const texts =
          id === null ? null : pageSaveQueues.get({ nestId: nest.id, id, path: at.path });
        return texts ? texts.between(() => write(at)) : write(at);
      }),
    );
  };

  const saveTitle = (title: string): Promise<SaveResult> =>
    inTurn(({ path, seen }) => sendTitle({ path, seen, title })).then(
      () => ({ saved: true }),
      (error: unknown) => ({ saved: false, problem: titleError(error) }),
    );

  /**
   * The view doesn't include the file revision. Read the page before saving and stop if the value
   * differs from both the displayed value and our last save.
   */
  const saveValue = async (
    { name, type, shown }: { name: string; type: FieldType | null; shown: FieldValue },
    value: FrontmatterValue | null,
  ): Promise<SaveResult> => {
    const write = async (path: string): Promise<PageFieldSaveOutcome> => {
      for (let tries = 1; ; tries += 1) {
        const { revision, fields } = await fetchNow(client, pageFieldsQuery(nest.id, path));
        const now = fields.find((field) => field.name === name)?.value ?? { kind: "empty" };
        const known =
          JSON.stringify(now) === JSON.stringify(shown) ||
          typedText(now) === savedHere.current.get(name);
        if (!known) return { status: "field-changed", added: [] };
        const answer = await sendValue({ start: { path, revision }, name, value });
        // The file changed between the read and the save.
        if (answer.status !== "send-start-text" || tries >= MOST_REQUESTS) return answer;
      }
    };
    try {
      // Look up the current path before saving because the value route doesn't follow moves.
      const answer = await inTurn(async (at) => write((await whereNow(nest.id, at)).path));
      const problem = fieldAnswerProblem(answer, name, type);
      if (problem !== null) {
        return { saved: false, problem, changedElsewhere: answer.status === "field-changed" };
      }
      savedHere.current.set(name, savedText(value));
      return { saved: true };
    } catch (error) {
      return { saved: false, problem: fieldRequestProblem(error, name) };
    }
  };

  return { saveTitle, saveValue };
}
