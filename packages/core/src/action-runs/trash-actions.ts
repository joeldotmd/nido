import { z } from "zod";
import type { ChangeSender } from "../content/change-sender.js";
import { ifNameTaken, type DuplicateNames } from "../content/duplicate-names.js";
import type { TransferAuthority } from "../content/transfer-types.js";
import { restoreFromTrashAt, restoreTrashEntry } from "../content/trash-restore.js";
import {
  TrashEntrySchema,
  type RecordedTrashRestore,
  type TrashEntry,
} from "../content/trash-types.js";
import { moveToTrash } from "../content/trash.js";
import { currentPath, type NestActionContext, type WritingContext } from "./context.js";
import { actionFacts } from "./define-action.js";
import { defineWritingAction } from "./define-writing-action.js";

/** Trash actions resolve paths from the Nest root even when `folder` is a subfolder. */
export type TrashContext = NestActionContext & {
  /** Trash records include the authority and any sender the client supplies. */
  authority: TransferAuthority;
  sender?: ChangeSender;
  /** Use the path as typed in errors. Omit it to show the path in the Nest. */
  typedPath?: string;
};

export const trashAddAction = defineWritingAction(
  actionFacts("trash add"),
  {
    input: z.strictObject({ path: z.string() }),
    output: TrashEntrySchema,
  },
  async ({ path }, context: TrashContext & WritingContext<TrashEntry>) => {
    const { nestRoot, authority, sender, typedPath } = context;
    return moveToTrash(nestRoot, currentPath(context, path), { authority, sender, typedPath });
  },
  ({ path }, context) => [currentPath(context, path)],
);

type RestoreContext = TrashContext &
  WritingContext<RecordedTrashRestore> & {
    /**
     * Use the client's Duplicate names setting when the caller omits `ifTaken`.
     * If both are missing, refuse a name that's already taken.
     */
    duplicateNames?: DuplicateNames;
  };

const RestoreInputSchema = z
  .strictObject({
    entryId: z.string().optional(),
    /** Restore the last item moved to trash from this path. */
    path: z.string().optional(),
    /** If the name is taken, `replace` moves the existing item to trash. */
    ifTaken: z.enum(["keep-both", "replace"]).optional(),
  })
  .refine(({ entryId, path }) => (entryId === undefined) !== (path === undefined), {
    error: "Provide exactly one of `entryId` or `path`.",
  });

const choiceFor = (
  { ifTaken }: z.output<typeof RestoreInputSchema>,
  { duplicateNames = "ask" }: RestoreContext,
) => ifNameTaken(ifTaken, duplicateNames);

export const trashRestoreAction = defineWritingAction(
  actionFacts("trash restore"),
  {
    input: RestoreInputSchema,
    output: z.strictObject({
      entryId: z.string(),
      path: z.string(),
      beside: z.boolean(),
      replaced: TrashEntrySchema.nullable(),
      changeId: z.string().nullable(),
    }) satisfies z.ZodType<RecordedTrashRestore>,
  },
  async (input, context: RestoreContext) => {
    const { nestRoot, authority, sender, typedPath } = context;
    const options = { authority, sender, typedPath, ifTaken: choiceFor(input, context) };
    // Validation guarantees a path when there is no entry ID, so the default is never used.
    const { entryId, path = "." } = input;
    return entryId === undefined
      ? restoreFromTrashAt(nestRoot, path, options)
      : restoreTrashEntry(nestRoot, entryId, options);
  },
  // Only Replace can move a folder that receives uploads. We can't tell which folder it
  // might move beforehand, so wait for all uploads.
  (input, context) => (choiceFor(input, context) === "replace" ? undefined : []),
);
