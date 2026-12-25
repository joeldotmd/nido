import { mkdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { chatsStatePlaces, writeTextFileAtomic } from "@nido/core";
import { checkpointFolderKey } from "./folder-key";
import { GitError, runGit } from "./git";

/** A chat's working folder. */
export type CheckpointFolder = {
  path: string;
  /** The folder's item ID, when the folder is inside a Nest. */
  itemId?: string;
};

/** One folder's hidden Git database, ready to run Git in. */
export type CheckpointDatabase = {
  /** The folder's real path: the work tree. */
  folder: string;
  key: string;
  gitDir: string;
  /** The Git variables that point Git at this database and the folder. */
  env: Readonly<Record<string, string>>;
  /** Whether the folder is in a Git repository, whose objects the database borrows. */
  inRepository: boolean;
  /** The Chats state folder, relative to the folder with `/`, when the folder holds it. */
  stateFolderInside: string | null;
};

const folderSchema = "nido.chats.checkpoint-folder.v1";

/**
 * Opens the checkpoint database for `folder` in `stateFolder`, the folder from `chatsStateFolder`,
 * making it on first use. Git never writes to the folder's own `.git`: the database has its own
 * `GIT_DIR` and index, and reads the repository's objects through `objects/info/alternates`, which
 * is checked on every open: written again when the repository moved, so it's found again, and
 * removed outside a repository. No `git init` process, which is slow on Windows.
 */
export async function openCheckpointDatabase(
  stateFolder: string,
  folder: CheckpointFolder,
): Promise<CheckpointDatabase> {
  const realFolder = await realpath(folder.path);
  if (!(await stat(realFolder)).isDirectory()) {
    throw new Error(`Unable to take checkpoints of ${JSON.stringify(folder.path)}: not a folder.`);
  }
  const key = checkpointFolderKey(realFolder, folder.itemId);
  // Git runs in the folder, so a relative `GIT_DIR` would point inside it.
  const root = chatsStatePlaces(resolve(stateFolder)).checkpoints(key);
  const gitDir = join(root, "git");

  await mkdir(join(gitDir, "objects", "info"), { recursive: true });
  await mkdir(join(gitDir, "refs"), { recursive: true });
  await mkdir(join(gitDir, "info"), { recursive: true });
  await writeIfChanged(join(gitDir, "HEAD"), "ref: refs/heads/timeline\n");
  await writeIfChanged(join(gitDir, "config"), configText(process.platform));
  await writeIfChanged(
    join(root, "folder.json"),
    `${JSON.stringify({ schema: folderSchema, path: realFolder, itemId: folder.itemId ?? null }, null, 2)}\n`,
  );

  const objects = await repositoryObjects(realFolder);
  const alternates = join(gitDir, "objects", "info", "alternates");
  if (objects) await writeIfChanged(alternates, `${objects}\n`);
  else await rm(alternates, { force: true });

  return {
    folder: realFolder,
    key,
    gitDir,
    env: {
      GIT_DIR: gitDir,
      GIT_WORK_TREE: realFolder,
      GIT_INDEX_FILE: join(gitDir, "index"),
      GIT_AUTHOR_NAME: "Nido Chats",
      GIT_AUTHOR_EMAIL: "chats@nido.invalid",
      GIT_COMMITTER_NAME: "Nido Chats",
      GIT_COMMITTER_EMAIL: "chats@nido.invalid",
    },
    inRepository: objects !== null,
    stateFolderInside: await pathInside(realFolder, stateFolder),
  };
}

/** `path` relative to `folder` with `/` and a `/` at the end, or null when it's not inside. */
async function pathInside(folder: string, path: string): Promise<string | null> {
  const inside = relative(folder, await realpath(path));
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) return null;
  return `${inside.split(sep).join("/")}/`;
}

/**
 * The database's settings, which win over the user's own Git settings: files are stored exactly
 * as they are on disk, and Git never cleans up on its own (Chats does, by its own rule).
 * `filemode` and `ignorecase` are each platform's usual values. They aren't probed on the folder's
 * file system, as `git init` would.
 */
function configText(platform: NodeJS.Platform): string {
  return [
    "[core]",
    "\trepositoryformatversion = 0",
    "\tbare = false",
    "\tautocrlf = false",
    "\tsafecrlf = false",
    `\tfilemode = ${platform !== "win32"}`,
    `\tignorecase = ${platform === "win32" || platform === "darwin"}`,
    `\tprecomposeunicode = ${platform === "darwin"}`,
    `\tlongpaths = ${platform === "win32"}`,
    "[gc]",
    "\tauto = 0",
    "[advice]",
    "\taddEmbeddedRepo = false",
    "\taddIgnoredFile = false",
    "",
  ].join("\n");
}

/** The object store of the repository `folder` is in, with `/`, or null outside a repository. */
async function repositoryObjects(folder: string): Promise<string | null> {
  try {
    const output = await runGit(["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      directory: folder,
    });
    return `${output.toString("utf8").trim()}/objects`.replaceAll("\\", "/");
  } catch (error) {
    if (error instanceof GitError && error.code === 128) return null;
    throw error;
  }
}

async function writeIfChanged(path: string, text: string): Promise<void> {
  const current = await readFile(path, "utf8").catch(() => null);
  if (current !== text) await writeTextFileAtomic(path, text);
}
