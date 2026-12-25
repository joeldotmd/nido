import { dirname, resolve } from "node:path";
import type { DUPLICATE_NAMES_VALUES } from "../settings/setting-choices.js";
import type { ContentTransferOperation } from "./transfer-types.js";

/** The Duplicate names setting, `files.duplicateNames`: ask every time, keep both, or replace. */
export type DuplicateNames = (typeof DUPLICATE_NAMES_VALUES)[number];

/**
 * Explicit choices override the setting. Replace trashes the existing item. Ask returns undefined
 * so the client can prompt before proceeding.
 */
export function ifNameTaken<Choice extends string>(
  choice: Choice | undefined,
  duplicateNames: DuplicateNames,
): Choice | Exclude<DuplicateNames, "ask"> | undefined {
  if (choice !== undefined) return choice;
  return duplicateNames === "ask" ? undefined : duplicateNames;
}

/**
 * A move that stays in its folder is a rename. The person typed that name, so a taken one is
 * refused whatever the setting says, unless the call names its choice.
 */
export function transferIfNameTaken<Choice extends string>(
  operation: ContentTransferOperation,
  sourcePath: string,
  targetPath: string,
  choice: Choice | undefined,
  duplicateNames: DuplicateNames,
): Choice | Exclude<DuplicateNames, "ask"> | undefined {
  const rename =
    operation === "move" && dirname(resolve(sourcePath)) === dirname(resolve(targetPath));
  return ifNameTaken(choice, rename ? "ask" : duplicateNames);
}
