import type {
  CollectionItem,
  FieldType,
  FieldValue,
  FrontmatterValue,
  PageFieldSaveOutcome,
} from "@nido/core/fields-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import {
  isUnexplained,
  MOST_REQUESTS,
  pageFieldsQuery,
  useSavePageField,
} from "@/api/page-field-queries";
import { fetchNow, whereNow } from "@/api/read-again";
import type { SeenPath } from "@/api/readings";
import { useSavePageTitle } from "@/api/title-queries";
import { titleError } from "../title-sentences";
import { besideLine } from "../move/change-line";
import { recordTitle } from "../undo/record-title";
import { useWorkspace } from "../workspace-context";
import { typedText } from "./field-text";
import { usePageTurns, type PagePlace } from "./use-page-turns";
import type { PropertyOwner } from "./use-property-changes";
import {
  failedSave,
  fieldAnswerProblem,
  quoted,
  saving,
  unanswered,
  type Attempt,
} from "./field-sentences";

/**
 * On failure, `problem` is the message to show, a line for each `\n`, or null if another notice
 * reports the error. Set `changedElsewhere` only when the saved value differs from the one the edit
 * started with, and `mayBeSaved` when the change was sent but its result is unknown.
 */
export type SaveResult =
  | { saved: true }
  | { saved: false; problem: string | null; changedElsewhere?: boolean; mayBeSaved?: boolean };

/** Format the value as `typedText` will when the page is read again. */
function savedText(type: FieldType | null, value: FrontmatterValue | null): string {
  if (value === null) return "";
  if (Array.isArray(value) && type !== null) return value.join(", ");
  if (typeof value === "object" && "date" in value) return value.date;
  return typedText({ kind: "written", written: value });
}

/**
 * Save titles, property values, and page text one at a time. They share a file, and a title change
 * can move it. `owner` is the page whose file defines the property whose value is saved, and
 * `title` the page's, for a notice shown away from it, as in a table.
 */
export function useItemSaves(
  page: PagePlace,
  { owner, title = null }: { owner?: PropertyOwner; title?: string | null } = {},
) {
  const { nest } = useWorkspace();
  const client = useQueryClient();
  const { mutateAsync: sendTitle } = useSavePageTitle(nest.id);
  const { mutateAsync: sendValue } = useSavePageField(nest.id);
  const inTurn = usePageTurns(page);
  const collection = owner?.kind === "collection" ? owner.title : null;

  // The last text saved here for each property, which the view may not show yet.
  const savedHere = useRef(new Map<string, string>());

  // Keep the previous and current titles after a save, Undo, or Redo. The view can still show the
  // previous title when the next save starts.
  const titleHere = useRef<{ before: string; now: string } | null>(null);

  /** `shown` is the title in the view. `onUndone` runs after each Undo or Redo of this save. */
  const saveTitle = (typed: string, shown: string, onUndone: () => void): Promise<SaveResult> => {
    const saving = inTurn(({ path, seen }) => sendTitle({ path, seen, title: typed })).then(
      ({ changeId }): SaveResult => {
        const from = titleHere.current?.before === shown ? titleHere.current.now : shown;
        titleHere.current = { before: from, now: typed };
        if (typed !== from) {
          recordTitle(nest, { changeId, from, to: typed }, (now, before) => {
            titleHere.current = { before, now };
            onUndone();
          });
        }
        return { saved: true };
      },
      (error: unknown) => ({
        saved: false,
        problem: isUnexplained(error)
          ? unanswered({
              what: title === null ? "The title" : `The title of ${quoted(title)}`,
              done: "saved",
            })
          : titleError(error, "cell"),
        mayBeSaved: isUnexplained(error),
      }),
    );
    return besideLine(nest.id, saving);
  };

  /**
   * The view doesn't include the file revision. Read the page before saving and stop if the value
   * differs from both the displayed value and our last save.
   */
  const saveValue = async (
    {
      name,
      type,
      shown,
      added,
      attempt = saving(name, title),
    }: {
      name: string;
      type: FieldType | null;
      shown: FieldValue;
      /** The one new choice in `value`. */
      added?: string;
      attempt?: Attempt;
    },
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
      const problem = fieldAnswerProblem(answer, {
        name,
        type,
        path,
        page: { kind: "page", title },
        collection,
        added,
        attempt,
      });
      if (problem !== null) {
        return { saved: false, problem, changedElsewhere: answer.status === "field-changed" };
      }
      savedHere.current.set(name, savedText(type, value));
      return { saved: true };
    } catch (error) {
      return failedSave(error, attempt, { kind: "page", title });
    }
  };

  return { saveTitle, saveValue };
}
