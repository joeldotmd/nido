import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { canLockFolders } from "../testing/unreadable-folder.js";
import { createId } from "../utils/id.js";
import { openHistory, openHistoryForReading, withHistoryLock } from "./history-store.js";
import { saveSnapshot } from "./save-snapshot.js";
import {
  checkHistory,
  createTestHome,
  describeTestFile,
  listTestFiles,
  permissionsUnder,
  rejection,
  removeFolder,
  tempFolder,
  testDevice,
  withUmask,
  writeTestFile,
} from "./test-helpers.js";
import {
  openVersioning,
  openVersioningForReading,
  type OpenVersioningOptions,
  prepareHistoryFolders,
} from "./versioning-context.js";
import { nestHistoryPaths, versioningRoot } from "./versioning-paths.js";

const hasPermissions = process.platform !== "win32";
const device = testDevice();

let root: string;
let home: string;
let versioning: string;

beforeEach(async () => {
  root = await tempFolder("versioning");
  home = await createTestHome(root);
  versioning = versioningRoot(home);
});

afterEach(() => removeFolder(root));

const mode = async (path: string) => (await stat(path)).mode & 0o777;

/** Saves one version of a file only this account can read, and packs the history. */
async function saveSecret(options: Partial<OpenVersioningOptions> = {}) {
  const nest = join(home, "nests", "personal");
  await writeTestFile(nest, "secret.md", "secret\n");
  await chmod(join(nest, "secret.md"), 0o600);
  const { git, now } = await openVersioning(home, { ...options, device });
  const paths = nestHistoryPaths(home, createId());
  const { gitDir } = paths.main;
  await withHistoryLock(paths.lock, {}, async () => {
    await openHistory(git, gitDir);
    const save = async () =>
      saveSnapshot({
        git,
        history: paths.main,
        workTree: nest,
        wanted: await listTestFiles(nest, "secret.md"),
        keep: () => false,
        describe: (path) => describeTestFile(nest, path),
        message: "Saved changes\n",
        now: now(),
        evenIfUnchanged: true,
      });
    expect((await save()).status).toBe("saved");
    await git.run(["repack", "-a", "-d", "-q"], { gitDir });
    await git.run(["pack-refs", "--all"], { gitDir });
    expect((await save()).status).toBe("saved");
    // Measured while the lock is held, so it's checked too.
    if (hasPermissions) await expectNoOthersWrite();
  });
  await checkHistory(git, gitDir);
  return { git, paths };
}

/**
 * Check that neither group nor other permissions allow writes anywhere. On Linux,
 * the group bits also cap permissions for named users in inherited access lists.
 */
async function expectNoOthersWrite(): Promise<void> {
  const open = [...(await permissionsUnder(versioning))].filter(([, bits]) => (bits & 0o022) !== 0);
  expect(open).toEqual([]);
}

describe("openVersioning", () => {
  test("prepares the Home and can run again", async () => {
    for (let run = 0; run < 2; run += 1) {
      const context = await openVersioning(home, { device });
      expect(context).toMatchObject({ homePath: home, device });
      expect((await readdir(versioning)).sort()).toEqual([".gitignore", "home", "nests"]);
      expect(await readFile(join(versioning, ".gitignore"), "utf8")).toBe("*\n");
    }
  });

  test("refuses a folder that isn't a Home", async () => {
    await rm(join(home, ".nido", "home.json"));
    const error = await rejection(openVersioning(home, { device }));
    expect(error).toMatchObject({ code: "home-invalid", path: home });
    expect(await readdir(join(home, ".nido"))).toEqual([]);
  });

  test("refuses a file where its folders should be", async () => {
    await mkdir(versioning);
    await writeFile(join(versioning, "nests"), "");
    const error = await rejection(openVersioning(home, { device }));
    expect(error).toMatchObject({ code: "folder-invalid", path: join(versioning, "nests") });
  });

  test.skipIf(!canLockFolders)("names the folder it can't write to", async () => {
    await chmod(join(home, ".nido"), 0o555);
    try {
      const error = await rejection(openVersioning(home, { device }));
      expect(error).toMatchObject({ code: "write-denied" });
    } finally {
      await chmod(join(home, ".nido"), 0o755);
    }
  });

  test("finds a Nest's history again after the Nest moved", async () => {
    const { git, paths } = await saveSecret();
    await rename(join(home, "nests", "personal"), join(home, "nests", "moved"));
    const again = nestHistoryPaths(home, basename(paths.lock.stateDir));
    expect(await openHistory(git, again.main.gitDir)).toMatchObject({ status: "opened" });
  });
});

