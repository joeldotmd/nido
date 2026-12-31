import { posix } from "node:path";
import { z } from "zod";
import { refreshNestCatalog } from "../content/catalog.js";
import type { ChangeSender } from "../content/change-sender.js";
import { restorePageFile } from "../content/page-edit/page-file-restore.js";
import {
  savePageFile,
  type PageFileSaveOutcome,
  type PageFileSaveRequest,
} from "../content/page-edit/page-file-save.js";
import { textRevision } from "../content/page-edit/text-revision.js";
import type { MergePageEditsOptions } from "../content/page-merge/merge-page-edits.js";
import type { TransferAuthority } from "../content/transfer-types.js";
import { findTrashedForId } from "../content/trash-read.js";
import { restoreFromTrash } from "../content/trash-restore.js";
import {
  currentPath,
  type ManyTurnsContext,
  type NestActionContext,
  type WritingContext,
} from "./context.js";
import { actionFacts } from "./define-action.js";
import { defineManyTurnsAction, defineWritingAction } from "./define-writing-action.js";
import {
  EditsRefusedSchema,
  KeptBeforeSchema,
  newTextFields,
  PageEditSchema,
  SavedTextSchema,
  TextNotSavedSchema,
} from "./text-schemas.js";

/** `path` is relative to `nestRoot`, which may belong to a different Nest. */
export type FoundPage = { nestRoot: string; path: string };

type TextContext = NestActionContext & {
  parser: MergePageEditsOptions["parser"];
  /** Read the Column padding setting just before writing the page. */
  tableColumnPadding?: () => Promise<boolean>;
  /** The API wraps Core's `savePageFile` to queue writes to the same page file. */
  save?: typeof savePageFile;
};

type TextEditContext = TextContext &
  WritingContext<z.output<typeof TextEditedSchema>> & {
    /**
     * Run the lookup inside the turn so the page can't move between lookup and save.
     * Check `path` first. If there's no page with that `id` there, look for it by `id`,
     * even in another Nest. Without `findPage`, the action uses the input's `path`.
     */
    findPage?: (path: string, id: string) => Promise<FoundPage | null>;
  };

type TextSaved = Exclude<z.output<typeof TextEditedSchema>, { status: "not-found" }>;

const TextEditedSchema = z.discriminatedUnion("status", [
  SavedTextSchema,
  EditsRefusedSchema,
  TextNotSavedSchema,
  z.strictObject({ status: z.literal("not-found") }),
]);

async function markdownOptions({ parser, tableColumnPadding }: TextContext) {
  return { parser, tableColumnPadding: await tableColumnPadding?.() };
}

async function saveText(
  context: TextContext,
  { nestRoot, path }: FoundPage,
  request: PageFileSaveRequest,
): Promise<TextSaved> {
  const { save = savePageFile } = context;
  const outcome: PageFileSaveOutcome = await save(
    nestRoot,
    path,
    request,
    await markdownOptions(context),
  );
  if (outcome.status !== "saved") return outcome;
  const { status, revision, change, retake, report, own } = outcome;
  const saved = { status, path, revision, change, retake, report };
  if (!own) return saved;
  return { ...saved, own: { revision: own.revision, change: own.change, retake: own.retake } };
}

/**
 * Find and save the page in one `together` turn.
 * Paths are relative to the Nest root, even when the context's `folder` is deeper.
 */
export const textEditAction = defineWritingAction(
  actionFacts("text edit"),
  {
    input: z.strictObject({
      path: z.string(),
      id: z.string(),
      /** The page's revision when the edits were made. */
      revision: z.string(),
      /** The text at that revision, without a BOM. Needed only if the page has changed since. */
      startText: z.string().optional(),
      startBom: z.boolean().optional(),
      blockEdits: z.array(PageEditSchema),
      /** Save even if the file is read-only. */
      saveAnyway: z.boolean().optional(),
      keptBefore: KeptBeforeSchema.optional(),
    }),
    output: TextEditedSchema,
  },
  async ({ path, id, blockEdits, saveAnyway, ...start }, context: TextEditContext) => {
    const page = context.findPage
      ? await context.findPage(path, id)
      : { nestRoot: context.nestRoot, path: currentPath(context, path) };
    if (!page) return { status: "not-found" as const };
    return saveText(context, page, { ...start, edits: blockEdits, writeAnyway: saveAnyway });
  },
);

const placeFields = {
  path: z.string(),
  /** True if another item occupied the original path and the page got a new name beside it. */
  beside: z.boolean(),
};

