import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { refreshNestCatalog } from "./catalog.js";
import { createNidoPageDocument } from "./page-metadata.js";
import { ContentReadError, readContent, type ReadContentOptions } from "./read.js";
import { moveToTrash } from "./trash.js";
import {
  findTrashedById,
  findTrashedForId,
  readContentOrTrashed,
  readTrashedItem,
  type ContentReadWithTrash,
} from "./trash-read.js";
import { createTrashedIdIndex } from "./trash-id-index.js";
import { TRASH_RELATIVE_DIR } from "./trash-state.js";
import { TrashEntrySchema, TrashError } from "./trash-types.js";
import { ContentInspectError } from "./types.js";

const NOTES_ID = "019a4b2e-0000-7000-8000-0000000000b1";
const LETTER_ID = "019a4b2e-0000-7000-8000-0000000000b2";
const NEST_ID = "019a4b2e-0000-7000-8000-0000000000b3";
const UNKNOWN_ID = "019a4b2e-0000-7000-8000-0000000000bf";
const NOW = new Date("2026-12-10T09:14:03.120Z");
const LATER = new Date("2026-12-10T10:00:00.000Z");

let dir = "";
let home = "";
let nest = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-trash-read-"));
  home = join(dir, "home");
  nest = join(home, "nests", "notes");
  await mkdir(join(home, ".nido"), { recursive: true });
  await writeFile(
    join(home, ".nido", "home.json"),
    JSON.stringify({ version: 1, nests: [{ id: NEST_ID, slug: "notes", path: "nests/notes" }] }),
  );
  await mkdir(join(nest, ".nido"), { recursive: true });
  await writeFile(
    join(nest, ".nido", "nest.json"),
    JSON.stringify({ version: 1, id: NEST_ID, displayName: "notes", purpose: "personal" }),
  );
  await mkdir(join(nest, "inbox/receipts/2026"), { recursive: true });
  await mkdir(join(nest, "inbox/receipts/notes"), { recursive: true });
  await writeFile(join(nest, "inbox/draft.txt"), "Dear Sam,\n");
  await writeFile(join(nest, "inbox/receipts/scan.txt"), "scan\n");
  await writeFile(join(nest, "inbox/receipts/2026/jan.txt"), "january\n");
  await writeFile(
    join(nest, "inbox/receipts/notes/page.md"),
    createNidoPageDocument(NOTES_ID, "# Notes\n"),
  );
  await writeFile(join(nest, "inbox/receipts/notes/todo.md"), "# To do\n");
  await writeFile(join(nest, "inbox/letter.md"), createNidoPageDocument(LETTER_ID, "# Letter\n"));
  await writeFile(
    join(nest, "inbox/budget.nido-ref"),
    `schema: nido.reference.v1\ntarget:\n  id: ${UNKNOWN_ID}\n`,
  );
  await refreshNestCatalog(nest);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const trash = (path: string, now = NOW) =>
  moveToTrash(nest, path, { authority: "local-cli", now: () => now });
const trashPath = (...parts: string[]) => join(nest, TRASH_RELATIVE_DIR, ...parts);

/** Every file, folder and link under the Nest, `.nido` included, with each file's bytes. */
async function snapshot(): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const walk = async (folder: string): Promise<void> => {
    for (const name of await readdir(folder)) {
      const path = join(folder, name);
      const key = relative(nest, path).split(sep).join("/");
      const details = await lstat(path);
      if (details.isSymbolicLink()) found.set(key, "link");
      else if (details.isDirectory()) {
        found.set(key, "folder");
        await walk(path);
      } else found.set(key, (await readFile(path)).toString("base64"));
    }
  };
  await walk(nest);
  return found;
}

/** Runs a read, then checks that nothing in the Nest changed, whether it answered or threw. */
async function untouched<T>(read: () => Promise<T>): Promise<T> {
  const before = await snapshot();
  try {
    return await read();
  } finally {
    expect(await snapshot()).toEqual(before);
  }
}

const readAt = (path: string, options: ReadContentOptions = {}) =>
  untouched(() => readContentOrTrashed(nest, path, { ...options, nestRoot: nest }));
