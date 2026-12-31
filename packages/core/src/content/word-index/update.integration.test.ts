import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { canLockFolders } from "../../testing/index.js";
import { nestAccess } from "./access.js";
import { openWordIndexForSearch } from "./open.js";
import {
  ensureWordIndexFolder,
  removeOldWordIndexes,
  repositoryIndexId,
  wordIndexPath,
} from "./place.js";
import { updateWordIndex, updateWordIndexes, type WordIndexUpdateOptions } from "./update.js";

const NEST_ID = "0199f3a2-0000-7000-8000-000000000001";
const HOUR_MS = 60 * 60_000;

let home: string;
let nest: string;
let path: string;
/** Give each write a distinct stamp older than the 2s cutoff. */
let writtenAt: number;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "nido-word-index-update-"));
  nest = join(home, "nests", "sample");
  await mkdir(join(home, ".nido"));
  await mkdir(nest, { recursive: true });
  path = wordIndexPath(home, NEST_ID);
  writtenAt = Date.now() / 1000 - 3600;
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function write(name: string, content: string | Uint8Array): Promise<void> {
  const file = join(nest, name);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
  writtenAt += 1;
  await utimes(file, writtenAt, writtenAt);
}

const update = (options?: WordIndexUpdateOptions) =>
  updateWordIndex(home, { id: NEST_ID, rootPath: nest, inNest: true }, options);

async function inIndex<T>(
  read: (db: NonNullable<Awaited<ReturnType<typeof openWordIndexForSearch>>>) => T,
) {
  const db = await openWordIndexForSearch(path);
  if (!db) throw new Error("Couldn't open the word index for reading.");
  try {
    return read(db);
  } finally {
    db.close();
  }
}

const found = (query: string) =>
  inIndex((db) =>
    db
      .query<{ path: string }, [string]>(
        "SELECT path FROM text JOIN files ON files.id = text.rowid WHERE text MATCH ? ORDER BY path",
      )
      .all(query)
      .map(({ path: file }) => file),
  );

const files = () =>
  inIndex((db) =>
    db
      .query<{ path: string; title: string | null }, []>(
        "SELECT path, title FROM files ORDER BY path",
      )
      .all(),
  );

