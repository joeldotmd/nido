import { createHash } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { readRecordText } from "../filesystem/regular-file.js";
import { ensureOwnText } from "./own-access.js";
import type { VersionHistorySettings } from "./version-history-settings.js";
import { nestHistoryPaths } from "./versioning-paths.js";

const HistoryStateSchema = z.object({
  schema: z.literal("nido.history-state.v1"),
  /**
   * How far the activity log was read when the last save started. Null when the next save has to
   * look at the whole Nest.
   */
  log: z.object({ offset: z.number().int().min(0), objectKey: z.string().nullable() }).nullable(),
  /** The settings the last whole save followed, as `saveRulesMark` gives them. */
  rules: z.string(),
  lastWholeSaveAt: z.string().datetime({ offset: true }),
  /** The Nest paths of the repositories inside the Nest. */
  repositories: z.array(z.string()),
  /** Nest paths that the last save couldn't read. The log won't mention them again. */
  unread: z.array(z.string()).default([]),
  /** When the histories were last packed and cleaned. They count from the first whole save. */
  packedAt: z.string().datetime({ offset: true }).nullable().default(null),
  cleanedAt: z.string().datetime({ offset: true }).nullable().default(null),
  /** When the monitor saw that version history was turned on or off, the oldest first. */
  turns: z
    .array(z.object({ to: z.enum(["on", "off"]), at: z.string().datetime({ offset: true }) }))
    .default([]),
});

/** What the monitor remembers between two saves of a Nest. */
export type HistoryState = Omit<z.infer<typeof HistoryStateSchema>, "schema">;

const statePath = (homePath: string, nestId: string) =>
  join(nestHistoryPaths(homePath, nestId).lock.stateDir, "state.json");

/** Null when there's none or it can't be used. A whole save then makes a new one. */
export async function readHistoryState(
  homePath: string,
  nestId: string,
): Promise<HistoryState | null> {
  try {
    const text = await readRecordText(nodeFileSystem, statePath(homePath, nestId));
    return text === null ? null : (HistoryStateSchema.safeParse(JSON.parse(text)).data ?? null);
  } catch {
    return null;
  }
}

/** Call it only after a save, which makes the folder. */
export async function writeHistoryState(
  homePath: string,
  nestId: string,
  state: HistoryState,
): Promise<void> {
  const record = { schema: "nido.history-state.v1", ...state };
  await ensureOwnText(statePath(homePath, nestId), `${JSON.stringify(record, null, 2)}\n`);
}

/** Changes when a setting does that decides which files a version contains. */
export function saveRulesMark(settings: VersionHistorySettings): string {
  const rules = [
    settings.sizeLimitBytes,
    settings.excludePatterns,
    settings.excludeGitIgnored,
    settings.deviceOnlyFolders,
    settings.brainFolders,
    [...settings.repositories].sort(([a], [b]) => (a < b ? -1 : 1)),
  ];
  return createHash("sha256").update(JSON.stringify(rules)).digest("hex");
}
