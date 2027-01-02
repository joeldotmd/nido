import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { loadBuiltinTemplates } from "../templates/loader.js";
import { readTemplatePageBody } from "../templates/materialize.js";
import { parseFrontmatter } from "../utils/frontmatter.js";
import { createItem, CreateItemError, NEW_PROJECT_TEMPLATES } from "./create-item.js";
import { runCollectionView } from "./fields/collection-run.js";
import { listItems } from "./listing.js";
import { ProtectedContentPathError } from "./mutation-safety.js";
import { readNidoPageMetadata } from "./page-metadata.js";

let dir = "";
let nest = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-create-item-"));
  nest = join(dir, "nest");
  await mkdir(join(nest, "docs"), { recursive: true });
  await writeFile(join(nest, "docs/notes.md"), "notes");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function refusal(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (error) {
    return error;
  }
  throw new Error("expected a refusal");
}

/** The code `run` is refused with, or `null` when it's refused some other way. */
async function refusalCode(run: Promise<unknown>): Promise<string | null> {
  const error = await refusal(run);
  return error instanceof CreateItemError ? error.code : null;
}

const fileError = (code: string) => Object.assign(new Error(code), { code });

/** The disk, but each call in `failing` fails with the file system code given. */
function failingFs(failing: Partial<Record<"stat" | "writeText" | "mkdir", string>>): FileSystem {
  const fail = (name: keyof typeof failing) => {
    const code = failing[name];
    if (code !== undefined) throw fileError(code);
  };
  return {
    ...nodeFileSystem,
    stat: async (path) => (fail("stat"), nodeFileSystem.stat(path)),
    writeText: async (path, text) => (fail("writeText"), nodeFileSystem.writeText(path, text)),
    mkdir: async (path) => (fail("mkdir"), nodeFileSystem.mkdir(path)),
    writeTextExclusive: undefined,
    mkdirExclusive: undefined,
  };
}

/** What `run` is refused with, as the API would answer it. */
async function refusedWith(run: Promise<unknown>): Promise<{ code: string; message: string }> {
  const error = await refusal(run);
  if (!(error instanceof CreateItemError)) throw error;
  return { code: error.code, message: error.message };
}