describe("updateWordIndex", () => {
  test("indexes the nido block separately from page text and titles", async () => {
    await write(
      "garden/page.md",
      "---\nnido:\n  id: zebrafish\ntitle: Garden\ntags: [judías]\n---\nPlanta las judías en mayo.\n",
    );
    await write("cart.ts", "export const addUp = 1;\n");
    await write("photo.png", "beans");
    await write("binary.txt", new Uint8Array([98, 0, 98]));
    await write(".hidden.md", "beans");
    await write(".gitignore", "ignored.md\n");
    await write("ignored.md", "beans");

    expect(await update()).toBe("current");
    expect(await files()).toEqual([
      { path: "binary.txt", title: null },
      { path: "cart.ts", title: null },
      { path: "garden/page.md", title: "Garden" },
      // Plain text search reads this .png directly because it contains text.
      { path: "photo.png", title: null },
    ]);
    expect(await found("judias")).toEqual(["garden/page.md"]);
    expect(await found("properties:judias")).toEqual(["garden/page.md"]);
    expect(await found("addup")).toEqual(["cart.ts"]);
    expect(await found("{properties body} : zebrafish")).toEqual([]);
    expect(await found("left_out : zebrafish")).toEqual(["garden/page.md"]);
    expect(await found("beans")).toEqual([]);
  });

  test("tracks additions, edits, moves, and deletions", async () => {
    await write("a.md", "apples");
    await write("b.md", "beans");
    await write("c.md", "carrots");
    await update();
    await write("a.md", "almonds");
    await rename(join(nest, "b.md"), join(nest, "moved.md"));
    await rm(join(nest, "c.md"));
    await write("d.md", "dates");

    expect(await update()).toBe("current");
    expect((await files()).map((file) => file.path)).toEqual(["a.md", "d.md", "moved.md"]);
    expect(await found("apples OR carrots")).toEqual([]);
    expect(await found("almonds OR beans OR dates")).toEqual(["a.md", "d.md", "moved.md"]);
  });

  test("defers files changed in the last 2s until the next update", async () => {
    await write("a.md", "apples");
    const changed = new Date();
    await utimes(join(nest, "a.md"), changed, changed);
    await update({ now: () => changed.getTime() + 1000 });
    expect(await files()).toEqual([]);
    await update({ now: () => changed.getTime() + 3000 });
    expect(await found("apples")).toEqual(["a.md"]);
  });

  test("never follows a link out of the Nest", async () => {
    await writeFile(join(home, "outside.md"), "secret");
    await symlink(join(home, "outside.md"), join(nest, "link.md"));
    await update();
    expect(await files()).toEqual([]);
  });

  test("resumes from the last completed batch when disk space is available", async () => {
    // Each file fills a batch.
    const long = "word ".repeat(400_000);
    await write("a.md", `${long} apples`);
    await write("b.md", `${long} beans`);
    let checks = 0;
    const freeBytes = async () => (++checks <= 3 ? 2e9 : 5e8);
    expect(await update({ freeBytes })).toBe("disk-full");
    expect((await files()).map((file) => file.path)).toEqual(["a.md"]);
    expect(await update()).toBe("current");
    expect(await found("beans")).toEqual(["b.md"]);
  });

  test("skips creation on low disk space and removes oversized indexes", async () => {
    await write("a.md", "apples");
    await write("b.md", "beans");
    expect(await update({ freeBytes: async () => 5e8 })).toBe("disk-full");
    expect(existsSync(path)).toBe(false);
    for (const limits of [
      { files: 1, bytes: 1000 },
      { files: 10, bytes: 8 },
    ]) {
      await update();
      expect(existsSync(path)).toBe(true);
      expect(await update({ limits })).toBe("too-large");
      expect(existsSync(path)).toBe(false);
    }
  });

  test("removes the index if a file was deleted and cleanup needs more space", async () => {
    await write("a.md", "apples");
    await write("b.md", "beans");
    await update();
    const freeBytes = async () => 5e8;
    expect(await update({ freeBytes })).toBe("disk-full");
    expect(await found("beans")).toEqual(["b.md"]);
    await rm(join(nest, "b.md"));
    expect(await update({ freeBytes })).toBe("disk-full");
    expect(existsSync(path)).toBe(false);
  });

  test.if(process.platform === "linux")(
    "removes an index when the Nest's access changes, even without room for a new one",
    async () => {
      await write("a.md", "apples");
      await chmod(nest, 0o750);
      await update();
      await chmod(nest, 0o700);
      expect(await update({ freeBytes: async () => 5e8 })).toBe("disk-full");
      expect(existsSync(path)).toBe(false);
    },
  );

  test("removes deleted words from the database and WAL within a day", async () => {
    await write("a.md", "zebrafishword");
    await write("b.md", "beans");
    await update();
    const bytes = async () =>
      Buffer.concat([await readFile(path), await readFile(`${path}-wal`)]).toString("latin1");
    expect(await bytes()).toContain("zebrafishword");

    await rm(join(nest, "a.md"));
    const deletedAt = Date.now();
    await update({ now: () => deletedAt });
    expect(await found("zebrafishword")).toEqual([]);
    await update({ now: () => deletedAt + 13 * HOUR_MS });
    expect(await bytes()).not.toContain("zebrafishword");
    expect(await found("beans")).toEqual(["b.md"]);
  });

  test.if(process.platform === "linux")("shares only files the Nest's group can open", async () => {
    await chmod(nest, 0o750);
    await write("open.md", "beans");
    await write("closed.md", "beans");
    await write("closed/open.md", "beans");
    await chmod(join(nest, "open.md"), 0o640);
    await chmod(join(nest, "closed.md"), 0o600);
    await chmod(join(nest, "closed"), 0o700);
    await update();
    expect(await found("beans")).toEqual(["open.md"]);
    await chmod(nest, 0o700);
    await update();
    expect(await found("beans")).toEqual(["closed.md", "closed/open.md", "open.md"]);
  });

  test.if(process.platform === "linux")("checks the file's own group", async () => {
    await chmod(nest, 0o750);
    await write("a.md", "beans");
    const file = join(nest, "a.md");
    const { uid: owner, gid: group } = await stat(file);
    const { isOpenToReaders } = await nestAccess(nest);
    const isOpen = (mode: number, ofGroup: number) =>
      isOpenToReaders?.(file, { kind: "file", mode, owner, group: ofGroup });
    expect(await isOpen(0o640, group)).toBe(true);
    expect(await isOpen(0o640, group + 1)).toBe(false);
    expect(await isOpen(0o644, group + 1)).toBe(true);
  });

  test.if(process.platform === "linux" && Bun.which("setfacl") !== null)(
    "omits files whose access lists could exclude an index reader",
    async () => {
      const setList = (entry: string, name: string) =>
        execFileSync("setfacl", ["-m", entry, join(nest, name)]);
      await chmod(nest, 0o750);
      setList("u:12345:rx", ".");
      for (const name of ["listed.md", "unlisted.md", "refused.md"]) {
        await write(name, "beans");
        await chmod(join(nest, name), 0o640);
      }
      setList("u:12345:r", "listed.md");
      setList("u:12345:r", "refused.md");
      setList("u:12346:-", "refused.md");
      await update();
      expect(await found("beans")).toEqual(["listed.md"]);
    },
  );
});