const readEntry = (id: string) => untouched(() => readTrashedItem(nest, id));

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected a rejection");
}

/** The answer without its trash fields, to compare with a live read. */
function withoutTrash(read: ContentReadWithTrash) {
  const { trash: _trash, trashedAtPath: _trashedAtPath, ...rest } = read;
  return rest;
}

describe("readContentOrTrashed", () => {
  test.each([
    ["a text file", "inbox/draft.txt"],
    ["a Page file", "inbox/letter.md"],
    ["a Page folder with its children", "inbox/receipts/notes"],
    ["a folder", "inbox/receipts"],
    ["a reference", "inbox/budget.nido-ref"],
  ])("reads %s from the trash as the live item read", async (_label, path) => {
    const live = await readContent(nest, path);
    const entry = await trash(path);

    const read = await readAt(path);

    expect(withoutTrash(read)).toEqual(live);
    expect(read.trash).toEqual({
      entryId: entry.id,
      path,
      trashedAt: NOW.toISOString(),
      expiresAt: null,
    });
    expect(read.trashedAtPath).toBeUndefined();
  });

  test("gives paths from the folder the read is rooted at", async () => {
    const live = await readContent(join(nest, "inbox"), "receipts");
    await trash("inbox/receipts");

    const read = await untouched(() =>
      readContentOrTrashed(join(nest, "inbox"), "receipts", { nestRoot: nest }),
    );

    expect(withoutTrash(read)).toEqual(live);
    expect(read.trash?.path).toBe("inbox/receipts");
  });

  test("reads the live item, and names the item trashed from the same path", async () => {
    const entry = await trash("inbox/draft.txt");
    await writeFile(join(nest, "inbox/draft.txt"), "Dear Alex,\n");

    const read = await readAt("inbox/draft.txt");

    expect(read).toMatchObject({ kind: "file", content: { kind: "text", text: "Dear Alex,\n" } });
    expect(read.trash).toBeUndefined();
    expect(read.trashedAtPath).toEqual([
      { entryId: entry.id, path: "inbox/draft.txt", trashedAt: NOW.toISOString(), expiresAt: null },
    ]);
  });

  test("reads the item trashed last from a path, and names the earlier one", async () => {
    const earlier = await trash("inbox/draft.txt");
    await writeFile(join(nest, "inbox/draft.txt"), "Dear Alex,\n");
    const later = await trash("inbox/draft.txt", LATER);

    const read = await readAt("inbox/draft.txt");

    expect(read).toMatchObject({ content: { kind: "text", text: "Dear Alex,\n" } });
    expect(read.trash?.entryId).toBe(later.id);
    expect(read.trashedAtPath?.map((mark) => mark.entryId)).toEqual([earlier.id]);
  });

  test("refuses a path inside a trashed folder, and answers `not-found` with nothing trashed", async () => {
    await trash("inbox/receipts");

    const inside = await caught(readAt("inbox/receipts/notes"));
    expect(inside).toBeInstanceOf(TrashError);
    expect(inside).toMatchObject({
      code: "inside-trashed-folder",
      message:
        "Unable to read `inbox/receipts/notes`: it's inside `inbox/receipts`, which is in the trash.",
    });

    const missing = await caught(readAt("inbox/nothing.txt"));
    expect(missing).toBeInstanceOf(ContentInspectError);
    expect(missing).toMatchObject({ code: "not-found" });
  });

  test("names the path as given and the trashed folder from the read's root", async () => {
    await trash("inbox/receipts");
    const fromInbox = (path: string) =>
      untouched(() => readContentOrTrashed(join(nest, "inbox"), path, { nestRoot: nest }));

    expect(await caught(fromInbox("receipts/notes"))).toMatchObject({
      code: "inside-trashed-folder",
      message: "Unable to read `receipts/notes`: it's inside `receipts`, which is in the trash.",
    });
    expect(await caught(fromInbox("./receipts/../receipts/notes"))).toMatchObject({
      message:
        "Unable to read `./receipts/../receipts/notes`: it's inside `receipts`, which is in the trash.",
    });
  });

  test("answers `not-found` for a missing path in a folder made again, and refuses inside an older trashed one", async () => {
    await trash("inbox/receipts/2026", NOW);
    await trash("inbox/receipts", LATER);
    await mkdir(join(nest, "inbox/receipts"));
    await writeFile(join(nest, "inbox/receipts/new.txt"), "new\n");

    const missing = await caught(readAt("inbox/receipts/typo.txt"));
    expect(missing).toBeInstanceOf(ContentInspectError);
    expect(missing).toMatchObject({ code: "not-found" });

    expect(await caught(readAt("inbox/receipts/2026/jan.txt"))).toMatchObject({
      code: "inside-trashed-folder",
      message:
        "Unable to read `inbox/receipts/2026/jan.txt`: it's inside `inbox/receipts/2026`, which is in the trash.",
    });
  });

  test("answers as `readContent` does with an empty trash, and with no trash folder", async () => {
    const live = await readContent(nest, "inbox/draft.txt");
    expect(await readAt("inbox/draft.txt")).toEqual(live);

    await trash("inbox/letter.md");
    await rm(trashPath(), { recursive: true });
    await mkdir(trashPath());
    expect(await readAt("inbox/draft.txt")).toEqual(live);
  });

  test("never looks in the trash for a path or a root outside the Nest", async () => {
    await trash("inbox/draft.txt");

    const leaving = await caught(readAt("../outside.txt"));
    expect(leaving).toBeInstanceOf(ContentInspectError);
    expect(leaving).toMatchObject({ code: "outside-root" });

    const outsideRoot = await caught(
      untouched(() =>
        readContentOrTrashed(home, "nests/notes/inbox/draft.txt", { nestRoot: nest }),
      ),
    );
    expect(outsideRoot).toBeInstanceOf(ContentInspectError);
    expect(outsideRoot).toMatchObject({ code: "not-found" });
  });

  test("reads a damaged entry by its name at the Nest's top", async () => {
    const entry = await trash("inbox/draft.txt");
    await writeFile(trashPath(entry.id, "entry.json"), "{ not json");

    const read = await readAt("draft.txt");

    expect(read).toMatchObject({
      kind: "file",
      node: { path: "draft.txt", parentPath: "." },
      content: { kind: "text", text: "Dear Sam,\n" },
      trash: { entryId: entry.id, path: null, trashedAt: null, expiresAt: null },
    });
    expect(await caught(readAt("inbox/draft.txt"))).toMatchObject({ code: "not-found" });
  });

  test("lists a trashed folder's files in a Nest under Git", async () => {
    await writeGitRepository(nest);
    await trash("inbox/receipts");

    const read = await readAt("inbox/receipts");

    expect(read.kind).toBe("container");
    if (read.kind !== "container") return;
    expect(read.presentation.children.map((child) => child.path)).toEqual([
      "inbox/receipts/2026",
      "inbox/receipts/notes",
      "inbox/receipts/scan.txt",
    ]);
  });

  test("answers as if the trash were empty when `.nido/trash` is a file", async () => {
    await writeFile(trashPath(), "not a folder");

    expect(await readAt("inbox/draft.txt")).toEqual(await readContent(nest, "inbox/draft.txt"));
    expect(await caught(readAt("inbox/gone.txt"))).toMatchObject({ code: "not-found" });
  });

  test("lists a symlink in a trashed folder and reads nothing through it", async () => {
    await writeFile(join(dir, "secret.txt"), "secret\n");
    await symlink(join(dir, "secret.txt"), join(nest, "inbox/receipts/link.txt"), "file");
    await trash("inbox/receipts");

    const read = await readAt("inbox/receipts");

    expect(read.kind).toBe("container");
    if (read.kind !== "container") return;
    expect(read.presentation.children).toContainEqual(
      expect.objectContaining({ entryKind: "symlink", path: "inbox/receipts/link.txt" }),
    );
    const error = await caught(readAt("inbox/receipts/link.txt"));
    expect(error).toMatchObject({ code: "inside-trashed-folder" });
  });

  test("refuses a trashed symlink as it refuses a live one", async () => {
    await symlink(join(nest, "inbox/receipts"), join(nest, "inbox/shortcut"), "dir");
    await trash("inbox/shortcut");

    const error = await caught(readAt("inbox/shortcut"));

    expect(error).toBeInstanceOf(ContentReadError);
    expect(error).toMatchObject({ reason: "it's a symlink" });
  });

  test("reads only inside the entry when its record names `../x`", async () => {
    const entry = await trash("inbox/draft.txt");
    const record = TrashEntrySchema.parse(
      JSON.parse(await readFile(trashPath(entry.id, "entry.json"), "utf8")),
    );
    await writeFile(trashPath(entry.id, "entry.json"), JSON.stringify({ ...record, name: "../x" }));

    // A record whose name isn't the item's makes the entry damaged. It answers to the item's own
    // name at the Nest's top folder, as it does in the list and for restore.
    const read = await readAt("draft.txt");

    expect(read).toMatchObject({
      node: { path: "draft.txt", name: "draft.txt" },
      content: { kind: "text", text: "Dear Sam,\n" },
    });
  });

  test("answers `not-found` when the entry goes between the list and the read", async () => {
    const entry = await trash("inbox/draft.txt");
    const itemFolder = trashPath(entry.id, "item");
    const fs: ReadContentOptions["fs"] = {
      ...nodeFileSystem,
      stat: async (path) => {
        if (path.startsWith(itemFolder))
          await rm(trashPath(entry.id), { recursive: true, force: true });
        return nodeFileSystem.stat(path);
      },
    };

    const error = await caught(
      readContentOrTrashed(nest, "inbox/draft.txt", { nestRoot: nest, fs }),
    );

    expect(error).toBeInstanceOf(ContentInspectError);
    expect(error).toMatchObject({ code: "not-found" });
  });
});

