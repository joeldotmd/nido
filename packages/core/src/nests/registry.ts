import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { readCatalogLockHolder } from "../content/catalog-location.js";
import { writeTextAtomic, type AtomicWriteFileSystem } from "../filesystem/atomic-write.js";
import { fileErrorCode, plainFileErrorReason } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { isProcessAlive } from "../filesystem/process-liveness.js";
import { readRecordText, type RecordFileSystem } from "../filesystem/regular-file.js";
import { createId } from "../utils/id.js";
import {
  HomeMetadataSchema,
  type HomeMetadata,
  type HomeNestEntry,
} from "../setup/execution/metadata.js";

/**
 * The Home's Nest list, `<home>/.nido/home.json`. Its rules run apart from the write, so a caller
 * can run every check before it writes anything. Who may change the list is `nestPlaceOwner`'s.
 */

export type RegistryFileSystem = RecordFileSystem &
  AtomicWriteFileSystem &
  Required<Pick<FileSystem, "writeTextExclusive" | "realpath">>;

export type NestRegistryRefusal =
  | "not-a-home"
  | "unreadable"
  | "invalid-slug"
  | "slug-taken"
  | "id-taken"
  | "not-in-nests"
  | "not-registered"
  | "changed"
  | "busy";

/** The Home's Nest list can't be read or changed as asked. Nothing was written. */
export class NestRegistryError extends Error {
  constructor(
    readonly code: NestRegistryRefusal,
    message: string,
  ) {
    super(message);
    this.name = "NestRegistryError";
  }
}

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The Home's Nest list as read, with the sha256 of its text, to spot an edit made meanwhile. */
export type HomeNestList = { metadata: HomeMetadata; revision: string };

export function homeJsonPath(homePath: string): string {
  return join(homePath, ".nido", "home.json");
}

function revisionOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** The Home's Nest list. Refuses a missing or unreadable `home.json`, or one that isn't valid. */
export async function readHomeNestList(
  homePath: string,
  fs: RecordFileSystem = nodeFileSystem,
): Promise<HomeNestList> {
  const path = homeJsonPath(homePath);
  let text: string | null;
  try {
    text = await readRecordText(fs, path);
  } catch (error) {
    const reason =
      fileErrorCode(error) !== undefined
        ? `\`${path}\` can't be read (${plainFileErrorReason(error)}).`
        : error instanceof Error
          ? error.message
          : String(error);
    throw new NestRegistryError("unreadable", reason);
  }
  if (text === null) {
    throw new NestRegistryError("not-a-home", `\`${homePath}\` isn't set up as a Home yet.`);
  }
  let metadata: HomeMetadata;
  try {
    metadata = HomeMetadataSchema.parse(JSON.parse(text));
  } catch {
    throw new NestRegistryError("unreadable", `\`${path}\` isn't a valid Nest list.`);
  }
  return { metadata, revision: revisionOf(text) };
}

/**
 * The slug must be lowercase words joined by `-`, and the list can't have the slug or the ID
 * already. The folder must be `<home>/nests/<slug>`, with no symlink on the way.
 */
export async function checkRegisterNest(
  homePath: string,
  list: HomeNestList,
  nest: { id: string; slug: string; folder: string },
  fs: Required<Pick<FileSystem, "realpath">> = nodeFileSystem,
): Promise<HomeNestEntry> {
  const { id, slug } = nest;
  if (!SLUG_PATTERN.test(slug)) {
    throw new NestRegistryError(
      "invalid-slug",
      `\`${slug}\` can't be a Nest's name: use lowercase letters and digits, with \`-\` between words.`,
    );
  }
  if (list.metadata.nests.some((entry) => entry.slug === slug)) {
    throw new NestRegistryError("slug-taken", `the Home already has a Nest named \`${slug}\`.`);
  }
  const sameId = list.metadata.nests.find((entry) => entry.id === id);
  if (sameId) {
    throw new NestRegistryError(
      "id-taken",
      `the Home's Nest \`${sameId.slug}\` already has this Nest's ID, \`${id}\`.`,
    );
  }
  const expected = join(resolve(homePath), "nests", slug);
  // Through the file system it's given, so a caller with its own (setup's tests) checks the same.
  const realFolder = await fs.realpath(nest.folder).catch(() => null);
  // Both sides go through `resolve`: on Windows `join` writes `\`, and a file system that answers
  // with `/` must still compare equal.
  const sameFolder =
    resolve(nest.folder) === expected &&
    realFolder !== null &&
    resolve(realFolder) === resolve(await fs.realpath(homePath), "nests", slug);
  if (!sameFolder) {
    throw new NestRegistryError(
      "not-in-nests",
      `a Nest named \`${slug}\` must be the folder \`${expected}\`, with no symlink on the way.`,
    );
  }
  return { id, slug, path: `nests/${slug}` };
}

