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
import { fetchNow, whereNow } from "@/api/read-again";
import { seenPath, type SeenPath } from "@/api/readings";
import { useSavePageTitle } from "@/api/title-queries";
import { titleError } from "../title-sentences";
import { useWorkspace } from "../workspace-context";
import { typedText } from "./field-text";
import { usePageTurns } from "./use-page-turns";
import { fieldAnswerProblem, fieldRequestProblem } from "./field-sentences";

/**
 * On failure, `problem` is the message to show, or null if another notice reports the error. Set
 * `changedElsewhere` only when the saved value differs from the one the edit started with.
 */
export type SaveResult =
  { saved: true } | { saved: false; problem: string | null; changedElsewhere?: boolean };

/** Format the value as `typedText` will when the page is read again. */
function savedText(type: FieldType | null, value: FrontmatterValue | null): string {
  if (value === null) return "";
  if (Array.isArray(value) && type !== null) return value.join(", ");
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
  const inTurn = usePageTurns({ ...seenPath(item), id: item.id });

  // The last text saved here for each property, which the view may not show yet.
  const savedHere = useRef(new Map<string, string>());

  const saveTitle = (title: string): Promise<SaveResult> =>
    inTurn(({ path, seen }) => sendTitle({ path, seen, title })).then(
      () => ({ saved: true }),
      (error: unknown) => ({ saved: false, problem: titleError(error, "cell") }),
    );

  /**
   * The view doesn't include the file revision. Read the page before saving and stop if the value
   * differs from both the displayed value and our last save.
   */
  const saveValue = async (
    { name, type, shown }: { name: string; type: FieldType | null; shown: FieldValue },
    value: FrontmatterValue | null,
  ): Promise<SaveResult> => {
    const write = async ({ path, seen }: SeenPath): Promise<PageFieldSaveOutcome> => {
      for (let tries = 1; ; tries += 1) {
        const { revision, fields } = await fetchNow(client, pageFieldsQuery(nest.id, path, seen));
        const now = fields.find((field) => field.name === name)?.value ?? { kind: "empty" };
        const known =
          JSON.stringify(now) === JSON.stringify(shown) ||
          typedText(now) === savedHere.current.get(name);
        if (!known) return { status: "field-changed", added: [] };
        const answer = await sendValue({ start: { path, seen, revision }, name, value });
        // The file changed between the read and the save.
        if (answer.status !== "send-start-text" || tries >= MOST_REQUESTS) return answer;
      }
    };
    try {
      // Look up the page first to also find it after a move outside the app, which `seen` can't follow.
      const { path, answer } = await inTurn(async (at) => {
        const now = await whereNow(nest.id, at);
        return { path: now.path, answer: await write(now) };
      });
      const problem = fieldAnswerProblem(answer, name, type, path);
      if (problem !== null) {
        return { saved: false, problem, changedElsewhere: answer.status === "field-changed" };
      }
      savedHere.current.set(name, savedText(type, value));
      return { saved: true };
    } catch (error) {
      return { saved: false, problem: fieldRequestProblem(error, name) };
    }
  };

  return { saveTitle, saveValue };
}
