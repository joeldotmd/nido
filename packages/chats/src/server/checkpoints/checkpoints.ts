import { lstat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type CheckpointDatabase, type CheckpointFolder, openCheckpointDatabase } from "./database";
import { excludeFileText } from "./exclude";
import { GitError, nulSeparated, runGit } from "./git";

/** An untracked file over this size is left out of checkpoints. */
export const checkpointLargeFileBytes = 10 * 1024 * 1024;

/** What a checkpoint left out, as folder-relative paths with `/`. The chat lists each once. */
export type CheckpointLeftOut = {
  /** Files over 10 MiB that the folder's repository doesn't track. */
  largeFiles: string[];
  /** Git repositories inside the folder. */
  nestedRepositories: string[];
};

export type Checkpoint = {
  /** The checkpoint's commit in the folder's database. */
  id: string;
  leftOut: CheckpointLeftOut;
};

/** Whether every object of a checkpoint can be read, or why not. */
export type CheckpointCheck = { usable: true } | { usable: false; reason: string };

export type FolderCheckpoints = {
  /** The folder's real path. */
  folder: string;
  /** The database's name in the state folder's `checkpoints/`. */
  key: string;
  /**
   * Saves the folder's files as they are now, as the next checkpoint on the folder's timeline, and
   * points the chat's ref at it so cleanup keeps it. When no file changed since the last
   * checkpoint, gives that one back.
   */
  take(conversationId: string): Promise<Checkpoint>;
  /**
   * Checks that a checkpoint is whole before it's used. Objects it borrows from the folder's
   * repository can disappear when the repository's history is rewritten and Git cleans up.
   */
  check(id: string): Promise<CheckpointCheck>;
  /**
   * The files that differ between two checkpoints, with the lines added and removed in each, as
   * folder-relative paths with `/`. A binary file counts no lines. A renamed file is one change, at
   * its new path.
   */
  changes(from: string, to: string): Promise<CheckpointChange[]>;
};

/** One file that changed between two checkpoints. */
export type CheckpointChange = { path: string; added: number; removed: number };

const timelineRef = "refs/heads/timeline";
const chatRef = (conversationId: string) => `refs/chats/${conversationId}`;
const missingRef = "0".repeat(40);

/**
 * The checkpoints of `folder`, in the hidden Git database for it in `stateFolder`, the folder from
 * `chatsStateFolder`. One timeline per folder, shared by every chat that works there.
 */
export async function openFolderCheckpoints(
  stateFolder: string,
  folder: CheckpointFolder,
): Promise<FolderCheckpoints> {
  const database = await openCheckpointDatabase(stateFolder, folder);
  return {
    folder: database.folder,
    key: database.key,
    take: async (conversationId) => {
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(conversationId)) {
        throw new Error(`Unable to use ${JSON.stringify(conversationId)} as a conversation ID.`);
      }
      return oneAtATime(database.gitDir, () => takeCheckpoint(database, conversationId));
    },
    check: (id) => oneAtATime(database.gitDir, () => checkCheckpoint(database, id)),
    changes: (from, to) => changesBetween(database, from, to),
  };
}

async function takeCheckpoint(
  database: CheckpointDatabase,
  conversationId: string,
): Promise<Checkpoint> {
  const git = (args: readonly string[], input?: string) =>
    runGit(args, { directory: database.folder, env: database.env, input });

  const ignored = database.inRepository ? await ignoredByRepository(database.folder) : [];
  const stateFolder = database.stateFolderInside ? [database.stateFolderInside] : [];
  await writeFile(
    join(database.gitDir, "info", "exclude"),
    excludeFileText([...stateFolder, ...ignored]),
  );

  // `-t` tags each path: `?` for one the database doesn't have yet. Git lists a repository
  // inside the folder as its folder name with a `/` and doesn't look inside.
  const listed = nulSeparated(
    await git(["ls-files", "-z", "-t", "--cached", "--others", "--exclude-standard"]),
  ).map((entry) => ({ isNew: entry.startsWith("?"), path: entry.slice(2) }));
  const files = listed.filter((entry) => !entry.path.endsWith("/"));
  const saved = files.filter((entry) => !entry.isNew).map((entry) => entry.path);
  const savedNested = await repositoriesAmong(database.folder, saved);
  const nestedRepositories = [
    ...listed
      .filter((entry) => entry.isNew && entry.path.endsWith("/"))
      .map((entry) => entry.path.slice(0, -1)),
    ...savedNested,
  ];
  const largeFiles = await untrackedLargeFiles(
    database,
    files.map((entry) => entry.path),
  );

  // Ignore rules and `add` skip only new paths. Remove tracked paths from the index if they're now
  // ignored, too large or inside a new repository. Otherwise later checkpoints would retain their
  // old content.
  const savedIgnored = nulSeparated(
    await git(["ls-files", "-z", "--cached", "--ignored", "--exclude-standard"]),
  );
  const savedSet = new Set(saved);
  const savedLarge = largeFiles.filter((path) => savedSet.has(path));
  const dropped = [...savedIgnored, ...savedLarge, ...savedNested];
  if (dropped.length > 0) {
    await git(
      [
        "rm",
        "--cached",
        "-r",
        "-f",
        "-q",
        "--ignore-unmatch",
        "--pathspec-from-file=-",
        "--pathspec-file-nul",
      ],
      dropped.map((path) => `:(literal)${path}`).join("\0"),
    );
  }
  const leftOut = [...largeFiles, ...nestedRepositories].map((path) => `:(exclude,literal)${path}`);
  await git(
    ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"],
    [".", ...leftOut].join("\0"),
  );

  const tree = (await git(["write-tree"])).toString("utf8").trim();
  const [parent, parentTree] = (
    await git(["for-each-ref", "--format=%(objectname) %(tree)", timelineRef])
  )
    .toString("utf8")
    .trim()
    .split(" ");
  const id =
    parent && parentTree === tree
      ? parent
      : (
          await git([
            "commit-tree",
            tree,
            ...(parent ? ["-p", parent] : []),
            "-m",
            `Checkpoint for ${conversationId}`,
          ])
        )
          .toString("utf8")
          .trim();
  await git(
    ["update-ref", "--stdin"],
    `update ${timelineRef} ${id} ${parent || missingRef}\nupdate ${chatRef(conversationId)} ${id}\n`,
  );
  return { id, leftOut: { largeFiles, nestedRepositories } };
}

