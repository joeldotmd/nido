/**
 * Which big changes, such as moves, run in a Nest now or ran during a save. A save uses it so a
 * version never holds half of one.
 */
import { join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { loadRegisteredNests } from "../content/catalog-home.js";
import { isChangeRunning } from "../content/change-runner.js";
import { listRunningNestTurns } from "../content/nest-turns.js";
import { listUnfinishedTransfers } from "../content/transfer.js";
import { auditSource, peekTransferTransaction } from "../content/transfer-state.js";
import { requireTransferFs } from "../content/transfer-filesystem.js";
import { RetitleRecordSchema } from "../content/page-retitle.js";
import { TransferSourceRecordSchema, type TransferTransaction } from "../content/transfer-types.js";
import { DeleteRecordSchema, TrashAuditRecordSchema } from "../content/trash-types.js";
import {
  UndoJournalSchema,
  UNDO_TRANSACTIONS_RELATIVE_DIR,
  type UndoJournal,
} from "../content/undo/undo-types.js";
import { isMissingPathError } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { readRecordText } from "../filesystem/regular-file.js";
import { isValidUuidv7 } from "../utils/id.js";
import { limiter } from "../utils/limiter.js";

export type RunningChange = {
  /** The ID of the change's record, or of its Nest turn. One change can have both. */
  id: string;
  /** Nest paths it changes, each with everything inside. Null when it doesn't say. */
  paths: readonly string[] | null;
};

/** Where to look for undos that were started in another Nest. */
export type NestInHome = { homePath: string; nestId: string };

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

/** The audit records that name their runner while the change goes on, by kind. */
const RUNNER_RECORDS = [
  // Only the source Nest's side of a move. The other side has a transaction.
  { kind: "transfers", schema: TransferSourceRecordSchema },
  { kind: "deletes", schema: DeleteRecordSchema },
  { kind: "retitles", schema: RetitleRecordSchema },
  { kind: "trash", schema: TrashAuditRecordSchema },
] as const;
const RECORD_CONCURRENCY = 64;

/**
 * The records of each Nest that can't be running anymore, by kind and ID. A Nest keeps thousands
 * of old records, so each is opened only once in this process.
 */
const settledRecords = new Map<string, ReadonlySet<string>>();

/** How long a check waits for the journals of another Nest. */
const OTHER_NEST_LIMIT_MS = 1000;
/**
 * Nests whose journals are still being read after that, for example on a drive that's gone. They're
 * skipped until that read ends, so checks don't wait again and stuck reads don't pile up.
 */
const silentNests = new Set<string>();

const PathSchema = z.object({ path: z.string() });
const StepSchema = z.object({
  path: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  /** Only the steps of an undo between two Nests name them. */
  nestId: z.string().optional(),
  fromNestId: z.string().optional(),
  toNestId: z.string().optional(),
});
const EditedFileSchema = PathSchema.extend({ nest: z.enum(["same", "other"]) });

/** Only the paths of a change's record, whatever its kind. `pathsIn` drops those of another Nest. */
const ChangeRecordPathsSchema = z.object({
  path: z.string().optional(),
  sourcePath: z.string().optional(),
  targetPath: z.string().optional(),
  source: z.object({ relation: z.string().optional(), path: z.string().optional() }).optional(),
  links: z.object({ edited: z.array(EditedFileSchema).default([]) }).optional(),
  added: z.array(PathSchema).default([]),
  replaced: z.array(PathSchema).default([]),
  steps: z.array(StepSchema).default([]),
  /** What an undo that still runs will do. */
  actions: z.array(StepSchema).default([]),
});

/** The big changes that run in the Nest now. A change that stopped partway isn't running. */
export async function listRunningChanges(
  nestRoot: string,
  home: NestInHome,
): Promise<RunningChange[]> {
  // Turns first: a move that starts in between then shows by its own record.
  const running: RunningChange[] = await listRunningNestTurns(nestRoot);
  for (const { id, running: isRunning } of (await listUnfinishedTransfers(nestRoot)).transfers) {
    if (isRunning) running.push({ id, paths: await pathsOf(nestRoot, id, "transfers") });
  }
  running.push(
    ...(await listRunningRecords(nestRoot)),
    ...(await listRunningUndos(nestRoot, home)),
  );
  return running.map(({ id, paths }) => ({ id, paths: knownPaths(paths ?? []) }));
}

async function listRunningRecords(nestRoot: string): Promise<RunningChange[]> {
  const running: RunningChange[] = [];
  const known = settledRecords.get(resolve(nestRoot));
  const settled = new Set<string>();
  const run = limiter(RECORD_CONCURRENCY);
  const check = async (
    kind: string,
    schema: (typeof RUNNER_RECORDS)[number]["schema"],
    id: string,
  ) => {
    const json = await readJson(recordFile(nestRoot, kind, id));
    if (json === undefined) return;
    const { data } = schema.safeParse(json);
    if (data?.id === id && (await isChangeRunning(data))) {
      running.push({ id, paths: pathsIn(json) });
    } else if (
      // Recovery runs a stopped move again, under the same record.
      data?.schema !== "nido.transfer-source-audit.v1" ||
      data.outcome !== "interrupted"
    ) {
      settled.add(`${kind}/${id}`);
    }
  };
  for (const { kind, schema } of RUNNER_RECORDS) {
    const ids = await recordIds(join(nestRoot, ".nido", "audit", kind));
    await Promise.all(
      ids.map((id) => {
        if (!known?.has(`${kind}/${id}`)) return run(() => check(kind, schema, id));
        settled.add(`${kind}/${id}`);
      }),
    );
  }
  settledRecords.set(resolve(nestRoot), settled);
  return running;
}

/** An undo between two Nests has its journal only in the one where it was started. */
async function listRunningUndos(nestRoot: string, home: NestInHome): Promise<RunningChange[]> {
  const elsewhere = await journalsElsewhere(home);
  const running: RunningChange[] = [];
  for (const data of [...(await readJournals(nestRoot)), ...elsewhere]) {
    const { id } = data;
    if (!(await isChangeRunning(data))) continue;
    const paths = pathsIn(data, home.nestId);
    // Its moves also changed links in other files, which only their own records name.
    for (const step of data.done) {
      if (step.action === "move") paths.push(...(await pathsOf(nestRoot, step.id, "transfers")));
    }
    running.push({ id, paths });
  }
  return running;
}

/** The journals in the Home's other Nests that name this one. A Nest that can't be read has none. */
async function journalsElsewhere({ homePath, nestId }: NestInHome): Promise<UndoJournal[]> {
  const nests = await loadRegisteredNests(homePath).catch(() => []);
  const found = await Promise.all(
    nests.map(async ({ id, rootPath }) => {
      if (id === nestId || silentNests.has(rootPath)) return [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const reading = readJournals(rootPath)
        .catch(() => [])
        .finally(() => {
          clearTimeout(timer);
          silentNests.delete(rootPath);
        });
      const limit = new Promise<UndoJournal[]>((resolve) => {
        timer = setTimeout(() => {
          silentNests.add(rootPath);
          resolve([]);
        }, OTHER_NEST_LIMIT_MS);
      });
      return Promise.race([reading, limit]);
    }),
  );
  return found.flat().filter(({ nests }) => nests?.other.id === nestId);
}

/** A journal is removed when its undo ends, so there are few. */
async function readJournals(nestRoot: string): Promise<UndoJournal[]> {
  const folder = join(nestRoot, ...UNDO_TRANSACTIONS_RELATIVE_DIR.split("/"));
  const journals: UndoJournal[] = [];
  for (const id of await recordIds(folder)) {
    const { data } = UndoJournalSchema.safeParse(await readJson(join(folder, `${id}.json`)));
    if (data?.id === id) journals.push(data);
  }
  return journals;
}

/** Names every change that left a record in the Nest, and every move that hasn't finished. */
export async function listChangeRecords(nestRoot: string): Promise<Set<string>> {
  const folders = [
    ...RECORD_KINDS.map((kind) => ({ kind, folder: join(nestRoot, ".nido", "audit", kind) })),
    { kind: UNFINISHED, folder: join(nestRoot, ".nido", "transactions", "transfers") },
  ];
  const found = new Set<string>();
  for (const { kind, folder } of folders) {
    for (const id of await recordIds(folder)) found.add(`${kind}/${id}`);
  }
  return found;
}

/** The IDs of the records in a folder. None when it doesn't exist. */
async function recordIds(folder: string): Promise<string[]> {
  const names = await nodeFileSystem.readdir(folder).catch((error: unknown) => {
    if (isMissingPathError(error)) return [];
    throw error;
  });
  return names
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -".json".length))
    .filter(isValidUuidv7);
}

