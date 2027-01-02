import type { TrashListItem } from "@nido/core/content-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "@nido/ui";
import { ApiError, apiSend } from "@/api/api-client";
import { isTrashRestored, type TrashedItem } from "@/api/api-guards";
import { contentKeys, nestPath } from "@/api/content-queries";
import { parentPath } from "@/lib/nest-path";
import { InlineCodeText } from "../InlineCodeText";
import { MessageLines } from "../MessageLines";
import { nameTakenQuestion } from "../name-taken-text";
import {
  KEEP_BOTH_OR_REPLACE,
  NAME_TAKEN_TITLE,
  NameTakenContent,
  NameTakenDialog,
} from "../NameTakenDialog";
import { besideLine } from "../move/change-line";
import { addStep, recordChange } from "../undo/undo-list";
import type { UndoLabel } from "../undo/undo-sentences";
import { showUndoable, type UndoableChange } from "../undo/undo-toast";
import { showTrashed, trashedText, trashedToastId } from "./trash-toasts";
import { useWorkspace } from "../workspace-context";
import { trashError } from "./trash-sentences";

type IfTaken = "keep-both" | "replace";

/**
 * What a restore needs of an entry: a row of the Trash list, or the entry a move to trash or a
 * Replace gave.
 */
export type RestoreEntry = Pick<TrashListItem, "id" | "name" | "path" | "kind">;

/** A restore waiting for its answer to "already exists". */
type Question = { entry: RestoreEntry; resolve(choice: IfTaken | null): void };

/** The toast's ID for a restore of `entry`, so one restore never shows two. */
const toastId = (entry: Pick<TrashListItem, "id">) => `restore-${entry.id}`;

/** "Restored `inbox/boarding-pass.pdf`", or "Restored as `inbox/draft-letter (restored)`". */
export function restoredText(path: string, beside: boolean): string {
  return beside ? `Restored as \`${path}\`` : `Restored \`${path}\``;
}

/** Where a restored item went, and whether its name was taken there. */
export type Restored = { path: string; beside: boolean };

type Restore = (entry: RestoreEntry, label?: UndoLabel) => Promise<Restored | null>;

// Undo can outlive the view that moved the item to trash. Use the current view’s restore handler so
// it can ask how to resolve a name conflict.
const restorers = new Map<string, Restore>();

/**
 * Record a move to trash. If Undo finds a name conflict or can’t find the original change, use the
 * current Nest’s restore handler.
 */
export const trashedChange = (
  nestId: string,
  nestName: string,
  entry: TrashedItem,
): UndoableChange => ({
  nestId,
  changeId: entry.id,
  toastId: trashedToastId(entry),
  text: trashedText(entry.path),
  undoneText: restoredText(entry.path, false),
  original: { kind: "trash", path: entry.path, nestName },
  onFailed: ({ code, cause }) => {
    const restoreNow = restorers.get(nestId);
    if (!restoreNow || (cause !== "name-taken" && code !== "not-found")) return null;
    return restoreNow(entry, "Redo").then((restored) => restored !== null);
  },
});

/** Register this view’s restore handler for Undo until the view unmounts. */
export function useRestoreForUndo(nestId: string, restore: Restore): void {
  useEffect(() => {
    restorers.set(nestId, restore);
    return () => {
      if (restorers.get(nestId) === restore) restorers.delete(nestId);
    };
  }, [nestId, restore]);
}

/**
 * `restore(entry)` returns the restored path and `beside`, or `null` if the restore fails or is
 * canceled. A damaged entry goes to the Nest root. Render `dialog` once to handle name conflicts in
 * order. Keep both saves a second item. Replace moves the existing item to trash and shows a
 * separate toast. A recorded restore offers Undo, or Redo if it reversed a move to trash. Either
 * button moves the restored item back to trash and restores anything it replaced. `pending`
 * contains the IDs being restored. `offerUndo(entry)` offers Undo after a move to trash and checks
 * the result after a disconnect. If the user has switched Nests, pass `false` for `isShown` to
 * record the move in the original Nest’s undo history without showing a toast. If the name is taken
 * or the undo record is missing, use the current Nest’s registered restore handler.
 */
