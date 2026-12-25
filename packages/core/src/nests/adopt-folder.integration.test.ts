import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGitRepository } from "../testing/git-repository.js";
import {
  AdoptFolderError,
  checkAdoptFolder,
  undoAdoptFolder,
  writeAdoptFolder,
} from "./adopt-folder.js";

// Use real folders to verify that refused adoptions leave existing files untouched.

let dir = "";
let folder = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-adopt-folder-"));
  folder = join(dir, "notes");
  await mkdir(join(folder, "inbox"), { recursive: true });
  await writeFile(join(folder, "today.md"), "# Today\n");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const input = (path = folder) => ({
  folder: path,
  displayName: "Notes",
  purpose: "personal" as const,
});

/** Every path under `root`, with a hash of each file's bytes. */
async function snapshot(root: string): Promise<string[]> {
  const lines: string[] = [];
  async function walk(path: string, relative: string): Promise<void> {
    for (const name of (await readdir(path)).sort()) {
      const child = join(path, name);
      const childRelative = `${relative}${name}`;
      if ((await stat(child)).isDirectory()) {
        lines.push(`${childRelative}/`);
        await walk(child, `${childRelative}/`);
      } else {
        const hash = createHash("sha256")
          .update(await readFile(child))
          .digest("hex");
        lines.push(`${childRelative} ${hash}`);
      }
    }
  }
  await walk(root, "");
  return lines;
}

async function refusal(path = folder): Promise<AdoptFolderError> {
  const before = await snapshot(dir);
  const error = await checkAdoptFolder(input(path)).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(AdoptFolderError);
  expect(await snapshot(dir)).toEqual(before);
  return error as AdoptFolderError;
}

describe("checking a folder", () => {
  test("returns what a run would write, and writes nothing", async () => {
    const before = await snapshot(dir);
    const plan = await checkAdoptFolder(input(), {
      idFactory: () => "0190f5a0-0000-7000-8000-000000000001",
    });
    expect(await snapshot(dir)).toEqual(before);
    expect(plan).toMatchObject({
      folder,
      keptNestJson: false,
      nest: {
        version: 1,
        id: "0190f5a0-0000-7000-8000-000000000001",
        displayName: "Notes",
        purpose: "personal",
      },
      writes: [
        { kind: "folder", path: ".nido" },
        { kind: "folder", path: "archive" },
        { kind: "file", path: ".nido/nest.json" },
      ],
      topFolders: {
        inbox: { name: "inbox", exists: true },
        archive: { name: "archive", exists: false },
      },
    });
  });

  test("reports a repository, the ones below it, and Syncthing's marker", async () => {
    await writeGitRepository(folder);
    await mkdir(join(folder, "code", "app"), { recursive: true });
    await writeGitRepository(join(folder, "code", "app"));
    await mkdir(join(folder, ".stfolder"));
    expect(await checkAdoptFolder(input())).toMatchObject({
      repository: true,
      nestedRepositories: ["code/app"],
      syncthing: true,
    });
  });

  test.each([
    ["missing", "not-found", (path: string) => rm(path, { recursive: true })],
    [
      "a file",
      "not-a-folder",
      async (path: string) => {
        await rm(path, { recursive: true });
        await writeFile(path, "");
      },
    ],
    [
      "the top of a Home",
      "home-top",
      async (path: string) => {
        await mkdir(join(path, ".nido"));
        await writeFile(join(path, ".nido", "home.json"), '{"version":1,"nests":[]}');
      },
    ],
    [
      "a folder holding a Nest",
      "holds-nest",
      async (path: string) => {
        await mkdir(join(path, "inner", ".nido"), { recursive: true });
        await writeFile(join(path, "inner", ".nido", "nest.json"), "{}");
      },
    ],
    [
      "a folder with an invalid nest.json",
      "invalid-nest-json",
      async (path: string) => {
        await mkdir(join(path, ".nido"));
        await writeFile(join(path, ".nido", "nest.json"), '{"version":1}');
      },
    ],
    [
      "a folder with a file named archive",
      "top-folder-not-a-folder",
      (path: string) => writeFile(join(path, "archive"), ""),
    ],
    [
      "a folder with a file named Archive",
      "top-folder-not-a-folder",
      (path: string) => writeFile(join(path, "Archive"), ""),
    ],
    [
      "a folder with a file named INBOX",
      "top-folder-not-a-folder",
      async (path: string) => {
        await rm(join(path, "inbox"), { recursive: true });
        await writeFile(join(path, "INBOX"), "");
      },
    ],
  ])("refuses %s", async (_name, code, arrange) => {
    await arrange(folder);
    expect((await refusal()).code).toBe(code as AdoptFolderError["code"]);
  });

  test("refuses a .nido that's a file, saying so", async () => {
    await writeFile(join(folder, ".nido"), "");
    const error = await refusal();
    expect(error.code).toBe("invalid-nest-json");
    expect(error.message).toBe(`Unable to adopt \`${folder}\`: its \`.nido\` isn't a folder.`);
  });

  test("refuses a folder inside another Nest, or inside .nido or .git", async () => {
    await mkdir(join(dir, ".nido"));
    await writeFile(join(dir, ".nido", "nest.json"), "{}");
    expect((await refusal()).code).toBe("inside-nest");
    await rm(join(dir, ".nido"), { recursive: true });

    await mkdir(join(folder, ".git", "modules"), { recursive: true });
    expect((await refusal(join(folder, ".git", "modules"))).code).toBe("inside-excluded");
  });

  test("refuses a folder reached through a symlink", async () => {
    await symlink(folder, join(dir, "linked"), "dir");
    const error = await refusal(join(dir, "linked"));
    expect(error.code).toBe("symlink");
    expect(error.message).toContain("is a symlink");
  });

  // Only Linux can hold two names that differ only in capitals.
  test.skipIf(process.platform !== "linux")(
    "refuses Archive/ and archive/ together, naming both and saying what to do",
    async () => {
      await mkdir(join(folder, "Archive"));
      await mkdir(join(folder, "archive"));
      const error = await refusal();
      expect(error.code).toBe("top-folders-differ-in-capitals");
      expect(error.message).toBe(
        `Unable to adopt \`${folder}\`: \`Archive/\` and \`archive/\` differ only in capitals, so the Nest would break on Windows and macOS. Move what's in one into the other, remove the empty one, then run \`nido nest adopt\` again.`,
      );
    },
  );

  test.skipIf(process.platform !== "linux")(
    "names three folders that differ only in capitals as a list with the serial comma",
    async () => {
      await mkdir(join(folder, "ARCHIVE"));
      await mkdir(join(folder, "Archive"));
      await mkdir(join(folder, "archive"));
      const error = await refusal();
      expect(error.code).toBe("top-folders-differ-in-capitals");
      expect(error.message).toBe(
        `Unable to adopt \`${folder}\`: \`ARCHIVE/\`, \`Archive/\`, and \`archive/\` differ only in capitals, so the Nest would break on Windows and macOS. Move what's in the others into one of them, remove the empty ones, then run \`nido nest adopt\` again.`,
      );
    },
  );

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "refuses a folder with a subfolder it can't read, in plain words",
    async () => {
      await mkdir(join(folder, "private"));
      await chmod(join(folder, "private"), 0o000);
      try {
        const error = (await checkAdoptFolder(input()).catch(
          (caught: unknown) => caught,
        )) as AdoptFolderError;
        expect(error).toBeInstanceOf(AdoptFolderError);
        expect(error.code).toBe("unreadable");
        expect((await readdir(folder)).sort()).toEqual(["inbox", "private", "today.md"]);
        expect(error.message).toStartWith(
          `Unable to adopt \`${folder}\`: \`${join(folder, "private")}`,
        );
        expect(error.message).toEndWith("can't be read (permission denied).");
        expect(error.message).not.toContain("EACCES");
      } finally {
        await chmod(join(folder, "private"), 0o755);
      }
    },
  );

  test("doesn't look for Nests inside .git", async () => {
    await mkdir(join(folder, ".git", "nested", ".nido"), { recursive: true });
    await writeFile(join(folder, ".git", "nested", ".nido", "nest.json"), "{}");
    await expect(checkAdoptFolder(input())).resolves.toMatchObject({ keptNestJson: false });
  });
});

