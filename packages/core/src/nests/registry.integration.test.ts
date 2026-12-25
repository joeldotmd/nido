import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import {
  adoptNest,
  NestChangeError,
  NOT_HOME_OWNER_MESSAGE,
  unregisterNest,
  type NestChangeFileSystem,
} from "./home-nests.js";
import { nestPlaceOwner } from "./nest-place-owner.js";
import {
  checkRegisterNest,
  lockHomeNestList,
  readHomeNestList,
  writeHomeNestList,
} from "./registry.js";

// Refusals and partial failures must preserve both the folder and `home.json`. Simulate ownership
// through stat so tests need no privileged changes.

const OWNER = 4242;
let home = "";
let folder = "";
let homeJson = "";

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "nido-registry-"));
  homeJson = join(home, ".nido", "home.json");
  folder = join(home, "nests", "demo");
  await mkdir(join(home, ".nido"));
  await writeFile(homeJson, JSON.stringify({ version: 1, nests: [] }, null, 2));
  await mkdir(join(folder, "inbox"), { recursive: true });
  await writeFile(join(folder, "today.md"), "# Today\n");
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** The real file system, with `home.json` owned by `OWNER`, and the steps a test wants to fail. */
function fileSystem(failRenameOf?: string, slowRenameOf?: string): NestChangeFileSystem {
  return {
    ...nodeFileSystem,
    async stat(path) {
      const entry = await nodeFileSystem.stat(path);
      return path === homeJson && entry ? { ...entry, owner: OWNER } : entry;
    },
    async rename(from, to) {
      if (to === failRenameOf) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
      if (to === slowRenameOf) await new Promise((resolve) => setTimeout(resolve, 100));
      return nodeFileSystem.rename(from, to);
    },
  };
}

const adopt = (overrides: Partial<Parameters<typeof adoptNest>[0]> = {}) =>
  adoptNest({
    homePath: home,
    folder,
    callerId: OWNER,
    platform: "linux",
    fs: fileSystem(),
    ...overrides,
  });

async function homeNests() {
  return JSON.parse(await readFile(homeJson, "utf8")).nests;
}

/** The folder's names, to show a refused run left nothing behind. */
const folderNames = async () => (await readdir(folder)).sort();

describe("the Home's owner", () => {
  test("is the owner of home.json, which stat reports", async () => {
    // The system the test runs on: Windows reports every owner as 0, so there it's not checked.
    const owner = await nestPlaceOwner(home);
    expect(owner.kind).toBe(process.platform === "win32" ? "unchecked" : "owner");
    if (process.platform !== "win32") {
      expect(owner).toEqual({ kind: "owner", id: process.getuid!() });
      expect((await nodeFileSystem.stat(homeJson))?.owner).toBe(process.getuid!());
    }
  });

  test("isn't checked on Windows, and a folder with no home.json isn't a Home", async () => {
    expect(await nestPlaceOwner(home, { platform: "win32" })).toEqual({ kind: "unchecked" });
    await rm(homeJson);
    expect(await nestPlaceOwner(home)).toEqual({ kind: "none" });
  });
});