/**
 * The folders of `saved` that have become Git repositories since they were saved, topmost only. Git
 * lists such a folder as a repository only once the database no longer has files in it.
 */
async function repositoriesAmong(folder: string, saved: readonly string[]): Promise<string[]> {
  const folders = new Set<string>();
  for (const path of saved) {
    const parts = path.split("/");
    for (let end = 1; end < parts.length; end += 1) folders.add(parts.slice(0, end).join("/"));
  }
  const found: string[] = [];
  // Shallow folders first, so a repository's own inner folders are skipped.
  for (const candidate of [...folders].sort((a, b) => a.split("/").length - b.split("/").length)) {
    if (found.some((repository) => candidate.startsWith(`${repository}/`))) continue;
    if (await lstat(join(folder, candidate, ".git")).catch(() => null)) found.push(candidate);
  }
  return found;
}

/**
 * The paths the folder's repository ignores, its parents' rules and `info/exclude` included. Git
 * refuses this listing (exit code 128) when the repository ignores the folder itself. The chat
 * still works there, so only the folder's own rules apply then.
 */
async function ignoredByRepository(folder: string): Promise<string[]> {
  try {
    const output = await runGit(
      ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"],
      { directory: folder },
    );
    return nulSeparated(output);
  } catch (error) {
    if (error instanceof GitError && error.code === 128) return [];
    throw error;
  }
}

/** Of `paths`, the files over the size limit that the folder's repository doesn't track. */
async function untrackedLargeFiles(
  database: CheckpointDatabase,
  paths: readonly string[],
): Promise<string[]> {
  const sizes = await Promise.all(
    paths.map((path) => lstat(join(database.folder, path)).catch(() => null)),
  );
  const large = paths.filter((_, index) => {
    const found = sizes[index];
    return found?.isFile() === true && found.size > checkpointLargeFileBytes;
  });
  if (large.length === 0 || !database.inRepository) return large;
  const tracked = new Set(
    nulSeparated(
      // Large files are few, so their paths fit on the command line.
      await runGit(["--literal-pathspecs", "ls-files", "-z", "--cached", "--", ...large], {
        directory: database.folder,
      }),
    ),
  );
  return large.filter((path) => !tracked.has(path));
}

async function checkCheckpoint(database: CheckpointDatabase, id: string): Promise<CheckpointCheck> {
  if (!/^[0-9a-f]{40}$/.test(id)) return { usable: false, reason: "Not a checkpoint ID." };
  try {
    // Reads every commit and tree and finds every file's object, the borrowed ones included.
    await runGit(["rev-list", "--objects", "--quiet", id], {
      directory: database.folder,
      env: database.env,
    });
    return { usable: true };
  } catch (error) {
    if (error instanceof GitError) return { usable: false, reason: error.stderr.trim() };
    throw error;
  }
}

async function changesBetween(
  database: CheckpointDatabase,
  from: string,
  to: string,
): Promise<CheckpointChange[]> {
  for (const id of [from, to]) {
    if (!/^[0-9a-f]{40}$/.test(id)) throw new Error(`${JSON.stringify(id)} isn't a checkpoint ID.`);
  }
  // With `-z`, each file is `<added>\t<removed>\t<path>` and a NUL. A binary file has `-` counts. A
  // renamed one has no path there, and its old and new path follow, each with a NUL. Past the limit
  // Git finds only files that are still the same, as it compares each old file with each new one.
  const output = await runGit(["diff-tree", "-r", "-z", "--numstat", "-M", "-l200", from, to], {
    directory: database.folder,
    env: database.env,
  });
  const count = (value: string) => (value === "-" ? 0 : Number(value));
  const changes: CheckpointChange[] = [];
  const entries = nulSeparated(output).values();
  for (const entry of entries) {
    const [added = "-", removed = "-", ...rest] = entry.split("\t");
    let path = rest.join("\t");
    if (path === "") {
      entries.next();
      path = entries.next().value ?? "";
    }
    changes.push({ path, added: count(added), removed: count(removed) });
  }
  return changes;
}

const queues = new Map<string, Promise<unknown>>();

/** Runs `work` after the work already queued for the same database, so two never share its index. */
function oneAtATime<T>(gitDir: string, work: () => Promise<T>): Promise<T> {
  const previous = queues.get(gitDir) ?? Promise.resolve();
  const next = previous.then(work, work);
  const tail = next.catch(() => undefined);
  queues.set(gitDir, tail);
  void tail.then(() => {
    if (queues.get(gitDir) === tail) queues.delete(gitDir);
  });
  return next;
}