export function useRestore(nestId: string): {
  restore: Restore;
  offerUndo(entry: TrashedItem, isShown?: boolean): void;
  pending: ReadonlySet<string>;
  dialog: ReactNode;
} {
  const queryClient = useQueryClient();
  const nestName = useWorkspace().nest.displayName;
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  // Two restores can each find their name taken before the first is answered: they wait in turn.
  const [questions, setQuestions] = useState<readonly Question[]>([]);
  const question = questions[0] ?? null;
  const unanswered = useRef(questions);
  useEffect(() => {
    unanswered.current = questions;
  }, [questions]);
  // Cancel unanswered prompts on unmount so pending restores can finish and release waiting
  // shortcuts.
  useEffect(
    () => () => {
      for (const { resolve } of unanswered.current) resolve(null);
    },
    [],
  );

  const ask = useCallback(
    (entry: RestoreEntry) =>
      new Promise<IfTaken | null>((resolve) => {
        setQuestions((waiting) => [...waiting, { entry, resolve }]);
      }),
    [],
  );
  const reply = (choice: IfTaken | null) => {
    if (!question) return;
    question.resolve(choice);
    setQuestions((waiting) => waiting.filter((one) => one !== question));
  };

  const runRestore = useCallback(
    async (entry: RestoreEntry, label: UndoLabel): Promise<Restored | null> => {
      const mark = (on: boolean) =>
        setPending((current) => {
          const next = new Set(current);
          if (on) next.add(entry.id);
          else next.delete(entry.id);
          return next;
        });
      const send = (body: { ifTaken?: IfTaken; takenSeen?: string }) =>
        apiSend(
          "POST",
          nestPath(nestId, `/trash/${encodeURIComponent(entry.id)}/restore`),
          body,
          isTrashRestored,
        );
      const reloadTrash = () =>
        queryClient.invalidateQueries({ queryKey: contentKeys.trash(nestId), exact: true });

      mark(true);
      let replacing = false;
      try {
        // Ask again if a different item now has the name. Stop if Replace already moved an item to
        // trash or there's no reading to tell the items apart.
        let restored;
        let body: Parameters<typeof send>[0] = {};
        while (!restored) {
          try {
            restored = await send(body);
          } catch (error) {
            const mayAsk = body.ifTaken === undefined || body.takenSeen !== undefined;
            if (!(error instanceof ApiError && error.code === "name-taken" && mayAsk)) throw error;
            if (error.details?.replaced) throw error;
            const choice = await ask(entry);
            if (choice === null) return null;
            replacing = choice === "replace";
            body = { ifTaken: choice, takenSeen: error.reading ?? undefined };
          }
        }
        const { replaced, changeId } = restored;
        const text = restoredText(restored.path, restored.beside);
        if (changeId === null) {
          // Without a saved change ID, the restore can’t offer Undo or Redo.
          toast.add({
            id: toastId(entry),
            title: <InlineCodeText message={text} />,
            description: undefined,
            timeout: undefined,
            actionProps: undefined,
          });
        } else {
          const change: UndoableChange = {
            nestId,
            changeId,
            toastId: toastId(entry),
            text,
            undoneText: trashedText(restored.path),
            // If the button says Redo, this restore undid a move to trash.
            original: {
              kind: label === "Redo" ? "trash" : "restore",
              path: restored.path,
              nestName,
            },
            replaced: replaced !== undefined && replaced !== null,
            replacedToastId: replaced ? trashedToastId(replaced) : undefined,
          };
          if (label === "Redo") addStep(change, "Redo");
          else recordChange(change);
          showUndoable(queryClient, change, label);
        }
        if (replaced) {
          showTrashed(
            replaced,
            changeId === null
              ? () => void besideLine(nestId, runRestore(replaced, "Redo"), true)
              : undefined,
          );
        }
        void reloadTrash();
        void queryClient.invalidateQueries({
          queryKey: [...contentKeys.nest(nestId), "folder", parentPath(restored.path)],
        });
        // A tab open on it, or on the item Replace moved to trash, reads it again: its red bar
        // goes, or comes.
        void queryClient.invalidateQueries({ queryKey: ["item"] });
        void queryClient.invalidateQueries({
          queryKey: contentKeys.itemByPath(nestId, restored.path),
        });
        return { path: restored.path, beside: restored.beside };
      } catch (error) {
        toast.add({
          id: toastId(entry),
          title: <MessageLines message={trashError(error, entry.path, { nestName, replacing })} />,
          description: undefined,
          timeout: 0,
          actionProps: undefined,
        });
        if (error instanceof ApiError && error.code === "not-in-trash") void reloadTrash();
        return null;
      } finally {
        mark(false);
      }
    },
    [nestId, nestName, queryClient, ask],
  );
  const restore = useCallback<Restore>(
    (entry, label = "Undo") => besideLine(nestId, runRestore(entry, label), label === "Redo"),
    [nestId, runRestore],
  );

  const dialog = (
    <NameTakenDialog open={question !== null} onCancel={() => reply(null)}>
      {question ? (
        <NameTakenContent
          key={question.entry.id}
          title={NAME_TAKEN_TITLE}
          line={
            <InlineCodeText
              message={nameTakenQuestion(question.entry.path ?? question.entry.name, nestName)}
            />
          }
          choices={KEEP_BOTH_OR_REPLACE}
          onChoose={(choice: IfTaken) => reply(choice)}
          onCancel={() => reply(null)}
        />
      ) : null}
    </NameTakenDialog>
  );

  const offerUndo = useCallback(
    (entry: TrashedItem, isShown = true) => {
      const change = trashedChange(nestId, nestName, entry);
      recordChange(change);
      if (isShown) showUndoable(queryClient, change);
    },
    [nestId, nestName, queryClient],
  );

  return { restore, offerUndo, pending, dialog };
}
