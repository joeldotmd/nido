/** How the versions of a Nest are doing, in a file that every account can read. */
import { join } from "node:path";
import { z } from "zod";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { readRecordText } from "../filesystem/regular-file.js";
import { isValidUuidv7 } from "../utils/id.js";
import { ensureOwnFolder, ensureOwnText, READABLE_FOLDER } from "./own-access.js";
import { VersioningError, versioningFailure } from "./versioning-errors.js";
import { versioningRoot } from "./versioning-paths.js";

const TimeSchema = z.string().datetime({ offset: true });
const CodeSchema = z.object({ code: z.string() });
const CountSchema = z.number().int().min(0);
const BytesSchema = CountSchema;

const HistoryStatusSchema = z.object({
  schema: z.literal("nido.history-status.v1"),
  nestId: z.string().refine(isValidUuidv7),
  updatedAt: TimeSchema,
  state: z.enum(["saved", "unsaved", "saving", "paused"]),
  /** When a save last finished, also when nothing had changed. */
  lastSavedAt: TimeSchema.nullable(),
  /** When the first change happened that no version has yet. */
  unsavedSince: TimeSchema.nullable(),
  /** Null when nothing waits, and while a save runs or waits for a big change to end. */
  nextSaveAt: TimeSchema.nullable(),
  /** The size of both histories when a version was last written. Null until it was counted. */
  sizeBytes: BytesSchema.nullable().default(null),
  /** How far the first version is. Null when none is being saved, or before its files are counted. */
  firstVersion: z
    .object({
      files: CountSchema,
      totalFiles: CountSchema,
      bytes: BytesSchema,
      totalBytes: BytesSchema,
    })
    .nullable()
    .default(null),
  /** Pages that a `.gitignore` left out of the last save that looked at the whole Nest. */
  excludedPages: CountSchema.default(0),
  /** Repositories inside the Nest whose files that save left to their own Git. */
  repositories: CountSchema.default(0),
  /** Why nothing is saved. `historyPauseText` has the text for users. */
  pause: CodeSchema.nullable(),
  /**
   * What else to tell users. `historyNoticeText` has the texts. `place` says where a damaged history
   * was moved to, inside `.nido/versioning/` and with `/`. `history-large` has the size and the
   * limit it's over. `no-room-to-pack` has how much must be free and how much was.
   */
  notices: z.array(
    CodeSchema.extend({
      place: z.string().optional(),
      sizeBytes: BytesSchema.optional(),
      limitBytes: BytesSchema.optional(),
      neededBytes: BytesSchema.optional(),
      freeBytes: BytesSchema.optional(),
    }),
  ),
});

/** Never put the name of a Nest's file or folder in it: some readers can't open the Nest. */
export type HistoryStatus = z.infer<typeof HistoryStatusSchema>;

function statusPath(homePath: string, nestId: string): string {
  if (!isValidUuidv7(nestId)) throw new VersioningError("nest-invalid", { detail: nestId });
  return join(versioningRoot(homePath), "status", `${nestId}.json`);
}

/** Null when there's none or it can't be read. */
export async function readHistoryStatus(
  homePath: string,
  nestId: string,
): Promise<HistoryStatus | null> {
  const path = statusPath(homePath, nestId);
  try {
    const text = await readRecordText(nodeFileSystem, path);
    return text === null ? null : (HistoryStatusSchema.safeParse(JSON.parse(text)).data ?? null);
  } catch {
    return null;
  }
}

/** Only the monitor that holds `writer.lock` writes it. Readers see the old or the new file. */
export async function writeHistoryStatus(
  homePath: string,
  status: Omit<HistoryStatus, "schema">,
): Promise<void> {
  const path = statusPath(homePath, status.nestId);
  const record: HistoryStatus = { schema: "nido.history-status.v1", ...status };
  try {
    await ensureOwnFolder(join(versioningRoot(homePath), "status"), READABLE_FOLDER);
    await ensureOwnText(path, `${JSON.stringify(record, null, 2)}\n`);
  } catch (error) {
    throw versioningFailure(error, versioningRoot(homePath));
  }
}
