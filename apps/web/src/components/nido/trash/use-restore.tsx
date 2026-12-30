import type { TrashListItem } from "@nido/core/content-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState, type ReactNode } from "react";
import { toast } from "@nido/ui";
import { ApiError, apiSend } from "@/api/api-client";
import { isTrashRestored } from "@/api/api-guards";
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
import { useWorkspace } from "../workspace-context";
import { trashError } from "./trash-sentences";
import { showTrashed } from "./trash-toasts";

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

/**
 * `restore(entry)` puts it back where it was, or in the Nest's top for a damaged entry, and
 * answers where it went, or null when it didn't go. When the name is taken there, it asks: Keep
 * both, Replace or Cancel, one restore at a time. After Replace, the item that was there is in the
 * trash, and a second message says so with Undo. `pending` holds the IDs being restored. Render
 * `dialog`, the question, once.
 */
export function useRestore(nestId: string): {
  restore(entry: RestoreEntry): Promise<Restored | null>;
  pending: ReadonlySet<string>;
  dialog: ReactNode;
} {
  const queryClient = useQueryClient();
  const nestName = useWorkspace().nest.displayName;
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  // Two restores can each find their name taken before the first is answered: they wait in turn.
  const [questions, setQuestions] = useState<readonly Question[]>([]);
  const question = questions[0] ?? null;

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

  const restore = useCallback(
    async (entry: RestoreEntry): Promise<Restored | null> => {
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
        toast.add({
          id: toastId(entry),
          title: <InlineCodeText message={restoredText(restored.path, restored.beside)} />,
          description: undefined,
          timeout: undefined,
        });
        const { replaced } = restored;
        if (replaced) showTrashed(replaced, () => void restore(replaced));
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
        });
        if (error instanceof ApiError && error.code === "not-in-trash") void reloadTrash();
        return null;
      } finally {
        mark(false);
      }
    },
    [nestId, nestName, queryClient, ask],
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

  return { restore, pending, dialog };
}