/**
 * The changes that run now, and those that started or finished since `before`, which
 * `listChangeRecords` gave.
 */
export async function listChangesSince(
  nestRoot: string,
  home: NestInHome,
  before: ReadonlySet<string>,
): Promise<RunningChange[]> {
  // In this order, a change that finishes in between has its record by the second step.
  const changes = await listRunningChanges(nestRoot, home);
  const after = await listChangeRecords(nestRoot);
  // A recovery takes the move's file away and keeps the name of its record.
  const ended = [...before].filter((name) => name.startsWith(UNFINISHED) && !after.has(name));
  for (const name of [...ended, ...[...after].filter((one) => !before.has(one))]) {
    const [kind = "", id = ""] = name.split("/");
    const paths = await pathsOf(
      nestRoot,
      id,
      kind === UNFINISHED ? "transfers" : kind,
      home.nestId,
    );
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
async function pathsOf(
  nestRoot: string,
  id: string,
  kind: string,
  nestId?: string,
): Promise<string[]> {
  const fs = nodeFileSystem;
  requireTransferFs(fs);
  const move =
    kind === "transfers" ? await peekTransferTransaction(fs, nestRoot, id).catch(() => null) : null;
  return [
    ...(move ? movePaths(move) : []),
    ...pathsIn(await readJson(recordFile(nestRoot, kind, id)), nestId),
  ];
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

const recordFile = (nestRoot: string, kind: string, id: string) =>
  join(nestRoot, ".nido", "audit", kind, `${id}.json`);

/** Undefined when nothing is there or it can't be read. */
async function readJson(file: string): Promise<unknown> {
  try {
    const text = await readRecordText(nodeFileSystem, file);
    return text === null ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The paths a record names in the Nest `nestId`. Nothing when it couldn't be read. */
function pathsIn(json: unknown, nestId?: string): string[] {
  const { data: record } = ChangeRecordPathsSchema.safeParse(json);
  if (!record) return [];
  const isHere = (id: string | undefined) => id === undefined || id === nestId;
  const listed = [
    record.path,
    record.sourcePath,
    record.targetPath,
    record.source?.relation === "same" ? record.source.path : undefined,
    ...(record.links?.edited ?? []).filter(({ nest }) => nest === "same").map(({ path }) => path),
    ...[...record.added, ...record.replaced].map(({ path }) => path),
    ...[...record.steps, ...record.actions].flatMap((step) => [
      isHere(step.nestId) ? step.path : undefined,
      isHere(step.fromNestId) ? step.from : undefined,
      isHere(step.toNestId) ? step.to : undefined,
    ]),
  ];
  return listed.filter((path) => path !== undefined);
}

/** Null when there are none, or when one is the whole Nest, which says nothing useful. */
function knownPaths(paths: readonly string[]): string[] | null {
  const unique = [...new Set(paths)];
  return unique.length === 0 || unique.some((path) => path === "" || path === ".") ? null : unique;
}