describe("adding a folder as a Nest", () => {
  test("writes nest.json and archive/, then adds the Nest to an empty list", async () => {
    const result = await adopt({ slug: "demo", displayName: "Demo", purpose: "work" });
    expect(result.written).toBe(true);
    expect(await homeNests()).toEqual([
      { id: result.plan.nest.id, slug: "demo", path: "nests/demo" },
    ]);
    expect(await folderNames()).toEqual([".nido", "archive", "inbox", "today.md"]);
    expect(JSON.parse(await readFile(join(folder, ".nido", "nest.json"), "utf8"))).toMatchObject({
      id: result.plan.nest.id,
      displayName: "Demo",
      purpose: "work",
    });
  });

  test("keeps the Nest's ID through adopt, unregister and adopt", async () => {
    const first = await adopt();
    const removed = await unregisterNest({
      homePath: home,
      slug: "DEMO",
      callerId: OWNER,
      platform: "linux",
      fs: fileSystem(),
    });
    expect(removed.entry.id).toBe(first.plan.nest.id);
    expect(await homeNests()).toEqual([]);
    expect(await folderNames()).toEqual([".nido", "archive", "inbox", "today.md"]);
    const again = await adopt();
    expect(again.plan).toMatchObject({ keptNestJson: true, writes: [] });
    expect(again.entry.id).toBe(first.plan.nest.id);
  });

  test.each([
    ["an account that isn't the owner", { callerId: OWNER + 1 }, "not-owner"],
    ["root, when another account owns the Home", { callerId: 0 }, "not-owner"],
    ["a folder outside nests/", { folder: join(home, "elsewhere") }, "outside-nests"],
  ])("refuses %s, and writes nothing", async (_name, overrides, code) => {
    await mkdir(join(home, "elsewhere"));
    const error = await adopt(overrides).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(NestChangeError);
    expect(error).toMatchObject({ code });
    expect(await folderNames()).toEqual(["inbox", "today.md"]);
    expect(await homeNests()).toEqual([]);
  });

  test("refuses a caller who isn't the owner with the owner check's words", async () => {
    await expect(adopt({ callerId: 0 })).rejects.toThrow(NOT_HOME_OWNER_MESSAGE);
  });

  test("refuses a slug that's taken before writing anything", async () => {
    await writeFile(
      homeJson,
      JSON.stringify({
        version: 1,
        nests: [{ id: "0190f5a0-0000-7000-8000-0000000000bb", slug: "demo", path: "nests/demo" }],
      }),
    );
    await expect(adopt()).rejects.toMatchObject({ code: "slug-taken" });
    expect(await folderNames()).toEqual(["inbox", "today.md"]);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "refuses a home.json the account can't write, as it refuses another owner",
    async () => {
      await chmod(homeJson, 0o444);
      await expect(adopt()).rejects.toThrow(NOT_HOME_OWNER_MESSAGE);
      expect(await folderNames()).toEqual(["inbox", "today.md"]);
    },
  );

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "refuses a Home whose .nido the account can't write, before writing anything",
    async () => {
      await chmod(join(home, ".nido"), 0o555);
      try {
        const error = await adopt().catch((caught: unknown) => caught);
        expect(error).toMatchObject({ code: "not-owner", message: NOT_HOME_OWNER_MESSAGE });
        expect(await folderNames()).toEqual(["inbox", "today.md"]);
        const dry = await adopt({ dryRun: true });
        expect(dry.refusal).toBe(NOT_HOME_OWNER_MESSAGE);
      } finally {
        await chmod(join(home, ".nido"), 0o755);
      }
    },
  );

  test("refuses a folder with no home.json, saying it isn't a Home yet", async () => {
    await rm(homeJson);
    const error = await adopt().catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "not-a-home" });
    expect((error as Error).message).toContain(
      "isn't set up as a Home yet. Run `nido setup` first.",
    );
    expect(await folderNames()).toEqual(["inbox", "today.md"]);
  });

  test("undoes the folder's writes when home.json can't be written, and keeps what was there", async () => {
    const error = await adopt({ fs: fileSystem(homeJson) }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "file-error", cause: { code: "ENOSPC" } });
    expect((error as Error).message).toBe(
      `Unable to adopt \`${folder}\`: Nido couldn't finish: an unexpected error (ENOSPC).`,
    );
    expect(await folderNames()).toEqual(["inbox", "today.md"]);
    expect(await homeNests()).toEqual([]);
    expect((await readdir(join(home, ".nido"))).sort()).toEqual(["home.json"]);
  });

  test("a dry run by an account that isn't the owner lists the writes, refusal first, and writes nothing", async () => {
    const result = await adopt({ callerId: OWNER + 1, dryRun: true });
    expect(result).toMatchObject({
      refusal: NOT_HOME_OWNER_MESSAGE,
      written: false,
      entry: { slug: "demo", path: "nests/demo" },
    });
    expect(result.plan.writes.map((write) => write.path)).toEqual([
      ".nido",
      "archive",
      ".nido/nest.json",
    ]);
    expect(await folderNames()).toEqual(["inbox", "today.md"]);
  });
});

