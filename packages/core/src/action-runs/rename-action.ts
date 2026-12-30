import { readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { z } from "zod";
import type { ChangeSender } from "../content/change-sender.js";
import { freeRenameName, nameFromTitle } from "../content/page-names.js";
import { renamePage, type PageRenameResult } from "../content/page-rename.js";
import type { TransferAuthority } from "../content/transfer-types.js";
import { currentPath, type NestActionContext, type WritingContext } from "./context.js";
import { actionFacts } from "./define-action.js";
import { defineWritingAction } from "./define-writing-action.js";

type RenameContext = NestActionContext &
  WritingContext<PageRenameResult> & {
    /** The undo record stores the authority and, if provided, the sender. */
    authority: TransferAuthority;
    sender?: ChangeSender;
    /** Tests can supply a function that pauses the rename. */
    rename?: typeof renamePage;
  };

/** If the parent folder can’t be read, return an empty list and let the rename report the error. */
function namesIn(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

/**
 * An upload to the current folder or its destination can interrupt the rename.
 * If the name is taken, use the same numbered destination as `renamePage` so uploads
 * to the existing folder can continue.
 */
function renamePaths(path: string, title: string, { nestRoot, naming }: RenameContext): string[] {
  const name = nameFromTitle(title.trim(), naming);
  if (name === null) return [path];
  const parent = posix.dirname(path);
  const names = namesIn(join(nestRoot, parent));
  const free = freeRenameName(name, posix.basename(path), names, naming);
  return free === null ? [path] : [path, posix.join(parent, free)];
}

/** Paths are relative to the Nest, not `folder`. */
export const renameAction = defineWritingAction(
  actionFacts("rename"),
  {
    input: z.strictObject({
      /** The page's folder. */
      path: z.string(),
      /** The new page title determines the proposed folder name. */
      title: z.string(),
    }),
    output: z.strictObject({
      path: z.string(),
      changeId: z.string(),
      moved: z.boolean(),
    }) satisfies z.ZodType<PageRenameResult>,
  },
  async ({ path, title }, context: RenameContext) => {
    const { nestRoot, naming, authority, sender, rename = renamePage } = context;
    return rename(nestRoot, currentPath(context, path), title, { authority, sender, naming });
  },
  ({ path, title }, context) => renamePaths(currentPath(context, path), title, context),
);
