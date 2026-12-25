import { appendFile, lstat, readdir, readFile, rename, rm } from "node:fs/promises";
import { basename, join, posix, relative, sep } from "node:path";
import { z } from "zod";
import { isNidoTempName } from "../filesystem/nest-exclusions.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { createId } from "../utils/id.js";
import { ensureManagedDirectory } from "./catalog-state.js";
import { resolveSafeContentMutationTarget } from "./mutation-safety.js";

/**
 * Each upload removes its own journal on completion. Interrupted uploads leave theirs for the
 * sweep.
 */
export const UPLOAD_JOURNALS_RELATIVE_DIR = posix.join(".nido", "transactions", "uploads");

/** How old a stopped upload's journal must be before its leftovers are removed: a day. */
export const UPLOAD_LEFTOVER_AGE_MS = 24 * 60 * 60 * 1000;

const journalLineSchema = z.object({
  /**
   * `staged`: an uploaded item arriving. Only older uploads wrote the rest, which the sweep still
   * reads. `replaced`: an old item Replace moved aside. `placed`: the new item took its place, so
   * the old one is garbage.
   */
  kind: z.enum(["staged", "replaced", "placed"]),
  /** The temp item, Nest-relative. */
  temp: z.string(),
  /** Where the item belongs, Nest-relative. */
  place: z.string(),
});

type JournalLine = z.infer<typeof journalLineSchema>;

/** One upload's journal. Each temp item is noted before it's made. */
export class UploadJournal {
  private readonly lines: JournalLine[] = [];
  private path: string | null = null;

  constructor(private readonly nestRoot: string) {}

  /** The journal's file, absolute, once the first temp item is noted. */
  get file(): string | null {
    return this.path;
  }

  /** Notes a temp item, both paths absolute, before it's made. */
  async note(kind: JournalLine["kind"], temp: string, place: string): Promise<void> {
    if (this.path === null) {
      const folder = await ensureManagedDirectory(
        nodeFileSystem,
        this.nestRoot,
        UPLOAD_JOURNALS_RELATIVE_DIR,
      );
      this.path = join(folder, `${createId()}.jsonl`);
    }
    const line = { kind, temp: this.nestPath(temp), place: this.nestPath(place) };
    this.lines.push(line);
    await appendFile(this.path, `${JSON.stringify(line)}\n`, { flag: "a" });
  }

  /** Removes the journal once none of its temp items is left. */
  async close(): Promise<void> {
    if (this.path === null) return;
    for (const line of this.lines) {
      if (await exists(join(this.nestRoot, line.temp))) return;
    }
    await rm(this.path, { force: true });
  }

  private nestPath(absolutePath: string): string {
    return relative(this.nestRoot, absolutePath).split(sep).join("/");
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

/** What the sweep did, Nest-relative. */
export type UploadSweepResult = {
  /** Old items a Replace moved aside and never finished, put back where they were. */
  restored: { from: string; to: string }[];
  /** Temp items of uploads that stopped more than a day ago. */
  removed: string[];
  /**
   * Old items that can't go back because something else has their place now. They stay hidden and
   * are never removed.
   */
  kept: { temp: string; place: string }[];
};

/**
 * A journal's temp path is trusted only when it's a Nido temp name inside the Nest, reached
 * through no symlink. Anything else returns null and is never touched.
 */
async function safeTemp(nestRoot: string, path: string): Promise<string | null> {
  if (!isNidoTempName(basename(path))) return null;
  return safePath(nestRoot, path);
}

async function safePath(nestRoot: string, path: string): Promise<string | null> {
  try {
    return (await resolveSafeContentMutationTarget(nodeFileSystem, nestRoot, path)).absolutePath;
  } catch {
    return null;
  }
}

function readLines(text: string): JournalLine[] {
  const lines: JournalLine[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const parsed = journalLineSchema.safeParse(JSON.parse(line));
      // A line cut short by a crash is skipped.
      if (parsed.success) lines.push(parsed.data);
    } catch {
      continue;
    }
  }
  return lines;
}

/**
 * Put back an old item whose Replace never finished when its place is free, at any age. Otherwise
 * keep it and its journal for good. Once a journal is older than the limit (a day by default),
 * remove the upload's other temp items and then the journal. Only Nido temp names are ever removed.
 */
export async function sweepUploadLeftovers(
  nestRoot: string,
  options: { now?: () => Date; maxAgeMs?: number } = {},
): Promise<UploadSweepResult> {
  const now = (options.now ?? (() => new Date()))().getTime();
  const maxAgeMs = options.maxAgeMs ?? UPLOAD_LEFTOVER_AGE_MS;
  const result: UploadSweepResult = { restored: [], removed: [], kept: [] };
  const folder = join(nestRoot, UPLOAD_JOURNALS_RELATIVE_DIR);
  if ((await nodeFileSystem.stat(folder))?.kind !== "directory") return result;
  if ((await safePath(nestRoot, ".")) === null) return result;

  for (const name of (await readdir(folder)).sort()) {
    if (!name.endsWith(".jsonl")) continue;
    const journal = join(folder, name);
    const stats = await lstat(journal);
    if (!stats.isFile()) continue;
    const lines = readLines(await readFile(journal, "utf8"));
    const placed = new Set(lines.filter((line) => line.kind === "placed").map((line) => line.temp));
    // Old items whose Replace never finished: theirs to keep, whatever happens to them.
    const unfinished = new Set<string>();

    for (const line of lines) {
      if (line.kind !== "replaced" || placed.has(line.temp)) continue;
      unfinished.add(line.temp);
      const temp = await safeTemp(nestRoot, line.temp);
      const place = await safePath(nestRoot, line.place);
      if (temp === null || !(await exists(temp))) continue;
      const moved =
        place !== null &&
        !(await exists(place)) &&
        (await rename(temp, place).then(
          () => true,
          () => false,
        ));
      if (moved) result.restored.push({ from: line.temp, to: line.place });
      else result.kept.push({ temp: line.temp, place: line.place });
    }

    if (now - stats.mtimeMs < maxAgeMs) continue;
    let left = result.kept.some((item) => unfinished.has(item.temp));
    for (const line of lines) {
      if (line.kind === "placed" || unfinished.has(line.temp)) continue;
      const temp = await safeTemp(nestRoot, line.temp);
      if (temp === null || !(await exists(temp))) continue;
      const removed = await rm(temp, { recursive: true, force: true }).then(
        () => true,
        () => false,
      );
      if (removed) result.removed.push(line.temp);
      else left = true;
    }
    if (!left) await rm(journal, { force: true });
  }
  return result;
}

/**
 * The places, Nest-relative, where uploads that may still be running put their items: every place
 * in a journal written in the last day. `own` is the caller's journal (an absolute path) and is
 * skipped. An older journal belongs to an upload that stopped.
 */
export async function uploadPlacesInUse(
  nestRoot: string,
  now: Date,
  own: string | null = null,
): Promise<string[]> {
  const folder = join(nestRoot, UPLOAD_JOURNALS_RELATIVE_DIR);
  if ((await nodeFileSystem.stat(folder))?.kind !== "directory") return [];
  const places: string[] = [];
  for (const name of await readdir(folder)) {
    if (!name.endsWith(".jsonl")) continue;
    const journal = join(folder, name);
    if (journal === own) continue;
    const stats = await lstat(journal).catch(() => null);
    if (!stats?.isFile() || now.getTime() - stats.mtimeMs >= UPLOAD_LEFTOVER_AGE_MS) continue;
    const text = await readFile(journal, "utf8").catch(() => "");
    for (const line of readLines(text)) places.push(line.place);
  }
  return places;
}
