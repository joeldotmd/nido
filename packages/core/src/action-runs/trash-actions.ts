import { join, resolve } from "node:path";
import { z } from "zod";
import type { ChangeSender } from "../content/change-sender.js";
import { ifNameTaken, type DuplicateNames } from "../content/duplicate-names.js";
import type { TrashListItem } from "../content/content-contract.js";
import { NidoPageRoleSchema } from "../content/page-metadata.js";
import type { TransferAuthority } from "../content/transfer-types.js";
import { readTrashedItem } from "../content/trash-read.js";
import { restoreFromTrashAt, restoreTrashEntry } from "../content/trash-restore.js";
import {
  TrashEntrySchema,
  type RecordedTrashRestore,
  type TrashEntry,
} from "../content/trash-types.js";
import { TRASH_SHOWS } from "../content/trash-shows.js";
import { readTrashEntry, TRASH_RELATIVE_DIR } from "../content/trash-state.js";
import { listTrash, moveToTrash } from "../content/trash.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { currentPath, type NestActionContext, type WritingContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";
import { defineWritingAction } from "./define-writing-action.js";
import { ItemSummarySchema } from "./item-schemas.js";
import { ReadAnswerSchema, type ReadAnswer } from "./read-action.js";

const TrashListItemSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  path: z.string().nullable(),
  kind: ItemSummarySchema.shape.kind,
  role: NidoPageRoleSchema.nullable(),
  chat: z.strictObject({ id: z.string(), title: z.string() }).nullable(),
  trashedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  size: z.number().nullable(),
  items: z.number().nullable(),
  pages: z.number(),
  projects: z.number(),
  damaged: z.boolean(),
}) satisfies z.ZodType<TrashListItem>;

/** Lists trash entries, newest first. */
export const trashListAction = defineAction(
  actionFacts("trash list"),
  {
    input: z.strictObject({
      /** The pages and projects filters include folders that contain matching items. */
      show: z.enum(TRASH_SHOWS).optional(),
    }),
    output: z.strictObject({ entries: z.array(TrashListItemSchema) }),
  },
  async ({ show }, { nestRoot, trashRetention: retention }: NestActionContext) => ({
    entries: await listTrash(nestRoot, { retention, show }),
  }),
);

/** Returns a trashed item in the same format as `read`. */
export const trashShowAction = defineAction(
  actionFacts("trash show"),
  { input: z.strictObject({ entryId: z.string() }), output: ReadAnswerSchema },
  async (
    { entryId },
    { nestRoot, trashRetention: retention }: NestActionContext,
  ): Promise<ReadAnswer> => readTrashedItem(nestRoot, entryId, { retention }),
);

/** Trash actions resolve paths from the Nest root even when `folder` is a subfolder. */
export type TrashContext = NestActionContext & {
  /** Trash records include the authority and any sender the client supplies. */
  authority: TransferAuthority;
  sender?: ChangeSender;
  /** Use the path as typed in errors. Omit it to show the path in the Nest. */
  typedPath?: string;
};

/**
 * Core shows the path it receives when it refuses to change anything in `.nido` or `.git`.
 * Pass the full path when the client supplies the path the user typed.
 */
export function pathForCore(
  { nestRoot, typedPath }: Pick<TrashContext, "nestRoot" | "typedPath">,
  path: string,
): string {
  return typedPath === undefined ? path : resolve(nestRoot, path);
}

export const trashAddAction = defineWritingAction(
  actionFacts("trash add"),
  {
    input: z.strictObject({ path: z.string() }),
    output: TrashEntrySchema,
  },
  async ({ path }, context: TrashContext & WritingContext<TrashEntry>) => {
    const { nestRoot, authority, sender, typedPath } = context;
    const item = pathForCore(context, currentPath(context, path));
    return moveToTrash(nestRoot, item, { authority, sender, typedPath });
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
    /** Passed to `restoreTrashEntry` as `RestoreFromTrashOptions.stillAsked`. */
    stillAsked?: (path: string) => boolean;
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

/**
 * Use the original path, falling back to the item's name if the record is unreadable. Return `null`
 * if neither is available.
 */
async function trashedFrom(nestRoot: string, entryId = ""): Promise<string | null> {
  const trashFolder = join(nestRoot, TRASH_RELATIVE_DIR);
  const { record, item } = await readTrashEntry(nodeFileSystem, trashFolder, entryId);
  return record?.path ?? item?.name ?? null;
}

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
    const { nestRoot, authority, sender, typedPath, stillAsked } = context;
    const ifTaken = choiceFor(input, context);
    const options = { authority, sender, typedPath, ifTaken, stillAsked };
    // Validation guarantees a path when there is no entry ID, so the default is never used.
    const { entryId, path = "." } = input;
    return entryId === undefined
      ? restoreFromTrashAt(nestRoot, path, options)
      : restoreTrashEntry(nestRoot, entryId, options);
  },
  {
    // Replace waits for all uploads because we don't know in advance which folder it will move to
    // trash. Otherwise, block uploads under the original path until the restore finishes.
    readTurn: async (input, context) => {
      if (choiceFor(input, context) === "replace") return { paths: undefined, other: null };
      const path = input.path ?? (await trashedFrom(context.nestRoot, input.entryId));
      return { paths: path === null ? [] : [path], other: null };
    },
  },
);