describe("readTrashedItem", () => {
  test("reads the entry's item where it was, with `trash` set", async () => {
    const entry = await trash("inbox/receipts/notes");

    const read = await readEntry(entry.id);

    expect(read).toMatchObject({
      kind: "page",
      node: {
        path: "inbox/receipts/notes",
        parentPath: "inbox/receipts",
        pagePath: "inbox/receipts/notes/page.md",
      },
      trash: { entryId: entry.id, path: "inbox/receipts/notes" },
    });
    if (read.kind !== "page") return;
    expect(read.body).toBe("# Notes\n");
    expect(read.children.map((child) => [child.path, child.parentPath])).toEqual([
      ["inbox/receipts/notes/todo.md", "inbox/receipts/notes"],
    ]);
  });

  test("answers `not-in-trash` for an unknown entry, an ID that isn't one, and no trash", async () => {
    for (const id of [UNKNOWN_ID, "../inbox"]) {
      expect(await caught(readEntry(id))).toMatchObject({
        code: "not-in-trash",
        message: "Unable to read the item: not found in trash",
      });
    }
    await trash("inbox/draft.txt");
    expect(await caught(readEntry(UNKNOWN_ID))).toMatchObject({ code: "not-in-trash" });
  });

  test("answers `trash-damaged` when `.nido/trash` is a file", async () => {
    await writeFile(trashPath(), "not a folder");

    const error = await caught(readEntry(UNKNOWN_ID));

    expect(error).toBeInstanceOf(TrashError);
    expect(error).toMatchObject({
      code: "trash-damaged",
      message:
        "Unable to read the item: this Nest's trash folder is damaged. To fix it, remove the file or link at `.nido/trash` in this Nest.",
    });
  });

  test("answers `not-in-trash` for an entry whose `item` is a file", async () => {
    const entry = await trash("inbox/draft.txt");
    await rm(trashPath(entry.id, "item"), { recursive: true });
    await writeFile(trashPath(entry.id, "item"), "not a folder");

    expect(await caught(readEntry(entry.id))).toMatchObject({ code: "not-in-trash" });
  });

  test("never reads an entry whose `item` is a symlink to a folder outside the Nest", async () => {
    const entry = await trash("inbox/draft.txt");
    await mkdir(join(dir, "outside"));
    await writeFile(join(dir, "outside", "draft.txt"), "outside\n");
    await rm(trashPath(entry.id, "item"), { recursive: true });
    await symlink(join(dir, "outside"), trashPath(entry.id, "item"), "dir");

    expect(await caught(readEntry(entry.id))).toMatchObject({ code: "not-in-trash" });
    expect(await caught(readAt("inbox/draft.txt"))).toMatchObject({ code: "not-found" });
  });
});