describe("the list's rules", () => {
  test("refuses a slug that isn't lowercase words joined by -", async () => {
    const error = await adopt({ slug: "Demo Notes" }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "invalid-slug" });
    expect(await folderNames()).toEqual(["inbox", "today.md"]);
  });

  test("refuses a Nest ID the list already has", async () => {
    const id = "0190f5a0-0000-7000-8000-0000000000dd";
    await writeFile(
      homeJson,
      JSON.stringify({ version: 1, nests: [{ id, slug: "copy", path: "nests/copy" }] }),
    );
    await mkdir(join(folder, ".nido"));
    await writeFile(
      join(folder, ".nido", "nest.json"),
      JSON.stringify({ version: 1, id, displayName: "Demo", purpose: "personal" }),
    );
    const error = await adopt().catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "id-taken" });
    expect((await homeNests()).map((nest: { slug: string }) => nest.slug)).toEqual(["copy"]);
  });

  test("refuses a --slug that isn't the folder's name", async () => {
    const error = await adopt({ slug: "other" }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "not-in-nests" });
    expect(await folderNames()).toEqual(["inbox", "today.md"]);
  });

  // `adopt` refuses a symlinked folder before this rule, so it's checked on its own here.
  test.skipIf(process.platform === "win32")(
    "refuses a folder whose real path isn't in the Home's nests folder",
    async () => {
      const elsewhere = join(home, "elsewhere");
      await mkdir(join(elsewhere, "demo"), { recursive: true });
      await rm(join(home, "nests"), { recursive: true });
      await symlink(elsewhere, join(home, "nests"), "dir");
      const list = await readHomeNestList(home);
      const error = await checkRegisterNest(home, list, {
        id: "0190f5a0-0000-7000-8000-0000000000ee",
        slug: "demo",
        folder: join(home, "nests", "demo"),
      }).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: "not-in-nests" });
    },
  );
});

describe("callers with their own file system", () => {
  test("checks real paths through the file system it's given", async () => {
    // Paths that exist only in the caller's file system, as in setup's own tests.
    const list = { metadata: { version: 1 as const, nests: [] }, revision: "" };
    const entry = await checkRegisterNest(
      "/virtual/home",
      list,
      {
        id: "0190f5a0-0000-7000-8000-000000000101",
        slug: "demo",
        folder: "/virtual/home/nests/demo",
      },
      { realpath: async (path) => path },
    );
    expect(entry).toEqual({
      id: "0190f5a0-0000-7000-8000-000000000101",
      slug: "demo",
      path: "nests/demo",
    });
  });

  test("writes the layout it's given into a new nest.json", async () => {
    await adopt({ layout: "grouped" });
    expect(JSON.parse(await readFile(join(folder, ".nido", "nest.json"), "utf8"))).toMatchObject({
      layout: "grouped",
    });
  });
});

describe("two changes at once", () => {
  // The rename here takes a while. Without the lock, both changes would pass the revision check and
  // the second rename would drop the first one's entry.
  test("two adopts both land on the list", async () => {
    const other = join(home, "nests", "other");
    await mkdir(join(other, "inbox"), { recursive: true });
    const fs = fileSystem(undefined, homeJson);
    const results = await Promise.all([adopt({ fs }), adopt({ folder: other, fs })]);
    expect(results.map((result) => result.written)).toEqual([true, true]);
    expect((await homeNests()).map((nest: { slug: string }) => nest.slug).sort()).toEqual([
      "demo",
      "other",
    ]);
  });

  test("an adopt and an unregister both apply", async () => {
    await adopt();
    const other = join(home, "nests", "other");
    await mkdir(join(other, "inbox"), { recursive: true });
    const fs = fileSystem(undefined, homeJson);
    await Promise.all([
      adopt({ folder: other, fs }),
      unregisterNest({ homePath: home, slug: "demo", callerId: OWNER, platform: "linux", fs }),
    ]);
    expect((await homeNests()).map((nest: { slug: string }) => nest.slug)).toEqual(["other"]);
    expect(await readdir(join(home, ".nido"))).toEqual(["home.json"]);
  });
});