describe("updateWordIndexes", () => {
  const git = (folder: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", ...args], {
      cwd: folder,
      stdio: "ignore",
    });

  async function updated(repositories: boolean) {
    const names: string[] = [];
    for await (const { kind, name, result } of updateWordIndexes(home, {
      nestIds: new Set(),
      repositories,
    })) {
      names.push(`${kind} ${name}: ${typeof result === "string" ? result : "error"}`);
    }
    return names;
  }

  test("indexes repositories under repos, skips worktrees and removes stale indexes", async () => {
    await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));
    const [shop = "", tools = ""] = ["shop", "tools"].map((name) => join(home, "repos", name));
    for (const folder of [shop, tools]) {
      await mkdir(folder, { recursive: true });
      git(folder, "init", "-q");
      git(folder, "commit", "-q", "--allow-empty", "-m", "start");
    }
    git(shop, "worktree", "add", "-q", join(home, "repos", "shop-fix"));
    const inIndexes = async (folder: string) =>
      existsSync(wordIndexPath(home, await repositoryIndexId(folder)));

    expect((await updated(true)).sort()).toEqual([
      "repository shop: current",
      "repository tools: current",
    ]);
    expect(await inIndexes(shop)).toBe(true);
    expect(await inIndexes(join(home, "repos", "shop-fix"))).toBe(false);

    const toolsIndex = wordIndexPath(home, await repositoryIndexId(tools));
    await rm(tools, { recursive: true });
    // Only a repository update can tell which repositories are gone.
    expect(await updated(false)).toEqual([]);
    expect(existsSync(toolsIndex)).toBe(true);
    expect(await updated(true)).toEqual(["repository shop: current"]);
    expect(existsSync(toolsIndex)).toBe(false);
  });

  test("indexes repositories when the Home's repos folder is a symlink", async () => {
    await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));
    const shop = join(home, "code", "shop");
    await mkdir(shop, { recursive: true });
    git(shop, "init", "-q");
    await symlink(join(home, "code"), join(home, "repos"), "junction");
    expect(await updated(true)).toEqual(["repository shop: current"]);
    expect(existsSync(wordIndexPath(home, await repositoryIndexId(shop)))).toBe(true);
  });
});

describe("removeOldWordIndexes", () => {
  test("keeps newer local indexes for Nests still in the Home", async () => {
    await ensureWordIndexFolder(home);
    const folder = dirname(path);
    const gone = NEST_ID.replace(/1$/u, "2");
    const kept = [`${NEST_ID}.v2.sqlite`, `${NEST_ID}.v3.sqlite`, "notes.sqlite"];
    const removed = [`${NEST_ID}.v1.sqlite`, `${NEST_ID}.v1.sqlite-wal`, `${gone}.v2.sqlite`];
    for (const name of [...kept, ...removed]) await writeFile(join(folder, name), "");
    await removeOldWordIndexes(home, (id) => id === NEST_ID);
    for (const name of kept) expect(existsSync(join(folder, name))).toBe(true);
    for (const name of removed) expect(existsSync(join(folder, name))).toBe(false);
  });

  test.skipIf(!canLockFolders)(
    "leaves another computer's index in place if access is denied",
    async () => {
      const locked = join(dirname(dirname(path)), "0123456789ab");
      await mkdir(locked, { recursive: true });
      const file = join(locked, `${NEST_ID}.v1.sqlite`);
      await writeFile(file, "");
      for (const mode of [0o500, 0]) {
        await chmod(locked, mode);
        await removeOldWordIndexes(home, (id) => id === NEST_ID, Date.now() + 8 * 24 * HOUR_MS);
        await chmod(locked, 0o700);
        expect(existsSync(file)).toBe(true);
      }
    },
  );

  test("removes another computer's folder after a week without updates", async () => {
    await ensureWordIndexFolder(home);
    const search = dirname(dirname(path));
    const files = ["0123456789ab", "notes"].map((folder) =>
      join(search, folder, `${NEST_ID}.v1.sqlite`),
    );
    for (const file of files) {
      await mkdir(dirname(file));
      await writeFile(file, "");
    }
    const [other = "", notes = ""] = files;
    await removeOldWordIndexes(home, (id) => id === NEST_ID);
    expect(existsSync(other)).toBe(true);
    await removeOldWordIndexes(home, (id) => id === NEST_ID, Date.now() + 8 * 24 * HOUR_MS);
    expect(existsSync(dirname(other))).toBe(false);
    expect(existsSync(notes)).toBe(true);
  });
});
