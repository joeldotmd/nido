import { z } from "zod";
import type { UploadClash, UploadItem, UploadResult } from "../content/content-contract.js";
import { findUploadClashes } from "../content/upload-clashes.js";
import {
  receiveUpload,
  uploadPlanSchema,
  type ReceiveUploadOptions,
  type UploadFile,
} from "../content/upload.js";
import { currentPath, type ManyTurnsContext, type NestActionContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";
import { defineManyTurnsAction } from "./define-writing-action.js";

const UploadClashSchema = z.strictObject({
  name: z.string(),
  existing: z.enum(["file", "folder"]),
  keepBothName: z.string(),
}) satisfies z.ZodType<UploadClash>;

/** Resolve the input `folder` from the Nest root even if the context starts in a subfolder. */
export const uploadCheckAction = defineAction(
  actionFacts("upload check"),
  {
    input: z.strictObject({
      folder: z.string(),
      /** Include only the files and folders that would go directly in the destination. */
      items: z.array(
        z.strictObject({
          name: z.string(),
          kind: z.enum(["file", "folder"]),
        }) satisfies z.ZodType<UploadItem>,
      ),
    }),
    output: z.strictObject({ clashes: z.array(UploadClashSchema) }),
  },
  async ({ folder, items }, { nestRoot }: NestActionContext) => ({
    clashes: await findUploadClashes(nestRoot, folder, items),
  }),
);

type UploadContext = NestActionContext &
  ManyTurnsContext &
  Pick<ReceiveUploadOptions, "authority" | "sender" | "replaced" | "stillAsked"> & {
    /** Wait until the `receive` turn starts before reading any files. */
    files: AsyncIterable<UploadFile>;
    /** Read the Duplicate names setting when the `receive` turn starts. */
    duplicateNames?: () => ReceiveUploadOptions["duplicateNames"];
  };

/** Upload paths start at the Nest root even if the context starts in a subfolder. */
export const uploadAction = defineManyTurnsAction(
  actionFacts("upload"),
  {
    input: uploadPlanSchema,
    output: z.strictObject({
      items: z.array(
        z.strictObject({
          name: z.string(),
          path: z.string(),
          outcome: z.enum(["created", "merged", "replaced", "kept-both", "cancelled"]),
        }),
      ),
      changeId: z.string().nullable(),
      replaced: z.array(z.string()),
    }) satisfies z.ZodType<UploadResult>,
  },
  async (plan, context: UploadContext) => {
    const { nestRoot, files, authority, sender, replaced, stillAsked, duplicateNames, inTurn } =
      context;
    // If lookup fails, use the requested folder for scheduling. The task looks it up
    // again when the turn starts and reports any error.
    const folderNow = () => {
      try {
        return currentPath(context, plan.folder);
      } catch {
        return plan.folder;
      }
    };
    return inTurn({ kind: "receive", folder: folderNow }, async () => {
      const folder = currentPath(context, plan.folder);
      return receiveUpload(nestRoot, { ...plan, folder }, files, {
        authority,
        sender,
        replaced,
        stillAsked,
        duplicateNames: duplicateNames?.(),
        // Only file placement may take a turn inside another turn. An `alone` turn waits
        // only for uploads into folders it moves. Every placement path is inside this
        // upload's destination folder, so placement never waits for its own upload.
        place: (places, step) => inTurn({ kind: "alone", paths: () => places }, step),
      });
    });
  },
);