// A lock left behind is taken over, but never from a process that's still running.
describe("the list's lock", () => {
  const lockPath = () => join(home, ".nido", "home.json.lock");
  const lockJson = (pid: number) =>
    `${JSON.stringify({ token: "earlier-change", pid, startedAt: new Date().toISOString() })}\n`;

  async function exitedPid(): Promise<number> {
    const child = Bun.spawn([process.execPath, "-e", ""]);
    await child.exited;
    return child.pid;
  }

  test("is taken over from a process that's gone", async () => {
    await writeFile(lockPath(), lockJson(await exitedPid()));
    expect((await adopt()).written).toBe(true);
    expect(await homeNests()).toHaveLength(1);
    expect(await readdir(join(home, ".nido"))).toEqual(["home.json"]);
  });

  test("is taken over when it stays empty", async () => {
    await writeFile(lockPath(), "");
    expect((await adopt()).written).toBe(true);
    expect(await homeNests()).toHaveLength(1);
    expect(await readdir(join(home, ".nido"))).toEqual(["home.json"]);
  });

  test("refuses as busy while a running process holds it, names it, and leaves it", async () => {
    const lock = lockJson(process.pid);
    await writeFile(lockPath(), lock);
    const error = await lockHomeNestList(home, nodeFileSystem, 100).catch(
      (caught: unknown) => caught,
    );
    expect(error).toMatchObject({
      code: "busy",
      message: `another change to the Home's Nest list is still running. Try again in a moment, or remove \`${lockPath()}\` if no other change is running.`,
    });
    expect(await readFile(lockPath(), "utf8")).toBe(lock);
  });

  // What Windows answers while the lock an earlier change let go of is still being deleted.
  function refusingCreates(times: number) {
    let refused = 0;
    return {
      ...nodeFileSystem,
      async writeTextExclusive(path: string, text: string) {
        if (refused < times) {
          refused += 1;
          throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
        }
        return nodeFileSystem.writeTextExclusive(path, text);
      },
    };
  }

  test("on Windows, waits while a lock just let go of is still being deleted", async () => {
    const release = await lockHomeNestList(home, refusingCreates(3), 5000, "win32");
    // Sorted: macOS lists a folder in its own order.
    expect((await readdir(join(home, ".nido"))).sort()).toEqual(["home.json", "home.json.lock"]);
    await release();
    expect(await readdir(join(home, ".nido"))).toEqual(["home.json"]);
  });

  test("on Windows, refuses once the create is refused for longer than a delete takes", async () => {
    const error = await lockHomeNestList(home, refusingCreates(Infinity), 5000, "win32").catch(
      (caught: unknown) => caught,
    );
    expect(error).toMatchObject({ code: "EPERM" });
  });

  test("elsewhere, refuses a create the system refuses at once", async () => {
    const error = await lockHomeNestList(home, refusingCreates(1), 5000, "linux").catch(
      (caught: unknown) => caught,
    );
    expect(error).toMatchObject({ code: "EPERM" });
    expect(await readdir(join(home, ".nido"))).toEqual(["home.json"]);
  });
});

