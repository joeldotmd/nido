import { join } from "node:path";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { nodeFileSystem as fs } from "../filesystem/filesystem.js";
import { findGitProgram, type GitProgramProbe } from "../git/git-program.js";
import { createGitRunner, type GitRunner } from "../git/git-runner.js";
import { assertSafeHomePath } from "../setup/filesystem/path-safety.js";
import type { DeviceIdentity } from "./device-identity.js";
import type { FreeBytes } from "./disk-space.js";
import { ensureOwnFolder, ensureOwnText, PRIVATE_FOLDER, READABLE_FOLDER } from "./own-access.js";
import { VersioningError, versioningFailure } from "./versioning-errors.js";
import { historyFolders, versioningRoot } from "./versioning-paths.js";

/** What reading a Home's histories needs. */
export type VersioningReader = { homePath: string; git: GitRunner };

/** What saving to a Home's histories needs. */
export type VersioningContext = VersioningReader & {
  device: DeviceIdentity;
  now: () => Date;
  /** `freeBytesAt` when left out. */
  freeBytes?: FreeBytes | undefined;
};

export type OpenVersioningForReadingOptions = {
  /** How Git is looked up. Tests pass a fake system. */
  gitProbe?: GitProgramProbe;
  /** Nido's own environment, which the runner reduces to an allow-list. */
  env?: Record<string, string | undefined>;
};

export type HistoryAccess = {
  /**
   * Grants other system accounts read-only access to every saved version, including
   * copies of files they can't open in the Nest.
   */
  readableByOtherAccounts?: boolean;
};

export type OpenVersioningOptions = OpenVersioningForReadingOptions &
  HistoryAccess & { device: DeviceIdentity; now?: () => Date; freeBytes?: FreeBytes | undefined };

async function assertHome(homePath: string): Promise<void> {
  try {
    if ((await fs.stat(join(homePath, ".nido", "home.json")))?.kind !== "file") {
      throw new VersioningError("home-invalid", { path: homePath });
    }
    await assertSafeHomePath(fs, homePath, ".nido/versioning");
  } catch (error) {
    if (error instanceof VersioningError) throw error;
    if (fileErrorCode(error) !== undefined) throw versioningFailure(error, homePath);
    const detail = error instanceof Error ? error.message : undefined;
    throw new VersioningError("home-invalid", { path: homePath, detail });
  }
}

/** Opens a Home's histories for reading, and writes nothing. */
export async function openVersioningForReading(
  homePath: string,
  options: OpenVersioningForReadingOptions = {},
): Promise<VersioningReader> {
  await assertHome(homePath);
  const program = await findGitProgram(options.gitProbe);
  return { homePath, git: createGitRunner({ program, env: options.env }) };
}

/**
 * Makes the folders for saved versions, or sets their permissions again. Without
 * `readableByOtherAccounts`, only this account can open them, because a history holds files that
 * other accounts can't open in the Nest.
 */
export async function prepareHistoryFolders(
  homePath: string,
  { readableByOtherAccounts = false }: HistoryAccess = {},
): Promise<void> {
  const root = versioningRoot(homePath);
  const { nests, home } = historyFolders(homePath);
  const mode = readableByOtherAccounts ? READABLE_FOLDER : PRIVATE_FOLDER;
  try {
    // An account that can write here could swap the folders inside for its own.
    await ensureOwnFolder(root, READABLE_FOLDER);
    // Keeps the histories out of an outer repository that holds the Home.
    await ensureOwnText(join(root, ".gitignore"), "*\n");
    await ensureOwnFolder(nests, mode);
    await ensureOwnFolder(home, mode);
  } catch (error) {
    throw versioningFailure(error, root);
  }
}

/** Prepares a Home for saving versions. Safe to call every time. */
export async function openVersioning(
  homePath: string,
  options: OpenVersioningOptions,
): Promise<VersioningContext> {
  const reader = await openVersioningForReading(homePath, options);
  await prepareHistoryFolders(homePath, options);
  return {
    ...reader,
    device: options.device,
    now: options.now ?? (() => new Date()),
    freeBytes: options.freeBytes,
  };
}
