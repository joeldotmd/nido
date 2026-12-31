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

// The open Nest’s restore. An undo can outlast the view that moved the item to trash, so it looks
// up the one that can still show the name question.
const restorers = new Map<string, Restore>();

/** Let undos in this Nest use `restore` while the calling view is mounted. */
export function useRestoreForUndo(nestId: string, restore: Restore): void {
  useEffect(() => {
    restorers.set(nestId, restore);
    return () => {
      if (restorers.get(nestId) === restore) restorers.delete(nestId);
    };
  }, [nestId, restore]);
}

/**
 * `restore(entry)` puts it back where it was, or in the Nest's top for a damaged entry, and answers
 * where it went, or null when it didn't go. When the name is taken there, it asks: Keep both,
 * Replace or Cancel, one restore at a time. After Replace, the item that was there is in the trash,
 * and a second message says so. A recorded restore offers Undo, or Redo if the restore undid a move
 * to trash. Either button returns the item to the trash and restores anything it replaced.
 * `pending` holds the IDs being restored. Render `dialog`, the question, once.
 *
 * `offerUndo(entry)` shows Undo after a move to trash and checks the result after a disconnect. If
 * the original name is taken or the undo record is missing, use the `restore` from
 * `useRestoreForUndo` so the person can choose Keep both or Replace if needed.
 */
export function useRestore(nestId: string): {
  restore: Restore;
  offerUndo(entry: TrashedItem): void;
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
  // Leaving cancels the questions. Otherwise, their restores never end and block the undo keys.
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
      const send = (body: { ifTaken?: IfTaken }) =>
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
        let restored;
        try {
          restored = await send({});
        } catch (error) {
          if (!(error instanceof ApiError && error.code === "name-taken")) throw error;
          const choice = await ask(entry);
          if (choice === null) return null;
          replacing = choice === "replace";
          restored = await send({ ifTaken: choice });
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
              ? () => void besideLine(nestId, runRestore(replaced, "Redo"))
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
    (entry, label = "Undo") => besideLine(nestId, runRestore(entry, label)),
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
    (entry: TrashedItem) => {
      const change: UndoableChange = {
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
      };
      recordChange(change);
      showUndoable(queryClient, change);
    },
    [nestId, nestName, queryClient],
  );

  return { restore, offerUndo, pending, dialog };
}