describe("createItem", () => {
  test("makes an Untitled Page in the folder, numbered when the name is taken", async () => {
    expect(await createItem(nest, { kind: "page", folder: "docs" })).toEqual({
      path: "docs/untitled",
    });
    const page = await readFile(join(nest, "docs/untitled/page.md"), "utf8");
    expect(parseFrontmatter(page).data.title).toBe("Untitled");
    expect(readNidoPageMetadata(page)).toMatchObject({ name: "untitled" });
    expect(await createItem(nest, { kind: "page", folder: "docs" })).toEqual({
      path: "docs/untitled-2",
    });
    const second = await readFile(join(nest, "docs/untitled-2/page.md"), "utf8");
    expect(parseFrontmatter(second).data.title).toBe("Untitled");
    expect(readNidoPageMetadata(second)).toMatchObject({ name: "untitled-2" });
  });

  test("saves a Page's title as typed and names its folder from it", async () => {
    expect(await createItem(nest, { kind: "page", folder: ".", name: "Trip: Plan B?" })).toEqual({
      path: "trip-plan-b",
    });
    const page = await readFile(join(nest, "trip-plan-b/page.md"), "utf8");
    expect(parseFrontmatter(page).data.title).toBe("Trip: Plan B?");
    expect(readNidoPageMetadata(page)).toMatchObject({ name: "trip-plan-b" });
  });

  test("names a Page's folder with the naming it's given", async () => {
    const naming = { separator: "_", lowercase: false } as const;
    expect(
      await createItem(nest, { kind: "page", folder: ".", name: "Kanban Board" }, { naming }),
    ).toEqual({ path: "Kanban_Board" });
  });

  test("refuses a Page whose title leaves no name, and writes nothing", async () => {
    expect(
      await refusedWith(createItem(nest, { kind: "page", folder: "docs", name: "?/:" })),
    ).toEqual({
      code: "invalid-name",
      message: "Unable to create `?/:`: the folder name would be empty",
    });
    expect((await readdir(join(nest, "docs"))).sort()).toEqual(["notes.md"]);
  });

  test("makes a Collection with one table view and no fields, named as a Page is", async () => {
    expect(await createItem(nest, { kind: "collection", folder: "docs" })).toEqual({
      path: "docs/untitled",
    });
    const page = await readFile(join(nest, "docs/untitled/page.md"), "utf8");
    expect(parseFrontmatter(page).data.title).toBe("Untitled");
    expect(readNidoPageMetadata(page)).toMatchObject({ name: "untitled" });
    const { collection, view, run } = await runCollectionView(nest, "docs/untitled");
    expect(collection).toMatchObject({ fields: [], issues: [] });
    expect(collection?.views).toEqual([view]);
    expect(view).toMatchObject({ name: "Table", layout: "table", show: [] });
    expect(run.items).toEqual([]);
    expect((await listItems(nest, "docs/untitled")).parent.modes[0]).toBe("collection");
    expect(
      await createItem(nest, { kind: "collection", folder: "docs", name: "Reading list" }),
    ).toEqual({ path: "docs/reading-list" });
  });

  test("makes a folder and an empty file at the Nest's top", async () => {
    expect(await createItem(nest, { kind: "folder", folder: ".", name: "photos" })).toEqual({
      path: "photos",
    });
    expect((await stat(join(nest, "photos"))).isDirectory()).toBe(true);
    expect(await createItem(nest, { kind: "file", folder: ".", name: "todo.txt" })).toEqual({
      path: "todo.txt",
    });
    expect(await readFile(join(nest, "todo.txt"), "utf8")).toBe("");
  });

  test("refuses a taken name and leaves the item there as it was", async () => {
    expect(
      await refusalCode(createItem(nest, { kind: "file", folder: "docs", name: "notes.md" })),
    ).toBe("name-taken");
    expect(await readFile(join(nest, "docs/notes.md"), "utf8")).toBe("notes");
  });

  test("says what has a taken name: a file, a folder, a Page or a Project", async () => {
    await mkdir(join(nest, "docs/drafts"));
    await createItem(nest, { kind: "page", folder: "docs", name: "Trip notes" });
    await createItem(nest, { kind: "project", folder: "docs", name: "Trip" });
    const existing = async (name: string) => {
      const error = await refusal(createItem(nest, { kind: "folder", folder: "docs", name }));
      return error instanceof CreateItemError ? [error.code, error.existing] : error;
    };
    expect(await existing("notes.md")).toEqual(["name-taken", "file"]);
    expect(await existing("drafts")).toEqual(["name-taken", "folder"]);
    expect(await existing("trip-notes")).toEqual(["name-taken", "page"]);
    expect(await existing("trip")).toEqual(["name-taken", "project"]);
  });

  test.each(["", "  ", ".", "..", "a/b", "a\\b", "x".repeat(256)])(
    "refuses the name %p",
    async (name) => {
      expect(await refusalCode(createItem(nest, { kind: "folder", folder: ".", name }))).toBe(
        "invalid-name",
      );
    },
  );

  test("refuses a folder that isn't there", async () => {
    expect(
      await refusalCode(createItem(nest, { kind: "file", folder: "gone", name: "a.txt" })),
    ).toBe("folder-not-found");
    expect(
      await refusalCode(createItem(nest, { kind: "file", folder: "docs/notes.md", name: "a.txt" })),
    ).toBe("folder-not-found");
  });

  test("never writes in .nido or .git", async () => {
    await mkdir(join(nest, ".git"));
    // The path refused is the folder when it's the folder, else the new item's: Web words each.
    const inGit = await refusal(createItem(nest, { kind: "folder", folder: ".git", name: "x" }));
    expect(inGit).toBeInstanceOf(ProtectedContentPathError);
    expect(inGit).toHaveProperty("message", "Unable to write in `.git`: `.git`");
    const named = await refusal(
      createItem(nest, { kind: "folder", folder: "docs", name: ".nido" }),
    );
    expect(named).toBeInstanceOf(ProtectedContentPathError);
    expect(named).toHaveProperty("message", "Unable to write in `.nido`: `docs/.nido`");
  });

  test("says why when the folder can't be written to or read", async () => {
    const denied = failingFs({ writeText: "EACCES", mkdir: "EACCES" });
    for (const item of [
      { kind: "file", folder: "docs", name: "n.txt" },
      { kind: "folder", folder: "docs", name: "sub" },
    ] as const) {
      expect(await refusedWith(createItem(nest, item, { fs: denied }))).toEqual({
        code: "not-permitted",
        message: `Unable to create \`${item.name}\`: you don't have the necessary permissions`,
      });
    }
    expect(
      await refusedWith(createItem(nest, { kind: "page", folder: "docs" }, { fs: denied })),
    ).toMatchObject({ code: "not-permitted" });
    expect(
      await refusedWith(
        createItem(
          nest,
          { kind: "file", folder: "docs", name: "n.txt" },
          {
            fs: failingFs({ stat: "EACCES" }),
          },
        ),
      ),
    ).toEqual({
      code: "not-permitted",
      message: "Unable to create in `docs`: you don't have the necessary permissions",
    });
    const busy = { fs: failingFs({ mkdir: "EBUSY" }) };
    expect(
      await refusal(createItem(nest, { kind: "folder", folder: "docs", name: "sub" }, busy)),
    ).toMatchObject({ code: "not-permitted", cause: { code: "EBUSY" } });
    expect(
      await refusedWith(
        createItem(
          nest,
          { kind: "file", folder: "docs", name: "n.txt" },
          {
            fs: failingFs({ writeText: "ENOSPC" }),
          },
        ),
      ),
    ).toEqual({
      code: "failed",
      message: "Unable to create `n.txt`: the file system returned `ENOSPC`",
    });
  });

  test("refuses a Page as taken when every numbered Untitled is taken", async () => {
    // Every name in `docs` starting with untitled is there, as a folder. Compared by name, as
    // Windows paths here mix `\` and `/`.
    const full: FileSystem = {
      ...nodeFileSystem,
      stat: async (path) =>
        basename(dirname(path)) === "docs" && basename(path).startsWith("untitled")
          ? { kind: "directory" }
          : nodeFileSystem.stat(path),
    };
    expect(
      await refusedWith(createItem(nest, { kind: "page", folder: "docs" }, { fs: full })),
    ).toEqual({
      code: "name-taken",
      message:
        "Unable to create `untitled`: no folder name was available after trying numbers 2 through 9999",
    });
  });

  test("takes a Page in folder form as the folder, and makes each kind inside it", async () => {
    const { path: page } = await createItem(nest, { kind: "page", folder: "docs" });
    expect(await createItem(nest, { kind: "page", folder: page })).toEqual({
      path: "docs/untitled/untitled",
    });
    expect(await createItem(nest, { kind: "folder", folder: page, name: "photos" })).toEqual({
      path: "docs/untitled/photos",
    });
    expect(await createItem(nest, { kind: "file", folder: page, name: "todo.txt" })).toEqual({
      path: "docs/untitled/todo.txt",
    });
    expect(await readFile(join(nest, "docs/untitled/untitled/page.md"), "utf8")).toContain("nido:");
    // The Page around them is left as it was.
    expect(await readFile(join(nest, "docs/untitled/page.md"), "utf8")).toContain("nido:");
  });

  test("refuses a plain Markdown file as the folder", async () => {
    expect(await refusalCode(createItem(nest, { kind: "page", folder: "docs/notes.md" }))).toBe(
      "folder-not-found",
    );
    expect(await readFile(join(nest, "docs/notes.md"), "utf8")).toBe("notes");
  });

  test.each([...NEW_PROJECT_TEMPLATES])(
    "makes a Project from the %s template",
    async (template) => {
      expect(
        await createItem(nest, { kind: "project", folder: "docs", name: "Trip", template }),
      ).toEqual({ path: "docs/trip" });
      const page = await readFile(join(nest, "docs/trip/page.md"), "utf8");
      expect(readNidoPageMetadata(page)).toMatchObject({ role: "project" });
      const built = loadBuiltinTemplates().find(
        (candidate) =>
          candidate.frontmatter.type === "project" && candidate.frontmatter.subtype === template,
      )!;
      // Its text is the template's, under the name typed as its title, not the template's own.
      expect(parseFrontmatter(page).data.title).toBe("Trip");
      expect(page).toContain(readTemplatePageBody(built, "page.md")!.trim());
      expect(page).not.toMatch(/^# /mu);
    },
  );

  test("makes a General Project when no template is given, at the Nest's top", async () => {
    expect(await createItem(nest, { kind: "project", folder: ".", name: "Trip" })).toEqual({
      path: "trip",
    });
    expect(await readdir(join(nest, "trip"))).toContain("planning");
  });

  test("names a Project's folder from its title, saves both, and numbers a taken name", async () => {
    const garden = { kind: "project", folder: ".", name: "Garden Plan" } as const;
    expect(await createItem(nest, garden)).toEqual({ path: "garden-plan" });
    expect(await createItem(nest, garden)).toEqual({ path: "garden-plan-2" });
    const page = await readFile(join(nest, "garden-plan-2/page.md"), "utf8");
    expect(parseFrontmatter(page).data.title).toBe("Garden Plan");
    expect(readNidoPageMetadata(page)).toMatchObject({ role: "project", name: "garden-plan-2" });
  });

  test("makes a Project inside a Page and inside a Project", async () => {
    const { path: page } = await createItem(nest, { kind: "page", folder: ".", name: "Plans" });
    expect(await createItem(nest, { kind: "project", folder: page, name: "Trip" })).toEqual({
      path: "plans/trip",
    });
    expect(
      await createItem(nest, { kind: "project", folder: "plans/trip", name: "Day 1" }),
    ).toEqual({ path: "plans/trip/day-1" });
    const page1 = await readFile(join(nest, "plans/trip/day-1/page.md"), "utf8");
    expect(readNidoPageMetadata(page1)).toMatchObject({ role: "project" });
  });

  test("refuses a Project with no name, a name that leaves none or a missing folder", async () => {
    expect(await refusedWith(createItem(nest, { kind: "project", folder: "." }))).toEqual({
      code: "invalid-name",
      message: "Unable to create: enter a name",
    });
    expect(
      await refusedWith(createItem(nest, { kind: "project", folder: "docs", name: "..." })),
    ).toEqual({
      code: "invalid-name",
      message: "Unable to create `...`: the folder name would be empty",
    });
    // A taken name is numbered, and what has it is left as it was.
    expect(await createItem(nest, { kind: "project", folder: "docs", name: "notes.md" })).toEqual({
      path: "docs/notes.md-2",
    });
    expect(await readFile(join(nest, "docs/notes.md"), "utf8")).toBe("notes");
    expect(
      await refusedWith(createItem(nest, { kind: "project", folder: "gone", name: "Trip" })),
    ).toEqual({
      code: "folder-not-found",
      message: "Unable to create: the folder `gone` doesn't exist",
    });
    expect(
      await refusedWith(createItem(nest, { kind: "project", folder: ".", name: "a/b" })),
    ).toEqual({ code: "invalid-name", message: "Unable to create `a/b`: not a valid name" });
    expect(
      await refusedWith(
        createItem(
          nest,
          { kind: "project", folder: "docs", name: "Trip" },
          {
            fs: failingFs({ writeText: "EACCES", mkdir: "EACCES" }),
          },
        ),
      ),
    ).toEqual({
      code: "not-permitted",
      message: "Unable to create `Trip`: you don't have the necessary permissions",
    });
  });

  describe("a Project whose template fails partway", () => {
    /** The disk, but `fails(path)` makes that folder or file fail with `ENOSPC`. */
    const fullAt = (fails: (path: string) => boolean): FileSystem => ({
      ...nodeFileSystem,
      mkdir: async (path) => {
        if (fails(path)) throw fileError("ENOSPC");
        return nodeFileSystem.mkdir(path);
      },
      writeTextExclusive: async (path, text, mode) => {
        if (fails(path)) {
          // A full disk can leave the start of the file behind.
          await nodeFileSystem.writeText(path, text.slice(0, 3));
          throw fileError("ENOSPC");
        }
        return nodeFileSystem.writeTextExclusive!(path, text, mode);
      },
    });
    const trip = { kind: "project", folder: "docs", name: "Trip" } as const;

    test.each([
      ["a template folder", (path: string) => basename(path) === "planning"],
      ["a template file", (path: string) => basename(path) === "tasks.md"],
    ])("leaves nothing when %s can't be made, and a retry works", async (_, fails) => {
      const warned: string[] = [];
      expect(
        await refusedWith(
          createItem(nest, trip, { fs: fullAt(fails), warn: (line) => warned.push(line) }),
        ),
      ).toMatchObject({
        code: "failed",
        message: "Unable to create `Trip`: the file system returned `ENOSPC`",
      });
      expect(await readdir(join(nest, "docs"))).toEqual(["notes.md"]);
      expect(warned).toEqual([]);
      expect(await createItem(nest, trip)).toEqual({ path: "docs/trip" });
      expect(await readdir(join(nest, "docs/trip/planning"))).toContain("tasks.md");
    });

    test("keeps what another writer put in the Project's folder meanwhile, and logs it", async () => {
      const warned: string[] = [];
      const fs = fullAt((path) => basename(path) === "tasks.md");
      const racing: FileSystem = {
        ...fs,
        mkdir: async (path) => {
          await fs.mkdir(path);
          if (basename(path) === "planning") await writeFile(join(path, "mine.txt"), "mine");
        },
      };
      expect(
        await refusedWith(
          createItem(nest, trip, { fs: racing, warn: (line) => warned.push(line) }),
        ),
      ).toMatchObject({ code: "failed" });
      expect(await readFile(join(nest, "docs/trip/planning/mine.txt"), "utf8")).toBe("mine");
      expect(await readdir(join(nest, "docs/trip/planning"))).toEqual(["mine.txt"]);
      expect(warned).toHaveLength(1);
      expect(warned[0]).toContain("ENOTEMPTY");
    });

    test("throws the template's error, not the cleanup's, and logs the cleanup's", async () => {
      const warned: string[] = [];
      const fs: FileSystem = {
        ...fullAt((path) => basename(path) === "planning"),
        removeFile: async () => {
          throw fileError("EBUSY");
        },
      };
      expect(
        await refusedWith(createItem(nest, trip, { fs, warn: (line) => warned.push(line) })),
      ).toEqual({
        code: "failed",
        message: "Unable to create `Trip`: the file system returned `ENOSPC`",
      });
      expect(warned).toHaveLength(1);
      expect(warned[0]).toContain("EBUSY");
    });
  });
});

test("removes a new page or file when writing its text fails halfway", async () => {
  const fs: FileSystem = {
    ...nodeFileSystem,
    writeTextExclusive: async (path, text, mode) => {
      await nodeFileSystem.writeTextExclusive!(path, text.slice(0, 2), mode);
      throw fileError("ENOSPC");
    },
  };
  const before = await readdir(join(nest, "docs"));
  for (const item of [
    { kind: "page", folder: "docs", name: "Plan" },
    { kind: "file", folder: "docs", name: "plan.txt" },
  ] as const) {
    expect(await refusalCode(createItem(nest, item, { fs, body: "text" }))).toBe("failed");
  }
  expect(await readdir(join(nest, "docs"))).toEqual(before);
});