describe("openVersioningForReading", () => {
  test("writes nothing, with and without histories", async () => {
    const reader = await openVersioningForReading(home);
    expect(await readdir(join(home, ".nido"))).toEqual(["home.json"]);
    const { paths } = await saveSecret();
    const list = async () => (await readdir(versioning, { recursive: true })).sort();
    const before = await list();
    await openVersioningForReading(home);
    expect(await openHistoryForReading(reader.git, paths.main.gitDir)).toBe("opened");
    expect(await openHistoryForReading(reader.git, paths.deviceOnly.gitDir)).toBe("absent");
    expect(await list()).toEqual(before);
  });
});

describe.skipIf(!hasPermissions)("who can open the histories", () => {
  test.each([0o022, 0o002])("only this account by default, with umask %o", async (umask) => {
    await withUmask(umask, () => saveSecret());
    expect(await mode(versioning)).toBe(0o755);
    for (const name of ["nests", "home"]) expect(await mode(join(versioning, name))).toBe(0o700);
  });

  test.each([0o022, 0o002])("others may only read when that's on, with umask %o", async (umask) => {
    const { paths } = await withUmask(umask, () => saveSecret({ readableByOtherAccounts: true }));
    for (const name of ["nests", "home"]) expect(await mode(join(versioning, name))).toBe(0o755);
    for (const [path, bits] of await permissionsUnder(paths.main.gitDir)) {
      const readable = (await stat(path)).isDirectory() ? 0o755 : 0o444;
      expect([path, bits & readable]).toEqual([path, readable]);
    }
  });

  test("closes folders that were opened, and opens them again on request", async () => {
    await openVersioning(home, { device });
    const folders = ["nests", "home"].map((name) => join(versioning, name));
    for (const path of [versioning, ...folders]) await chmod(path, 0o777);
    await prepareHistoryFolders(home);
    expect(await mode(versioning)).toBe(0o755);
    for (const path of folders) expect(await mode(path)).toBe(0o700);
    await prepareHistoryFolders(home, { readableByOtherAccounts: true });
    for (const path of folders) expect(await mode(path)).toBe(0o755);
  });
});

/** Request full access for another account on the folder and on new entries through inheritance. */
function shareWithOtherAccount(folder: string): boolean {
  if (process.platform !== "linux" || Bun.which("setfacl") === null) return false;
  const rules = "d:u:nobody:rwx,d:m::rwx,u:nobody:rwx,m::rwx";
  return Bun.spawnSync(["setfacl", "-m", rules, folder]).exitCode === 0;
}

// Not every Linux system has `setfacl`, or a temp folder with access lists.
const probe = await tempFolder("access-list");
const hasAccessLists = shareWithOtherAccount(probe);
await removeFolder(probe);

describe.skipIf(!hasAccessLists)("an inherited access list for another account", () => {
  /** What the list really gives the other account, after its mask. */
  function otherAccountAccess(path: string): string {
    const { stdout } = Bun.spawnSync(["getfacl", "-pcE", path]);
    const lines = stdout.toString().split("\n");
    const rule = (start: string) => lines.find((line) => line.startsWith(start))?.slice(-3) ?? "";
    const mask = rule("mask::");
    const granted = rule("user:nobody:") || rule("other::");
    return [...granted]
      .filter((bit) => bit !== "-" && (mask === "" || mask.includes(bit)))
      .join("");
  }

  beforeEach(() => {
    expect(shareWithOtherAccount(join(home, ".nido"))).toBe(true);
  });

  test("gives no access by default", async () => {
    await saveSecret();
    expect(otherAccountAccess(join(versioning, "nests"))).toBe("");
    expect(otherAccountAccess(join(versioning, "home"))).toBe("");
  });

  test("gives only reading when others may read, also after packing", async () => {
    const { paths } = await saveSecret({ readableByOtherAccounts: true });
    const { gitDir } = paths.main;
    for (const path of [
      gitDir,
      join(gitDir, "objects"),
      join(gitDir, "refs"),
      join(gitDir, "info"),
    ]) {
      expect([path, otherAccountAccess(path)]).toEqual([path, "rx"]);
    }
    expect(otherAccountAccess(paths.lock.stateDir)).toBe("rx");
    for (const path of (await permissionsUnder(versioning)).keys()) {
      const access = otherAccountAccess(path);
      expect([path, access.includes("r"), access.includes("w")]).toEqual([path, true, false]);
    }
  });
});
