/**
 * Which big changes, such as moves, run in a Nest now or ran during a save. A save uses it so a
 * version never holds half of one.
 */
import { readdir } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { listRunningNestTurns } from "../content/nest-turns.js";
import { listUnfinishedTransfers } from "../content/transfer.js";
import { auditSource, peekTransferTransaction } from "../content/transfer-state.js";
import { requireTransferFs } from "../content/transfer-filesystem.js";
import type { TransferTransaction } from "../content/transfer-types.js";
import { isMissingPathError } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { readRecordText } from "../filesystem/regular-file.js";
import { isValidUuidv7 } from "../utils/id.js";

export type RunningChange = {
  /** The ID of the change's record, or of its Nest turn. One change can have both. */
  id: string;
  /** Nest paths it changes, each with everything inside. Null when it doesn't say. */
  paths: readonly string[] | null;
};

/** The folders in `.nido/audit/` with a record for each big change. Single writes have none here. */
const RECORD_KINDS = [
  "transfers",
  "uploads",
  "trash",
  "deletes",
  "restores",
  "retitles",
  "undos",
] as const;
const UNFINISHED = "unfinished";

const PathSchema = z.object({ path: z.string() });
const EditedFileSchema = PathSchema.extend({ nest: z.enum(["same", "other"]) });

/** Only the paths of a change's record, whatever its kind. A path in another Nest isn't listed. */
const ChangeRecordPathsSchema = z.object({
  path: z.string().optional(),
  sourcePath: z.string().optional(),
  targetPath: z.string().optional(),
  source: z.object({ relation: z.string().optional(), path: z.string().optional() }).optional(),
  links: z.object({ edited: z.array(EditedFileSchema).default([]) }).optional(),
  added: z.array(PathSchema).default([]),
  replaced: z.array(PathSchema).default([]),
  steps: z
    .array(
      z.object({
        path: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
      }),
    )
    .default([]),
});

/** The big changes that run in the Nest now. A change that stopped partway isn't running. */
export async function listRunningChanges(nestRoot: string): Promise<RunningChange[]> {
  // Turns first: a move that starts in between then shows by its own record.
  const running: RunningChange[] = await listRunningNestTurns(nestRoot);
  for (const { id, running: isRunning } of (await listUnfinishedTransfers(nestRoot)).transfers) {
    if (isRunning) running.push({ id, paths: await pathsOf(nestRoot, id, "transfers") });
  }
  return running.map(({ id, paths }) => ({ id, paths: knownPaths(paths ?? []) }));
}

/** Names every change that left a record in the Nest, and every move that hasn't finished. */
export async function listChangeRecords(nestRoot: string): Promise<Set<string>> {
  const folders = [
    ...RECORD_KINDS.map((kind) => ({ kind, folder: join(nestRoot, ".nido", "audit", kind) })),
    { kind: UNFINISHED, folder: join(nestRoot, ".nido", "transactions", "transfers") },
  ];
  const found = new Set<string>();
  for (const { kind, folder } of folders) {
    const names = await readdir(folder).catch((error: unknown) => {
      if (isMissingPathError(error)) return [];
      throw error;
    });
    for (const name of names) {
      const id = name.replace(/\.json$/u, "");
      if (id !== name && isValidUuidv7(id)) found.add(`${kind}/${id}`);
    }
  }
  return found;
}

/**
 * The changes that run now, and those that started or finished since `before`, which
 * `listChangeRecords` gave.
 */
export async function listChangesSince(
  nestRoot: string,
  before: ReadonlySet<string>,
): Promise<RunningChange[]> {
  // In this order, a change that finishes in between has its record by the second step.
  const changes = await listRunningChanges(nestRoot);
  const after = await listChangeRecords(nestRoot);
  // A recovery takes the move's file away and keeps the name of its record.
  const ended = [...before].filter((name) => name.startsWith(UNFINISHED) && !after.has(name));
  for (const name of [...ended, ...[...after].filter((one) => !before.has(one))]) {
    const [kind = "", id = ""] = name.split("/");
    const paths = await pathsOf(nestRoot, id, kind === UNFINISHED ? "transfers" : kind);
    changes.push({ id, paths: knownPaths(paths) });
  }
  return mergeChanges(changes);
}

/** One entry for each ID, with all the paths that are known for it. */
export function mergeChanges(changes: readonly RunningChange[]): RunningChange[] {
  return [...Map.groupBy(changes, ({ id }) => id)].map(([id, same]) => ({
    id,
    paths: knownPaths(same.flatMap(({ paths }) => paths ?? [])),
  }));
}

/** Paths from the move that hasn't finished, if there is one, and from the change's record. */
async function pathsOf(nestRoot: string, id: string, kind: string): Promise<string[]> {
  const fs = nodeFileSystem;
  requireTransferFs(fs);
  const move =
    kind === "transfers" ? await peekTransferTransaction(fs, nestRoot, id).catch(() => null) : null;
  return [...(move ? movePaths(move) : []), ...(await recordPaths(nestRoot, id, kind))];
}

function movePaths(move: TransferTransaction): string[] {
  const root = resolve(move.nestRootPath);
  const source = auditSource(move);
  const target = resolvePathWithinRoot(move.targetRootPath, move.targetPath).absolutePath;
  const edited = move.linkFiles.filter((file) => resolve(file.editNestRootPath) === root);
  return [
    ...(source.scope === "nest" && source.relation === "same" ? [source.path] : []),
    relative(root, target).split(sep).join("/"),
    ...edited.map((file) => file.editPath),
  ];
}

/** Nothing when the record is missing or can't be read. */
async function recordPaths(nestRoot: string, id: string, kind: string): Promise<string[]> {
  const file = join(nestRoot, ".nido", "audit", kind, `${id}.json`);
  try {
    const text = await readRecordText(nodeFileSystem, file);
    if (text === null) return [];
    const record = ChangeRecordPathsSchema.parse(JSON.parse(text));
    const listed = [
      record.path,
      record.sourcePath,
      record.targetPath,
      record.source?.relation === "same" ? record.source.path : undefined,
      ...(record.links?.edited ?? []).filter(({ nest }) => nest === "same").map(({ path }) => path),
      ...[...record.added, ...record.replaced].map(({ path }) => path),
      ...record.steps.flatMap(({ path, from, to }) => [path, from, to]),
    ];
    return listed.filter((path) => path !== undefined);
  } catch {
    return [];
  }
}

/** Null when there are none, or when one is the whole Nest, which says nothing useful. */
function knownPaths(paths: readonly string[]): string[] | null {
  const unique = [...new Set(paths)];
  return unique.length === 0 || unique.some((path) => path === "" || path === ".") ? null : unique;
}