describe("findTrashedById", () => {
  test("finds the trashed item's own ID, and the ID of a Page inside a trashed folder", async () => {
    const letter = await trash("inbox/letter.md");
    const receipts = await trash("inbox/receipts");

    expect(await findTrashedById(home, LETTER_ID)).toMatchObject({
      nest: { id: NEST_ID },
      entry: { id: letter.id },
      own: true,
      path: "inbox/letter.md",
    });
    expect(await findTrashedById(home, NOTES_ID)).toMatchObject({
      entry: { id: receipts.id },
      own: false,
      path: "inbox/receipts/notes",
    });
    expect(await findTrashedById(home, UNKNOWN_ID)).toBeNull();
  });
});

describe("findTrashedForId", () => {
  test("finds a Page whose ID was written after the catalog last read it", async () => {
    const id = "019a4b2e-0000-7000-8000-0000000000b5";
    await writeFile(join(nest, "inbox/new.md"), createNidoPageDocument(id, "# New\n"));
    const entry = await trash("inbox/new.md");
    expect(await findTrashedForId(home, id)).toEqual({
      nestId: NEST_ID,
      trash: {
        entryId: entry.id,
        path: "inbox/new.md",
        trashedAt: NOW.toISOString(),
        expiresAt: null,
      },
    });
  });
});

