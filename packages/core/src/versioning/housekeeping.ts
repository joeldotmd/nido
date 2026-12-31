/** Keeps a Nest's histories small. It never removes a version. */
import { existsSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { withSignal, type GitRunner } from "../git/git-runner.js";
import { freeBytesAt } from "./disk-space.js";
import { withHistoryLock } from "./history-store.js";
import { ensureOwnFile, ensureOwnFolder, READABLE_FOLDER } from "./own-access.js";
import type { VersioningContext } from "./versioning-context.js";
import { versioningFailure } from "./versioning-errors.js";
import { nestHistoryPaths } from "./versioning-paths.js";

const DAY_MS = 24 * 60 * 60_000;
const CLEAN_INTERVAL_MS = 30 * DAY_MS;
/** Each packing gives leftovers a new date, so with a longer time they could stay forever. */
const LEFTOVER_AGE_MS = 60 * 60_000;
const LOOSE_MAX_BYTES = 100 * 1024 ** 2;
const LOOSE_MAX_OBJECTS = 2000;
/** Large histories can take long at low priority. A save or a stop cancels it anyway. */
const PACK_TIMEOUT_MS = 2 * 60 * 60_000;

/** Where a version is kept that the branch no longer leads to. */
const KEPT_VERSIONS = "refs/kept/";

/** One thread and little memory: nobody waits for it. */
const PACK_CONFIG = [
  "-c",
  "pack.threads=1",
  "-c",
  "pack.windowMemory=256m",
  "-c",
  "repack.writeBitmaps=false",
];

/** Both histories of a Nest together. Loose objects are the ones that aren't packed yet. */
export type HistorySize = { totalBytes: number; looseBytes: number; looseObjects: number };

/** `pack` packs new objects. `clean` packs everything and removes leftovers of canceled saves. */
export type HousekeepingKind = "pack" | "clean";

/** ISO times. Null when it isn't known yet. */
export type HousekeepingTimes = { packedAt: string | null; cleanedAt: string | null };

export type HousekeepingResult =
  | { status: "done" }
  /** A history has no room for it. `packed` says that a cleanup could at least pack new objects. */
  | { status: "no-room"; neededBytes: number; freeBytes: number; packed: boolean };

export function housekeepingDue(
  { looseBytes, looseObjects }: HistorySize,
  { packedAt, cleanedAt }: HousekeepingTimes,
  now: Date,
): HousekeepingKind | null {
  const isOver = (last: string | null, interval: number) => {
    if (last === null) return false;
    const age = now.getTime() - Date.parse(last);
    // The system time was changed when the last time is ahead of it.
    return age >= interval || age < 0;
  };
  if (isOver(cleanedAt, CLEAN_INTERVAL_MS)) return "clean";
  if (looseBytes > LOOSE_MAX_BYTES || looseObjects > LOOSE_MAX_OBJECTS) return "pack";
  return looseObjects > 0 && isOver(packedAt, DAY_MS) ? "pack" : null;
}

function historiesOf({ homePath }: VersioningContext, nestId: string): string[] {
  const { main, deviceOnly } = nestHistoryPaths(homePath, nestId);
  return [main.gitDir, deviceOnly.gitDir].filter((gitDir) => existsSync(gitDir));
}

/** Git can run programs that `config` names, so no other account may own it. */
export async function assertOwnHistory(gitDir: string): Promise<void> {
  await ensureOwnFolder(gitDir, READABLE_FOLDER);
  await ensureOwnFile(join(gitDir, "config"));
}

async function sizeOf(git: GitRunner, gitDir: string): Promise<HistorySize> {
  const { stdout } = await git.run(["count-objects", "-v"], { gitDir });
  const counts = new Map(
    [...stdout.toString("utf8").matchAll(/^([a-z-]+): (\d+)$/gmu)].map((match) => [
      match[1],
      Number(match[2]),
    ]),
  );
  const count = (name: string) => counts.get(name) ?? 0;
  // Git gives sizes in KiB.
  const looseBytes = count("size") * 1024;
  return {
    totalBytes: looseBytes + (count("size-pack") + count("size-garbage")) * 1024,
    looseBytes,
    looseObjects: count("count"),
  };
}

/** Counts files without reading them. It needs no lock. */
export async function measureHistories(
  context: VersioningContext,
  nestId: string,
  signal?: AbortSignal,
): Promise<HistorySize> {
  const git = withSignal(context.git, signal);
  const total: HistorySize = { totalBytes: 0, looseBytes: 0, looseObjects: 0 };
  for (const gitDir of historiesOf(context, nestId)) {
    try {
      await assertOwnHistory(gitDir);
      const size = await sizeOf(git, gitDir);
      total.totalBytes += size.totalBytes;
      total.looseBytes += size.looseBytes;
      total.looseObjects += size.looseObjects;
    } catch (error) {
      throw versioningFailure(error, dirname(gitDir));
    }
  }
  return total;
}

/**
 * Packs both histories of a Nest. A canceled run ends within about a second and leaves every
 * version as it was. People can read versions meanwhile.
 */
export async function tidyHistories(
  context: VersioningContext,
  nestId: string,
  kind: HousekeepingKind,
  signal?: AbortSignal,
): Promise<HousekeepingResult> {
  const git = withSignal(context.git, signal);
  const freeBytes = context.freeBytes ?? freeBytesAt;
  const { lock } = nestHistoryPaths(context.homePath, nestId);
  return withHistoryLock(lock, { signal }, async () => {
    let result: HousekeepingResult = { status: "done" };
    for (const gitDir of historiesOf(context, nestId)) {
      try {
        await assertOwnHistory(gitDir);
        const packs = join(gitDir, "objects", "pack");
        await removeUnfinished(packs);
        const size = await sizeOf(git, gitDir);
        const free = (await freeBytes(gitDir)) ?? Infinity;
        const packBytes = size.looseBytes + (await mergedPackBytes(packs));
        const neededBytes = kind === "clean" ? size.totalBytes : packBytes;
        const canPack = packBytes <= free;
        if (neededBytes > free) {
          result = { status: "no-room", neededBytes, freeBytes: free, packed: canPack };
          if (!canPack) continue;
        }
        try {
          await tidy(git, gitDir, neededBytes > free ? "pack" : kind);
        } finally {
          // A killed Git leaves its unfinished pack, which can be as large as the history.
          await removeUnfinished(packs);
        }
      } catch (error) {
        throw versioningFailure(error, dirname(gitDir));
      }
    }
    return result;
  });
}

/** A pack's index has 1,072 bytes, and 28 more for each object. */
const objectsInPack = (indexBytes: number) => Math.max(0, Math.floor((indexBytes - 1072) / 28));

/**
 * The size of the packs that `--geometric=2` merges with the new objects: small ones, until each
 * pack has at least twice as many objects as all smaller ones together.
 */
async function mergedPackBytes(folder: string): Promise<number> {
  const names = await readdir(folder).catch(() => []);
  const packs = await Promise.all(
    names
      .filter((name) => name.endsWith(".idx"))
      .map(async (name) => {
        const index = await stat(join(folder, name));
        const pack = await stat(join(folder, name.replace(/idx$/, "pack")));
        return { objects: objectsInPack(index.size), bytes: index.size + pack.size };
      }),
  );
  packs.sort((a, b) => b.objects - a.objects);
  // From the largest: a pack stays when it's twice as large as the next one, and so are all before.
  let kept = 0;
  while (kept < packs.length) {
    const next = packs[kept + 1];
    if (next && (packs[kept]?.objects ?? 0) < 2 * next.objects) break;
    kept += 1;
  }
  const merged = packs.splice(kept);
  let objects = merged.reduce((sum, pack) => sum + pack.objects, 0);
  // What's merged can outgrow the next larger pack, which is then merged too.
  for (let last = packs.at(-1); merged.length > 0 && last; last = packs.at(-1)) {
    if (last.objects >= 2 * objects) break;
    objects += last.objects;
    merged.push(last);
    packs.pop();
  }
  return merged.reduce((sum, pack) => sum + pack.bytes, 0);
}

async function tidy(git: GitRunner, gitDir: string, kind: HousekeepingKind): Promise<void> {
  const run = { gitDir, timeoutMs: PACK_TIMEOUT_MS, lowPriority: true };
  const repack = [...PACK_CONFIG, "repack", "-d", "-l", "-n", "-q"];
  if (kind === "pack") {
    await git.run([...repack, "--geometric=2"], run);
    return;
  }
  await keepEveryVersion(git, gitDir);
  // When the monitor is killed, this Git goes on, and the next monitor may already save. So only
  // remove what's older than this cleanup. A save that uses an existing object gives it a new date.
  const before = new Date(Date.now() - LEFTOVER_AGE_MS).toISOString();
  // Unpacks what no version needs, with its pack's date. The next command removes it.
  await git.run([...repack, "-A"], run);
  await git.run(["prune", `--expire=${before}`], run);
}

/**
 * Git removes whatever no branch leads to. If the branch was ever lost or set back, that would be
 * versions, so each such version gets a reference of its own first.
 */
async function keepEveryVersion(git: GitRunner, gitDir: string): Promise<void> {
  const linesOf = async (args: string[]) =>
    (await git.run(args, { gitDir, timeoutMs: PACK_TIMEOUT_MS, lowPriority: true })).stdout
      .toString("utf8")
      .split("\n")
      .filter(Boolean);
  const format = "--batch-check=%(objecttype) %(objectname)";
  const objects = await linesOf(["cat-file", "--batch-all-objects", format]);
  const reachable = new Set(await linesOf(["rev-list", "--all"]));
  const lost = objects
    .filter((line) => line.startsWith("commit "))
    .map((line) => line.slice("commit ".length))
    .filter((version) => !reachable.has(version));
  if (lost.length === 0) return;
  const input = lost.map((version) => `create ${KEPT_VERSIONS}${version} ${version}\n`).join("");
  await git.run(["update-ref", "--stdin"], { gitDir, input, syncWrites: true });
}

/** Packs that Git was still writing. `git prune` only knows the ones that start with `tmp_`. */
async function unfinishedIn(folder: string): Promise<string[]> {
  const names = await readdir(folder).catch(() => []);
  return names.filter((name) => /^(?:tmp_|\.tmp-)/.test(name));
}

/** Call it with the history lock held. A file that can't be removed is tried again next time. */
async function removeUnfinished(folder: string): Promise<void> {
  for (const name of await unfinishedIn(folder)) {
    // On Windows, another program can have it open.
    await rm(join(folder, name), { force: true }).catch(() => undefined);
  }
}