describe("writing a folder's Nest", () => {
  test("creates what's missing, leaves the rest, and changes no content", async () => {
    await writeFile(join(folder, "inbox", "idea.md"), "# Idea\n");
    const before = await snapshot(folder);
    const plan = await checkAdoptFolder(input());
    const written = await writeAdoptFolder(plan);

    expect(written.paths.map((write) => write.path)).toEqual([
      ".nido",
      "archive",
      ".nido/nest.json",
    ]);
    expect(await readdir(join(folder, "archive"))).toEqual([]);
    expect(JSON.parse(await readFile(join(folder, ".nido", "nest.json"), "utf8"))).toEqual(
      plan.nest,
    );
    const after = await snapshot(folder);
    expect(after.filter((line) => !line.startsWith(".nido") && line !== "archive/")).toEqual(
      before,
    );
  });

  test("uses an existing Archive/ and makes no archive/ beside it", async () => {
    await mkdir(join(folder, "Archive"));
    const plan = await checkAdoptFolder(input());
    expect(plan.topFolders.archive).toEqual({ name: "Archive", exists: true });
    await writeAdoptFolder(plan);
    expect((await readdir(folder)).sort()).toEqual([".nido", "Archive", "inbox", "today.md"]);
  });

  test("keeps a valid nest.json, with its ID", async () => {
    const existing = {
      version: 1,
      id: "0190f5a0-0000-7000-8000-0000000000aa",
      displayName: "Old name",
      purpose: "work",
    };
    await mkdir(join(folder, ".nido"));
    await writeFile(join(folder, ".nido", "nest.json"), JSON.stringify(existing));
    await mkdir(join(folder, "archive"));

    const plan = await checkAdoptFolder(input());
    expect(plan).toMatchObject({ keptNestJson: true, nest: existing, writes: [] });
    expect((await writeAdoptFolder(plan)).paths).toEqual([]);
  });

  test("undoes its own writes when one fails, and nothing that was there before", async () => {
    await mkdir(join(folder, ".nido"));
    const plan = await checkAdoptFolder(input());
    // Another process writes nest.json between the check and the write.
    await writeFile(join(folder, ".nido", "nest.json"), "theirs");
    await expect(writeAdoptFolder(plan)).rejects.toThrow();
    expect((await readdir(folder)).sort()).toEqual([".nido", "inbox", "today.md"]);
    expect(await readFile(join(folder, ".nido", "nest.json"), "utf8")).toBe("theirs");
  });

  test("undoing a run removes its nest.json, and its folders only if they're still empty", async () => {
    const written = await writeAdoptFolder(await checkAdoptFolder(input()));
    await writeFile(join(folder, "archive", "kept.md"), "# Kept\n");
    expect(await undoAdoptFolder(written)).toEqual(["archive"]);
    expect((await readdir(folder)).sort()).toEqual(["archive", "inbox", "today.md"]);
  });
});