/** The entry that `unregister` takes off `list`. `slug` matches in any case. */
export function checkUnregisterNest(list: HomeNestList, slug: string): HomeNestEntry {
  const entry = list.metadata.nests.find((nest) => nest.slug === slug.toLowerCase());
  if (!entry) {
    throw new NestRegistryError("not-registered", `the Home has no Nest named \`${slug}\`.`);
  }
  return entry;
}

const LOCK_WAIT_MS = 5000;
const LOCK_POLL_MS = 25;
// Allow time to write the holder's identity before treating an unreadable lock as stale.
const LOCK_UNREADABLE_GRACE_MS = 250;
// On Windows, creating the lock fails with EPERM, not EEXIST, while a lock that was just deleted is
// still held open, by a virus scan for example. Only there, EPERM is waited out this long. One that
// lasts longer is a real permission problem.
const LOCK_DELETING_GRACE_MS = 1000;

/**
 * Hold it from reading `home.json` to renaming the new one over it, so two changes at once can't
 * lose one's entry. A lock whose process is gone is taken over. Waits 5s by default for another
 * change, then throws `busy`. Returns the release.
 */
export async function lockHomeNestList(
  homePath: string,
  fs: RegistryFileSystem = nodeFileSystem,
  timeoutMs = LOCK_WAIT_MS,
  /** The system it runs on, which decides whether EPERM is waited out. */
  platform: NodeJS.Platform = process.platform,
): Promise<() => Promise<void>> {
  const lockPath = join(homePath, ".nido", "home.json.lock");
  const token = createId();
  const payload = `${JSON.stringify({ token, pid: process.pid, startedAt: new Date().toISOString() })}\n`;
  const started = Date.now();
  let unreadableSince: number | null = null;
  let deletingSince: number | null = null;
  while (Date.now() - started <= timeoutMs) {
    try {
      await fs.writeTextExclusive(lockPath, payload);
      return async () => {
        const holder = await readRecordText(fs, lockPath).catch(() => null);
        if (holder?.includes(token)) await fs.remove(lockPath).catch(() => undefined);
      };
    } catch (error) {
      const code = fileErrorCode(error);
      if (code === "EPERM" && platform === "win32") {
        deletingSince ??= Date.now();
        if (Date.now() - deletingSince >= LOCK_DELETING_GRACE_MS) throw error;
        await new Promise((resolvePromise) => setTimeout(resolvePromise, LOCK_POLL_MS));
        continue;
      }
      if (code !== "EEXIST") throw error;
    }
    deletingSince = null;
    const holder = await readCatalogLockHolder(fs, lockPath);
    if (holder === undefined) {
      unreadableSince ??= Date.now();
      if (Date.now() - unreadableSince >= LOCK_UNREADABLE_GRACE_MS) {
        await fs.remove(lockPath).catch(() => undefined);
        unreadableSince = null;
        continue;
      }
    } else if (!isProcessAlive(holder.pid)) {
      await fs.remove(lockPath).catch(() => undefined);
      continue;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, LOCK_POLL_MS));
  }
  // Name the lock: when a leftover's process ID now belongs to another program, waiting never helps.
  throw new NestRegistryError(
    "busy",
    `another change to the Home's Nest list is still running. Try again in a moment, or remove \`${lockPath}\` if no other change is running.`,
  );
}

/**
 * Recheck `home.json` immediately before replacement. Refuse the write if it changed since `list`
 * was read.
 */
export async function writeHomeNestList(
  homePath: string,
  list: HomeNestList,
  next: HomeMetadata,
  fs: RegistryFileSystem = nodeFileSystem,
): Promise<void> {
  const path = homeJsonPath(homePath);
  await writeTextAtomic(fs, path, JSON.stringify(HomeMetadataSchema.parse(next), null, 2), {
    beforeRename: async () => {
      const current = await readRecordText(fs, path).catch(() => null);
      if (current === null || revisionOf(current) !== list.revision) {
        throw new NestRegistryError(
          "changed",
          `\`${path}\` changed while Nido was saving it. Nothing was changed; try again.`,
        );
      }
    },
  });
}

export function withNest(list: HomeNestList, entry: HomeNestEntry): HomeMetadata {
  return { ...list.metadata, nests: [...list.metadata.nests, entry] };
}

export function withoutNest(list: HomeNestList, entry: HomeNestEntry): HomeMetadata {
  return { ...list.metadata, nests: list.metadata.nests.filter((nest) => nest.id !== entry.id) };
}
