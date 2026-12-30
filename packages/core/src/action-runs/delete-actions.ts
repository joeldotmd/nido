import { z } from "zod";
import type { DeletePreview } from "../content/content-contract.js";
import {
  describeDelete,
  describeTrashedDelete,
  describeTrashedDeleteAt,
} from "../content/trash-delete.js";
import type { NestActionContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";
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
