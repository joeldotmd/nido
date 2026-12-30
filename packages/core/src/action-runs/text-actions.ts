import { z } from "zod";
import {
  savePageFile,
  type PageFileSaveOutcome,
  type PageFileSaveRequest,
} from "../content/page-edit/page-file-save.js";
import type { MergePageEditsOptions } from "../content/page-merge/merge-page-edits.js";
import { currentPath, type NestActionContext, type WritingContext } from "./context.js";
import { actionFacts } from "./define-action.js";
import { defineWritingAction } from "./define-writing-action.js";
import {
  EditsRefusedSchema,
  KeptBeforeSchema,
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