// Raw system errors never reach the person (`cli-output.md`): each says what, in plain words.
describe("system errors, in plain words", () => {
  const notWindowsOrRoot = test.skipIf(process.platform === "win32" || process.getuid?.() === 0);

  notWindowsOrRoot("a home.json the account can't read, in a dry run", async () => {
    await chmod(homeJson, 0o000);
    try {
      const error = await adopt({ dryRun: true }).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: "unreadable" });
      expect((error as Error).message).toBe(
        `Unable to adopt \`${folder}\`: \`${homeJson}\` can't be read (permission denied).`,
      );
    } finally {
      await chmod(homeJson, 0o644);
    }
  });

  notWindowsOrRoot(
    "a Home whose .nido the account can't enter, in adopt and unregister",
    async () => {
      await chmod(join(home, ".nido"), 0o000);
      try {
        for (const dryRun of [false, true]) {
          const adopted = await adopt({ dryRun }).catch((caught: unknown) => caught);
          expect(adopted).toMatchObject({
            code: "file-error",
            message: `Unable to adopt \`${folder}\`: Nido couldn't use \`${homeJson}\`: permission denied.`,
          });
          const unregistered = await unregisterNest({
            homePath: home,
            slug: "demo",
            callerId: OWNER,
            platform: "linux",
            fs: fileSystem(),
            dryRun,
          }).catch((caught: unknown) => caught);
          expect(unregistered).toMatchObject({
            code: "file-error",
            message: `Unable to unregister \`demo\`: Nido couldn't use \`${homeJson}\`: permission denied.`,
          });
        }
        expect(await folderNames()).toEqual(["inbox", "today.md"]);
      } finally {
        await chmod(join(home, ".nido"), 0o755);
      }
    },
  );

  test("a write the system refuses names the file, and undoes the folder's writes", async () => {
    const tempOf = join(home, ".nido");
    const fs: NestChangeFileSystem = {
      ...fileSystem(),
      async rename(from, to) {
        if (to === homeJson) {
          throw Object.assign(new Error(`EACCES: permission denied, rename '${from}'`), {
            code: "EACCES",
            path: from,
          });
        }
        return nodeFileSystem.rename(from, to);
      },
    };
    const error = await adopt({ fs }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "file-error" });
    expect((error as Error).message).toStartWith(
      `Unable to adopt \`${folder}\`: Nido couldn't use \`${tempOf}`,
    );
    expect((error as Error).message).toEndWith("`: permission denied.");
    expect((error as Error).message).not.toContain("EACCES");
    expect(await folderNames()).toEqual(["inbox", "today.md"]);
  });
});

describe("taking a Nest off the list", () => {
  test("refuses another account, and a name the list doesn't have", async () => {
    await adopt();
    const unregister = (slug: string, callerId: number) =>
      unregisterNest({ homePath: home, slug, callerId, platform: "linux", fs: fileSystem() });
    await expect(unregister("demo", 0)).rejects.toMatchObject({ code: "not-owner" });
    await expect(unregister("other", OWNER)).rejects.toMatchObject({ code: "not-registered" });
    expect(await homeNests()).toHaveLength(1);
  });
});

describe("writing the list", () => {
  test("refuses when home.json changed since it was read, and keeps that change", async () => {
    const list = await readHomeNestList(home);
    const theirs = JSON.stringify({ version: 1, nests: [] });
    await writeFile(homeJson, theirs);
    await expect(writeHomeNestList(home, list, { version: 1, nests: [] })).rejects.toMatchObject({
      code: "changed",
    });
    expect(await readFile(homeJson, "utf8")).toBe(theirs);
  });

  test("an interrupted write leaves the old file and no temp file", async () => {
    const before = await readFile(homeJson, "utf8");
    const list = await readHomeNestList(home);
    await expect(
      writeHomeNestList(home, list, { version: 1, nests: [] }, fileSystem(homeJson)),
    ).rejects.toThrow("disk full");
    expect(await readFile(homeJson, "utf8")).toBe(before);
    expect(await readdir(join(home, ".nido"))).toEqual(["home.json"]);
  });
});
