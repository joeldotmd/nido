// Record title changes separately so they can be undone even when the folder stays in place.

import { RecordedSenderSchema, type ChangeSender } from "./change-sender.js";
import { join, posix } from "node:path";
import { z } from "zod";
import { writeTextAtomic } from "../filesystem/atomic-write.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { replaceFileText, ReplaceFileError } from "../filesystem/replace-file.js";
import { createId, isValidUuidv7 } from "../utils/id.js";
import { ensureManagedDirectory } from "./catalog-state.js";
import { resolveSafeContentMutationTarget } from "./mutation-safety.js";
import { readTitleAndName, withTitleAndName, type TitleAndName } from "./page-title-write.js";
import { TransferAuthoritySchema, type TransferAuthority } from "./transfer-types.js";

export const RETITLE_RECORDS_RELATIVE_DIR = posix.join(".nido", "audit", "retitles");

const IdSchema = z.string().refine(isValidUuidv7, "Expected UUIDv7");
const TitleAndNameSchema = z.object({ title: z.string().nullable(), name: z.string().nullable() });

/**
 * Store the previous and new title and folder name in `.nido/audit/retitles/<id>.json`. Never
 * include the page body.
 */
export const RetitleRecordSchema = z.object({
  schema: z.literal("nido.retitle-audit.v1"),
  id: IdSchema,
  principal: z.literal("local-owner"),
  authority: TransferAuthoritySchema,
  sender: RecordedSenderSchema,
  /** Folder path relative to the Nest when the title changed. */
  path: z.string().min(1),
  before: TitleAndNameSchema,
  after: TitleAndNameSchema,
  completedAt: z.string().datetime(),
});
export type RetitleRecord = z.infer<typeof RetitleRecordSchema>;

/** The file couldn't be read or safely edited, or it changed during the save. */
export class RetitleError extends Error {
  constructor(
    readonly code: "cant-edit" | "changed",
    message: string,
  ) {
    super(message);
    this.name = "RetitleError";
  }
}

/** Read the saved title and folder name at `path`. Return null if they can't be read. */
export async function readPageTitleAndName(
  nestRoot: string,
  path: string,
): Promise<TitleAndName | null> {
  const target = await resolveSafeContentMutationTarget(nodeFileSystem, nestRoot, path);
  const text = await nodeFileSystem
    .readText(join(target.absolutePath, "page.md"))
    .catch(() => null);
  return text === null ? null : readTitleAndName(text);
}

/**
 * Update only the saved title and folder name, then return the audit record. Throw `RetitleError`
 * if the edit is unsafe or the file changed during the save.
 */
export async function retitlePage(
  nestRoot: string,
  path: string,
  next: TitleAndName,
  options: { authority: TransferAuthority; sender?: ChangeSender; now?: () => Date },
): Promise<RetitleRecord> {
  const fs = nodeFileSystem;
  const target = await resolveSafeContentMutationTarget(fs, nestRoot, path);
  const file = join(target.absolutePath, "page.md");
  const cantEdit = () => new RetitleError("cant-edit", `Unable to change the title of \`${path}\``);
  let bytes: Uint8Array;
  let text: string;
  try {
    bytes = await fs.readBytes(file);
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw cantEdit();
  }
  const before = readTitleAndName(text);
  const written = withTitleAndName(text, next);
  if (before === null || written === null) throw cantEdit();
  try {
    await replaceFileText(fs, file, written, bytes);
  } catch (error) {
    if (error instanceof ReplaceFileError && error.code === "changed") {
      throw new RetitleError(
        "changed",
        `Unable to change the title of \`${path}\`: the page changed during the save. Try again`,
      );
    }
    if (error instanceof ReplaceFileError) throw cantEdit();
    throw error;
  }
  const record: RetitleRecord = {
    schema: "nido.retitle-audit.v1",
    id: createId(),
    principal: "local-owner",
    authority: options.authority,
    sender: options.sender ?? null,
    path: target.relativePath,
    before,
    after: next,
    completedAt: (options.now?.() ?? new Date()).toISOString(),
  };
  const folder = await ensureManagedDirectory(fs, nestRoot, RETITLE_RECORDS_RELATIVE_DIR);
  await writeTextAtomic(
    fs,
    join(folder, `${record.id}.json`),
    `${JSON.stringify(record, null, 2)}\n`,
  );
  return record;
}
