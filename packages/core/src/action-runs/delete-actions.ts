import { z } from "zod";
import type { DeletePreview } from "../content/content-contract.js";
import {
  deleteItem,
  deleteTrashEntry,
  describeDelete,
  describeTrashedDelete,
  describeTrashedDeleteAt,
  emptyTrash,
} from "../content/trash-delete.js";
import { TRASH_SHOWS } from "../content/trash-shows.js";
import {
  TrashError,
  type DeleteItemResult,
  type DeleteTrashEntryResult,
  type EmptyTrashResult,
} from "../content/trash-types.js";
import {
  currentPath,
  type ManyTurnsContext,
  type NestActionContext,
  type WritingContext,
} from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";
import { defineManyTurnsAction, defineWritingAction } from "./define-writing-action.js";
import { ItemSummarySchema } from "./item-schemas.js";
import { pathForCore, type TrashContext } from "./trash-actions.js";

const DeletePreviewSchema = z.strictObject({
  /** A trashed item's original path is null if its record is damaged. */
  path: z.string().nullable(),
  name: z.string(),
  kind: ItemSummarySchema.shape.kind,
  items: z.number().nullable(),
  versionHistory: z.enum(["kept", "deleted-too"]).nullable(),
  /**
   * Only previews by `trashedPath` return the entry ID. The terminal uses it to delete
   * the exact entry shown in the confirmation prompt.
   */
  entryId: z.string().optional(),
}) satisfies z.ZodType<DeletePreview>;

/** Describes what permanent deletion would remove so the caller can ask for confirmation. */
export const deletePreviewAction = defineAction(
  actionFacts("delete preview"),
  {
    input: z
      .strictObject({
        /** The item's current path in the Nest. */
        path: z.string().optional(),
        /** Select a specific trash entry even if several came from the same path. */
        entryId: z.string().optional(),
        /** Preview the last item moved to trash from this path. */
        trashedPath: z.string().optional(),
      })
      .refine(
        ({ path, entryId, trashedPath }) =>
          [path, entryId, trashedPath].filter((given) => given !== undefined).length === 1,
        { error: "Provide exactly one of `path`, `entryId`, or `trashedPath`." },
      ),
    output: DeletePreviewSchema,
  },
  async (
    // Validation guarantees that `path` is set whenever we reach describeDelete.
    { path = ".", entryId, trashedPath },
    { nestRoot, typedPath }: NestActionContext & Pick<TrashContext, "typedPath">,
  ): Promise<z.output<typeof DeletePreviewSchema>> => {
    if (entryId !== undefined) return describeTrashedDelete(nestRoot, entryId, { typedPath });
    if (trashedPath !== undefined) {
      return describeTrashedDeleteAt(nestRoot, trashedPath, { typedPath });
    }
    return describeDelete(nestRoot, pathForCore({ nestRoot, typedPath }, path), { typedPath });
  },
);

type DeleteContext = TrashContext & {
  /**
   * Only the client can set this after a person confirms. An agent could confirm for the
   * person if the action accepted it as input. Core refuses to delete unless this is `true`.
   */
  confirmed: boolean | undefined;
};

export const deleteAction = defineWritingAction(
  actionFacts("delete"),
  {
    input: z.strictObject({ path: z.string() }),
    output: z.strictObject({
      path: z.string(),
      kind: ItemSummarySchema.shape.kind,
      items: z.number().nullable(),
    }) satisfies z.ZodType<DeleteItemResult>,
  },
  async ({ path }, context: DeleteContext & WritingContext<DeleteItemResult>) => {
    const { nestRoot, authority, sender, typedPath, confirmed } = context;
    const options = { authority, sender, typedPath, confirmed };
    return deleteItem(nestRoot, pathForCore(context, currentPath(context, path)), options);
  },
  ({ path }, context) => [currentPath(context, path)],
);

export const trashDeleteAction = defineWritingAction(
  actionFacts("trash delete"),
  {
    input: z.strictObject({ entryId: z.string() }),
    output: z.strictObject({
      entryId: z.string(),
      path: z.string(),
      name: z.string(),
      kind: ItemSummarySchema.shape.kind,
    }) satisfies z.ZodType<DeleteTrashEntryResult>,
  },
  async ({ entryId }, context: DeleteContext & WritingContext<DeleteTrashEntryResult>) => {
    const { nestRoot, authority, sender, typedPath, confirmed } = context;
    return deleteTrashEntry(nestRoot, entryId, { authority, sender, typedPath, confirmed });
  },
  // Deleting a page can finish an interrupted undo of a block move. That writes to other
  // pages in the Nest, so deletion needs an exclusive turn. The path list is empty because
  // uploads can't go into an item in the trash.
  () => [],
);

export const trashEmptyAction = defineManyTurnsAction(
  actionFacts("trash empty"),
  {
    input: z.strictObject({
      /** Delete only the entries the person was asked to confirm. */
      entryIds: z.array(z.string()),
      /** Delete only entries that `trash list` shows with this filter. */
      show: z.enum(TRASH_SHOWS).optional(),
    }),
    output: z.strictObject({
      deleted: z.number(),
      /** Why the action stopped, or `null` if it finished. */
      stopped: z.instanceof(TrashError).nullable(),
    }) satisfies z.ZodType<EmptyTrashResult>,
  },
  async ({ entryIds, show }, context: DeleteContext & ManyTurnsContext) => {
    const { nestRoot, authority, sender, confirmed, inTurn } = context;
    return emptyTrash(nestRoot, {
      authority,
      sender,
      confirmed,
      entryIds,
      show,
      // Give each entry its own turn so saves can run between deletions.
      // When emptying all the trash, take one more turn for cleanup.
      inTurn: (task) => inTurn({ kind: "alone", paths: () => [] }, task),
    });
  },
);