describe("createTrashedIdIndex", () => {
  /** Counts the trash records read while `run` runs. */
  async function recordReads(run: () => Promise<unknown>): Promise<number> {
    const reads = spyOn(nodeFileSystem, "readRegularText");
    try {
      await run();
      return reads.mock.calls.filter(([path]) => path.endsWith("entry.json")).length;
    } finally {
      reads.mockRestore();
    }
  }

  test("reads the records once, and again only after the trash changes", async () => {
    const index = createTrashedIdIndex();
    const letter = await trash("inbox/letter.md");
    expect(await recordReads(() => index.find(home, LETTER_ID))).toBeGreaterThan(0);
    // Asked again, or for an ID the trash doesn't hold, it reads no record.
    expect(await recordReads(() => index.find(home, LETTER_ID))).toBe(0);
    expect(await recordReads(() => index.find(home, UNKNOWN_ID))).toBe(0);
    expect(await index.find(home, LETTER_ID)).toMatchObject({ entry: { id: letter.id } });

    const receipts = await trash("inbox/receipts", LATER);
    expect(await index.find(home, NOTES_ID)).toMatchObject({
      entry: { id: receipts.id },
      own: false,
    });
  });

  test("with a Nest's ID, looks in that Nest's trash only", async () => {
    const otherId = "019a4b2e-0000-7000-8000-0000000000b4";
    const other = join(home, "nests", "other");
    await mkdir(join(other, ".nido"), { recursive: true });
    await writeFile(
      join(other, ".nido", "nest.json"),
      JSON.stringify({ version: 1, id: otherId, displayName: "other", purpose: "personal" }),
    );
    await writeFile(
      join(home, ".nido", "home.json"),
      JSON.stringify({
        version: 1,
        nests: [
          { id: NEST_ID, slug: "notes", path: "nests/notes" },
          { id: otherId, slug: "other", path: "nests/other" },
        ],
      }),
    );
    await trash("inbox/letter.md");
    const index = createTrashedIdIndex();
    expect(await index.find(home, LETTER_ID, { nestId: otherId })).toBeNull();
    expect(await index.find(home, LETTER_ID, { nestId: NEST_ID })).toMatchObject({
      nest: { id: NEST_ID },
    });
    // Without one, or with one no Nest has, every Nest's trash.
    expect(await index.find(home, LETTER_ID)).toMatchObject({ nest: { id: NEST_ID } });
    expect(await index.find(home, LETTER_ID, { nestId: UNKNOWN_ID })).not.toBeNull();
  });
});