/** If saving the edits fails after a restore from trash, report the page's new location. */
const restoredField = { restored: z.strictObject(placeFields).optional() };

const TextRestoredSchema = z.discriminatedUnion("status", [
  /** The page already existed, so we saved the edits there. */
  SavedTextSchema,
  z.strictObject({ status: z.literal("restored"), ...placeFields, ...newTextFields }),
  z.strictObject({ status: z.literal("names-taken") }),
  EditsRefusedSchema.extend(restoredField),
  TextNotSavedSchema.extend(restoredField),
]);

type TextRestoreContext = TextContext &
  ManyTurnsContext &
  Required<Pick<TextEditContext, "findPage">> & {
    homePath: string;
    nestId: string;
    authority: TransferAuthority;
    sender?: ChangeSender;
    /** The API wraps this to clear cached IDs after the restore, before the save. */
    restoreTrashed?: typeof restoreFromTrash;
    /** Tests can simulate a busy catalog. */
    refreshCatalog?: typeof refreshNestCatalog;
    /** Core has no log. The client can log a catalog failure after a successful restore. */
    onIdNotKept?: (error: unknown, path: string) => void;
  };

type TextRestored = z.output<typeof TextRestoredSchema>;

/**
 * Restore a page whose file disappeared while the page was open in an editor.
 * Stop at the first step that applies. A single turn for all three steps would have to
 * run `alone`, making every save in the Nest wait. Paths are relative to the Nest root.
 */
export const textRestoreAction = defineManyTurnsAction(
  actionFacts("text restore"),
  {
    input: z.strictObject({
      /** The page's original path. */
      path: z.string(),
      id: z.string(),
      /** The page's text when the edits started, without a BOM. */
      startText: z.string(),
      startBom: z.boolean(),
      blockEdits: z.array(PageEditSchema),
    }),
    output: TextRestoredSchema,
  },
  async ({ path, id, startText, startBom, blockEdits }, context: TextRestoreContext) => {
    const { nestRoot, homePath, nestId, authority, sender, inTurn } = context;
    const start = { startText, startBom, edits: blockEdits };
    const request = { ...start, revision: textRevision(startText, startBom) };

    // If the page still exists in this Nest or another one, merge the edits there.
    // Creating a second file would give two files the same ID.
    const found = await inTurn({ kind: "together" }, async () => {
      const page = await context.findPage(path, id);
      return page && saveText(context, page, request);
    });
    if (found) return found;

    // Restoring from this Nest's trash preserves the page's ID, folder, and pictures.
    // If another item has taken its name, keep both items side by side.
    const trashed = await findTrashedForId(homePath, id, { nestId });
    if (trashed && "trash" in trashed) {
      const { entryId } = trashed.trash;
      const { restoreTrashed = restoreFromTrash } = context;
      // Keep the restore and save in one turn so the page can't move between them.
      return inTurn({ kind: "alone", paths: () => [] }, async (): Promise<TextRestored> => {
        const back = await restoreTrashed(nestRoot, entryId, {
          authority,
          sender,
          ifTaken: "keep-both",
        });
        const place = { path: back.path, beside: back.beside };
        const saved = await saveText(context, { nestRoot, path: back.path }, request);
        if (saved.status !== "saved") return { ...saved, restored: place };
        const { revision, change, retake } = saved;
        return { status: "restored", ...place, revision, change, retake };
      });
    }

    return inTurn({ kind: "together" }, async (): Promise<TextRestored> => {
      // Rebuild the page from the editor's text. Use the original name even if the folder moved.
      const folder = currentPath(context, posix.dirname(path));
      const outcome = await restorePageFile(
        nestRoot,
        posix.join(folder, posix.basename(path)),
        start,
        await markdownOptions(context),
      );
      if (outcome.status !== "restored") return outcome;
      const { status, path: at, beside, revision, change, retake } = outcome;
      // In a Git repository, only Nido's records hold the page's ID. Ask the catalog to
      // assign the old ID to the new file. Even if the catalog is busy, the file is already
      // on disk. Reporting a failed restore would make the editor create a second copy.
      const { refreshCatalog = refreshNestCatalog } = context;
      try {
        await refreshCatalog(nestRoot, {
          source: "nido-operation",
          intents: [{ type: "restore", id, path: at }],
        });
      } catch (error) {
        context.onIdNotKept?.(error, at);
      }
      return { status, path: at, beside, revision, change, retake };
    });
  },
);
