import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fsPromises from "node:fs/promises";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as catalog from "./catalog.js";
import { listTrash } from "./trash.js";
import { restoreFromTrash } from "./trash-restore.js";
import { findUploadClashes } from "./upload-clashes.js";
import { UploadError, UploadIncompleteError } from "./upload-names.js";
import { z } from "zod";
import type { ChangeSender } from "./change-sender.js";
import {
  UPLOAD_RECORDS_RELATIVE_DIR,
  UploadRecordSchema,
  type UploadRecord,
} from "./upload-record.js";
import { parseUploadPlan, receiveUpload, type UploadFile, type UploadPlan } from "./upload.js";

const replacedSchema = z.object({
  path: z.string(),
  kind: z.enum(["file", "folder"]),
  size: z.number().optional(),
  items: z.number().optional(),
  by: z.enum(["replace", "merge"]),
  trashEntryId: z.string().optional(),
  digest: z.string().nullable().optional(),
});
const uploadRecordSchema = z.object({
  schema: z.literal("nido.upload-audit.v2"),
  id: z.string(),
  principal: z.literal("local-owner"),
  authority: z.enum(["local-interactive", "local-scripted", "local-api", "local-cli"]),
  sender: z.custom<ChangeSender | null>(),
  folder: z.string(),
  startedAt: z.string(),
  completedAt: z.string(),
  outcome: z.enum(["complete", "failed"]),
  files: z.number(),
  replaced: z.array(replacedSchema),
  added: z.array(z.object({ path: z.string(), digest: z.string().nullable() })),
});

let dir = "";
let nest = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-upload-"));
  nest = join(dir, "nest");
  await mkdir(join(nest, "docs/photos"), { recursive: true });
  await mkdir(join(nest, ".git"), { recursive: true });
  await mkdir(join(nest, ".nido"), { recursive: true });
  await writeFile(join(nest, "docs/report.pdf"), "old report");
  await writeFile(join(nest, "docs/photos/old.png"), "old photo");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function* bytesOf(text: string): AsyncGenerator<Uint8Array> {
  yield Buffer.from(text);
}

async function* filesOf(files: Record<string, string>): AsyncGenerator<UploadFile> {
  for (const [path, text] of Object.entries(files)) yield { path, content: bytesOf(text) };
}

const upload = (plan: Partial<UploadPlan> & { folder: string }, files: Record<string, string>) =>
  receiveUpload(nest, parseUploadPlan(plan), filesOf(files), byApi);

const byApi = {
  authority: "local-api",
  now: () => new Date("2026-12-06T20:00:00.000Z"),
} as const;

/** The records uploads left in `.nido/audit/uploads`, oldest first. */
async function records(): Promise<UploadRecord[]> {
  const folder = join(nest, UPLOAD_RECORDS_RELATIVE_DIR);
  const names = await readdir(folder).catch(() => []);
  return Promise.all(
    names
      .sort()
      .map(async (name) =>
        uploadRecordSchema.parse(JSON.parse(await readFile(join(folder, name), "utf8"))),
      ),
  );
}

const failure = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

const read = (path: string) => readFile(join(nest, path), "utf8");

/** The folder's names, so a test can check no temp file was left behind. */
const namesIn = async (path: string) => (await readdir(join(nest, path))).sort();

describe("finding which uploaded names are taken", () => {
  test("lists each taken name, what has it, and the free name Keep both would use", async () => {
    await writeFile(join(nest, "docs/report (2).pdf"), "a copy");
    const clashes = await findUploadClashes(nest, "docs", [
      { name: "report.pdf", kind: "file" },
      { name: "photos", kind: "folder" },
      { name: "new.txt", kind: "file" },
    ]);
    expect(clashes).toEqual([
      { name: "report.pdf", existing: "file", keepBothName: "report (3).pdf" },
      { name: "photos", existing: "folder", keepBothName: "photos (2)" },
    ]);
  });

  test("never offers a free name the same upload uses", async () => {
    const clashes = await findUploadClashes(nest, "docs", [
      { name: "report.pdf", kind: "file" },
      { name: "report (2).pdf", kind: "file" },
    ]);
    expect(clashes).toEqual([
      { name: "report.pdf", existing: "file", keepBothName: "report (3).pdf" },
    ]);
  });

  test("never offers one free name for two clashes", async () => {
    await writeFile(join(nest, "docs/report (2).pdf"), "a copy");
    const clashes = await findUploadClashes(nest, "docs", [
      { name: "report.pdf", kind: "file" },
      { name: "report (2).pdf", kind: "file" },
    ]);
    expect(clashes.map((clash) => clash.keepBothName)).toEqual([
      "report (3).pdf",
      "report (4).pdf",
    ]);
  });

  test("offers a Keep both name that fits for a taken name near the length limit", async () => {
    const long = `${"a".repeat(250)}.txt`;
    await writeFile(join(nest, "docs", long), "old");
    const [clash] = await findUploadClashes(nest, "docs", [{ name: long, kind: "file" }]);
    expect(clash?.keepBothName).toBe(`${"a".repeat(247)} (2).txt`);
    const result = await upload(
      { folder: "docs", choices: { [long]: "keep-both" } },
      { [long]: "new" },
    );
    expect(result.items[0]?.path).toBe(`docs/${clash?.keepBothName}`);
    expect(await read(`docs/${clash?.keepBothName}`)).toBe("new");
  });

  test("works at the Nest's top level", async () => {
    expect(await findUploadClashes(nest, ".", [{ name: "docs", kind: "folder" }])).toEqual([
      { name: "docs", existing: "folder", keepBothName: "docs (2)" },
    ]);
  });

  test("refuses `.git`, paths, names given twice, and a folder that isn't one", async () => {
    const cases: [string, string, string][] = [
      [".", ".git", "protected"],
      [".git", "x", "protected"],
      ["docs", "a/b", "invalid-upload"],
      ["docs/report.pdf", "x", "invalid-upload"],
      ["missing", "x", "invalid-upload"],
      ["../outside", "x", "invalid-upload"],
    ];
    for (const [folder, name, code] of cases) {
      const error = await failure(findUploadClashes(nest, folder, [{ name, kind: "file" }]));
      expect(error).toBeInstanceOf(UploadError);
      expect(error).toMatchObject({ code });
    }
    const twice = await failure(
      findUploadClashes(nest, "docs", [
        { name: "a", kind: "file" },
        { name: "a", kind: "file" },
      ]),
    );
    expect(twice).toMatchObject({ code: "invalid-upload" });
  });
});

describe("merging an uploaded folder into a folder", () => {
  test("combines the folders, replacing files with the same name and keeping the rest", async () => {
    await mkdir(join(nest, "docs/photos/2026/.git"), { recursive: true });
    await writeFile(join(nest, "docs/photos/2026/.git/HEAD"), "ref");
    await writeFile(join(nest, "docs/photos/2026/beach.png"), "old beach");
    await writeFile(join(nest, "docs/photos/2026/kept.png"), "kept");
    const result = await upload(
      { folder: "docs", choices: { photos: "merge" }, folders: ["photos/empty"] },
      {
        "photos/old.png": "new photo",
        "photos/new.png": "added",
        "photos/2026/beach.png": "new beach",
      },
    );
    expect(result.items).toEqual([{ name: "photos", path: "docs/photos", outcome: "merged" }]);
    expect(result.replaced).toEqual(["docs/photos/2026/beach.png", "docs/photos/old.png"]);
    expect(await namesIn("docs/photos")).toEqual(["2026", "empty", "new.png", "old.png"]);
    expect(await read("docs/photos/old.png")).toBe("new photo");
    expect(await read("docs/photos/new.png")).toBe("added");
    expect(await namesIn("docs/photos/2026")).toEqual([".git", "beach.png", "kept.png"]);
    expect(await read("docs/photos/2026/beach.png")).toBe("new beach");
    expect(await read("docs/photos/2026/.git/HEAD")).toBe("ref");
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
    const trashEntryId = expect.any(String);
    const digest = expect.any(String);
    const [record] = await records();
    expect(record?.replaced).toEqual([
      {
        path: "docs/photos/2026/beach.png",
        kind: "file",
        size: "old beach".length,
        by: "merge",
        trashEntryId,
        digest,
      },
      {
        path: "docs/photos/old.png",
        kind: "file",
        size: "old photo".length,
        by: "merge",
        trashEntryId,
        digest,
      },
    ]);
    // What it added, for its undo: the folder `empty` and the file `new.png`.
    expect(record?.added).toEqual([
      { path: "docs/photos/empty", digest },
      { path: "docs/photos/new.png", digest },
    ]);
  });

  test("replaces a file with a folder, and a symlink without following it", async () => {
    await writeFile(join(nest, "docs/photos/album"), "a file");
    await mkdir(join(dir, "outside"));
    await writeFile(join(dir, "outside/keep.txt"), "outside");
    await symlink(join(dir, "outside"), join(nest, "docs/photos/linked"));
    const result = await upload(
      { folder: "docs", choices: { photos: "merge" } },
      { "photos/album/one.png": "one", "photos/linked/x.txt": "x" },
    );
    expect(result.items).toEqual([{ name: "photos", path: "docs/photos", outcome: "merged" }]);
    expect(await read("docs/photos/album/one.png")).toBe("one");
    expect(await namesIn("docs/photos/linked")).toEqual(["x.txt"]);
    expect(await readdir(join(dir, "outside"))).toEqual(["keep.txt"]);
    expect((await records())[0]?.replaced.map(({ path, kind }) => `${path} ${kind}`)).toEqual([
      "docs/photos/album file",
      "docs/photos/linked file",
    ]);
  });

  test("never replaces a folder with a file: leaves that file out and says so", async () => {
    await mkdir(join(nest, "docs/photos/notes/.git"), { recursive: true });
    await writeFile(join(nest, "docs/photos/notes/.git/HEAD"), "ref");
    await writeFile(join(nest, "docs/photos/notes/inner.txt"), "inner");
    const error = await failure(
      upload(
        { folder: "docs", choices: { photos: "merge", "other.txt": "replace" } },
        { "photos/notes": "now a file", "photos/new.png": "new", "other.txt": "other" },
      ),
    );
    expect(error).toBeInstanceOf(UploadIncompleteError);
    expect(error).toMatchObject({
      items: [{ name: "other.txt", path: "docs/other.txt", outcome: "created" }],
      failed: [
        { name: "photos", reason: "folder-in-place", path: "docs/photos/notes", partial: true },
      ],
    });
    expect(await namesIn("docs/photos/notes")).toEqual([".git", "inner.txt"]);
    expect(await read("docs/photos/notes/.git/HEAD")).toBe("ref");
    expect(await read("docs/photos/new.png")).toBe("new");
    // The Merge stopped partway: its record lists everything the upload added, though nothing
    // was replaced.
    expect(await records()).toMatchObject([
      {
        outcome: "failed",
        // Exclude `photos/notes` because a folder already occupies that path.
        files: 2,
        replaced: [],
        added: [{ path: "docs/photos/new.png" }, { path: "docs/other.txt" }],
      },
    ]);
  });

  test("a Merge that only meets a folder with a file isn't partial", async () => {
    await mkdir(join(nest, "docs/photos/notes"));
    const error = await failure(
      upload({ folder: "docs", choices: { photos: "merge" } }, { "photos/notes": "a file" }),
    );
    expect(error).toMatchObject({
      failed: [{ name: "photos", reason: "folder-in-place", path: "docs/photos/notes" }],
    });
    expect(error).not.toMatchObject({ failed: [{ partial: true }] });
  });

  test("a Merge that stops partway is marked partial", async () => {
    const realRename = fsPromises.rename;
    const rename = spyOn(fsPromises, "rename").mockImplementation(async (from, to) => {
      if (String(to).endsWith(join("photos", "b.png"))) {
        throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
      }
      return realRename(from, to);
    });
    try {
      const error = await failure(
        upload(
          { folder: "docs", choices: { photos: "merge" } },
          { "photos/a.png": "a", "photos/b.png": "b" },
        ),
      );
      expect(error).toMatchObject({
        items: [],
        failed: [{ name: "photos", reason: "disk-full", code: "ENOSPC", partial: true }],
      });
    } finally {
      rename.mockRestore();
    }
    expect(await namesIn("docs/photos")).toEqual(["a.png", "old.png"]);
  });

  test("refuses Merge on a file, or on a file and a folder, and changes nothing", async () => {
    const clashing: Record<string, string>[] = [
      { "report.pdf": "new" },
      { "report.pdf/a.txt": "a" },
      { photos: "a file" },
    ];
    for (const files of clashing) {
      const name = Object.keys(files)[0]!.split("/")[0]!;
      const error = await failure(upload({ folder: "docs", choices: { [name]: "merge" } }, files));
      expect(error).toMatchObject({
        code: "invalid-upload",
        message: expect.stringContaining("only a folder merges into a folder"),
      });
    }
    expect(await read("docs/report.pdf")).toBe("old report");
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
    expect(await namesIn("docs/photos")).toEqual(["old.png"]);
    expect(await records()).toEqual([]);
  });

  test("a Merge choice for a name that turns out free just saves it", async () => {
    const result = await upload(
      { folder: "docs", choices: { album: "merge" } },
      { "album/a.txt": "a" },
    );
    expect(result.items).toEqual([{ name: "album", path: "docs/album", outcome: "created" }]);
  });
});

describe("what Replace and Merge replace", () => {
  const trashed = async () =>
    (await listTrash(nest))
      .map(({ id, path }) => ({ id, path }))
      .sort((a, b) => ((a.path ?? "") < (b.path ?? "") ? -1 : 1));

  test("goes to trash, linked from the record, and can be restored", async () => {
    await mkdir(join(nest, "docs/photos/.git"), { recursive: true });
    await writeFile(join(nest, "docs/photos/.git/HEAD"), "ref");
    await upload(
      { folder: "docs", choices: { "report.pdf": "replace", photos: "replace" } },
      { "report.pdf": "new report", "photos/new.png": "new photo" },
    );
    const rows = await trashed();
    expect(rows.map((row) => row.path)).toEqual(["docs/photos", "docs/report.pdf"]);
    const [record] = await records();
    const linked = record?.replaced.map(({ path, trashEntryId }) => `${trashEntryId} ${path}`);
    expect(linked).toEqual([rows[1], rows[0]].map((row) => `${row?.id} ${row?.path}`));

    const photos = await restoreFromTrash(nest, rows[0]!.id, {
      authority: "local-api",
      ifTaken: "keep-both",
    });
    expect(photos.path).toBe("docs/photos (restored)");
    expect(await namesIn("docs/photos (restored)")).toEqual([".git", "old.png"]);
    expect(await read("docs/photos (restored)/.git/HEAD")).toBe("ref");
    await restoreFromTrash(nest, rows[1]!.id, { authority: "local-api", ifTaken: "replace" });
    expect(await read("docs/report.pdf")).toBe("old report");
    expect((await trashed()).map((row) => row.path)).toEqual(["docs/report.pdf"]);
  });

  test("goes to trash one file at a time on a Merge, a symlink without following it", async () => {
    await mkdir(join(dir, "outside"));
    await symlink(join(dir, "outside"), join(nest, "docs/photos/linked"));
    await upload(
      { folder: "docs", choices: { photos: "merge" } },
      { "photos/old.png": "new photo", "photos/linked/x.txt": "x" },
    );
    expect((await trashed()).map((row) => row.path)).toEqual([
      "docs/photos/linked",
      "docs/photos/old.png",
    ]);
    expect(await read("docs/photos/old.png")).toBe("new photo");
    expect(await readdir(join(dir, "outside"))).toEqual([]);
  });

  test("refreshes the catalog once per upload, however many items go to trash", async () => {
    await writeFile(join(nest, "docs/photos/a.png"), "old a");
    await writeFile(join(nest, "docs/photos/b.png"), "old b");
    await catalog.refreshNestCatalog(nest);
    const refresh = spyOn(catalog, "refreshNestCatalog");
    try {
      await upload(
        { folder: "docs", choices: { photos: "merge", "report.pdf": "replace" } },
        { "photos/a.png": "a", "photos/b.png": "b", "photos/old.png": "o", "report.pdf": "r" },
      );
      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      refresh.mockRestore();
    }
    expect((await trashed()).map((row) => row.path)).toEqual([
      "docs/photos/a.png",
      "docs/photos/b.png",
      "docs/photos/old.png",
      "docs/report.pdf",
    ]);
  });

  test("stays in place when it can't go to trash, and the item says why", async () => {
    await writeFile(join(nest, ".nido/trash"), "not a folder");
    const error = await failure(
      upload(
        { folder: "docs", choices: { "report.pdf": "replace", photos: "merge" } },
        { "report.pdf": "new report", "photos/old.png": "new photo", "a.txt": "a" },
      ),
    );
    const damaged = (path: string) =>
      `Unable to move \`${path}\` to trash: this Nest's trash folder is damaged. To fix it, remove the file or link at \`.nido/trash\` in this Nest.`;
    expect(error).toMatchObject({
      code: "upload-incomplete",
      items: [{ name: "a.txt", outcome: "created" }],
      failed: [
        {
          name: "report.pdf",
          reason: "other",
          message: damaged("docs/report.pdf"),
          trash: { code: "trash-damaged", refusal: { action: "trash", path: "docs/report.pdf" } },
        },
        { name: "photos", reason: "other", message: damaged("docs/photos/old.png") },
      ],
    });
    expect(await read("docs/report.pdf")).toBe("old report");
    expect(await read("docs/photos/old.png")).toBe("old photo");
    expect(await namesIn("docs")).toEqual(["a.txt", "photos", "report.pdf"]);
    expect(await namesIn("docs/photos")).toEqual(["old.png"]);
    expect(await records()).toMatchObject([
      { outcome: "failed", files: 1, replaced: [], added: [{ path: "docs/a.txt" }] },
    ]);
  });

  test("comes back from trash when the new item can't take its place", async () => {
    const realRename = fsPromises.rename;
    const rename = spyOn(fsPromises, "rename").mockImplementation(async (from, to) => {
      if (String(from).includes(".nido-") && String(to) === join(nest, "docs/report.pdf")) {
        throw Object.assign(new Error("permission denied"), { code: "EACCES" });
      }
      return realRename(from, to);
    });
    try {
      const error = await failure(
        upload({ folder: "docs", choices: { "report.pdf": "replace" } }, { "report.pdf": "new" }),
      );
      expect(error).toMatchObject({
        failed: [{ name: "report.pdf", reason: "not-allowed", code: "EACCES" }],
      });
    } finally {
      rename.mockRestore();
    }
    expect(await read("docs/report.pdf")).toBe("old report");
    expect(await trashed()).toEqual([]);
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
  });
});

describe("uploading", () => {
  test("saves files, and folders with their structure and empty folders", async () => {
    const result = await upload(
      { folder: "docs", folders: ["trip/empty"] },
      { "notes.txt": "notes", "trip/day1/beach.png": "beach", "trip/map.txt": "map" },
    );
    expect(result.items).toEqual([
      { name: "trip", path: "docs/trip", outcome: "created" },
      { name: "notes.txt", path: "docs/notes.txt", outcome: "created" },
    ]);
    expect(await read("docs/notes.txt")).toBe("notes");
    expect(await read("docs/trip/day1/beach.png")).toBe("beach");
    expect(await read("docs/trip/map.txt")).toBe("map");
    expect((await stat(join(nest, "docs/trip/empty"))).isDirectory()).toBe(true);
    expect(await namesIn("docs")).toEqual(["notes.txt", "photos", "report.pdf", "trip"]);
  });

  test("saves at the Nest's top level", async () => {
    const result = await upload({ folder: "." }, { "top.txt": "top" });
    expect(result.items).toEqual([{ name: "top.txt", path: "top.txt", outcome: "created" }]);
    expect(await read("top.txt")).toBe("top");
  });

  test("puts nothing in place when a name is taken and has no choice", async () => {
    const error = await failure(
      upload({ folder: "docs" }, { "report.pdf": "new report", "other.txt": "other" }),
    );
    expect(error).toBeInstanceOf(UploadError);
    expect(error).toMatchObject({
      code: "upload-clash",
      message: "Unable to upload: “report.pdf” is already taken.",
      clashes: [{ name: "report.pdf", existing: "file", keepBothName: "report (2).pdf" }],
    });
    expect(await read("docs/report.pdf")).toBe("old report");
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
  });

  test("under the Duplicate names setting's Keep both, keeps a taken name with no choice", async () => {
    const result = await receiveUpload(
      nest,
      parseUploadPlan({ folder: "docs", choices: { "other.txt": "cancel" } }),
      filesOf({ "report.pdf": "new report", "photos/new.png": "new photo", "other.txt": "x" }),
      { ...byApi, duplicateNames: "keep-both" },
    );
    expect(result.items).toEqual([
      { name: "report.pdf", path: "docs/report (2).pdf", outcome: "kept-both" },
      { name: "photos", path: "docs/photos (2)", outcome: "kept-both" },
      { name: "other.txt", path: "docs/other.txt", outcome: "cancelled" },
    ]);
    expect(await read("docs/report.pdf")).toBe("old report");
    expect(await read("docs/report (2).pdf")).toBe("new report");
    expect(await read("docs/photos (2)/new.png")).toBe("new photo");
    expect(await namesIn("docs")).toEqual(["photos", "photos (2)", "report (2).pdf", "report.pdf"]);
  });

  test("under the Duplicate names setting's Replace, sends a taken name with no choice to trash", async () => {
    const result = await receiveUpload(
      nest,
      parseUploadPlan({ folder: "docs", choices: { "other.txt": "cancel" } }),
      filesOf({ "report.pdf": "new report", "photos/new.png": "new photo", "other.txt": "x" }),
      { ...byApi, duplicateNames: "replace" },
    );
    expect(result.items).toEqual([
      { name: "report.pdf", path: "docs/report.pdf", outcome: "replaced" },
      { name: "photos", path: "docs/photos", outcome: "replaced" },
      { name: "other.txt", path: "docs/other.txt", outcome: "cancelled" },
    ]);
    expect(await read("docs/report.pdf")).toBe("new report");
    expect(await namesIn("docs/photos")).toEqual(["new.png"]);
    const [record] = await records();
    expect(record?.replaced).toEqual([
      expect.objectContaining({ path: "docs/report.pdf", by: "replace" }),
      expect.objectContaining({ path: "docs/photos", by: "replace" }),
    ]);
    expect(record?.replaced?.every((item) => typeof item.trashEntryId === "string")).toBe(true);
  });

  test("under Ask every time, refuses a taken name with no choice, as with no setting", async () => {
    const error = await failure(
      receiveUpload(
        nest,
        parseUploadPlan({ folder: "docs" }),
        filesOf({ "report.pdf": "new report" }),
        { ...byApi, duplicateNames: "ask" },
      ),
    );
    expect(error).toMatchObject({ code: "upload-clash" });
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
  });

  test("Replace swaps a file, and a whole folder, for the uploaded one", async () => {
    const result = await upload(
      { folder: "docs", choices: { "report.pdf": "replace", photos: "replace" } },
      { "report.pdf": "new report", "photos/new.png": "new photo" },
    );
    expect(result.items.map((item) => item.outcome)).toEqual(["replaced", "replaced"]);
    expect(await read("docs/report.pdf")).toBe("new report");
    expect(await namesIn("docs/photos")).toEqual(["new.png"]);
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
  });

  test("names each path whose item a Replace or a Merge sent to trash", async () => {
    const replaced: string[] = [];
    await receiveUpload(
      nest,
      parseUploadPlan({ folder: "docs", choices: { photos: "merge", "report.pdf": "replace" } }),
      filesOf({ "photos/old.png": "new photo", "photos/fresh.png": "f", "report.pdf": "r" }),
      { ...byApi, replaced: (path) => replaced.push(path) },
    );
    expect(replaced.sort()).toEqual(["docs/photos/old.png", "docs/report.pdf"]);
  });

  test("a Merge that stops partway names what it already sent to trash", async () => {
    await writeFile(join(nest, "docs/photos/a.png"), "old a");
    await writeFile(join(nest, "docs/photos/b.png"), "old b");
    const realRename = fsPromises.rename;
    const rename = spyOn(fsPromises, "rename").mockImplementation(async (from, to) => {
      if (String(to).endsWith(join("photos", "b.png"))) {
        throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
      }
      return realRename(from, to);
    });
    const replaced: string[] = [];
    try {
      await failure(
        receiveUpload(
          nest,
          parseUploadPlan({ folder: "docs", choices: { photos: "merge" } }),
          filesOf({ "photos/a.png": "a", "photos/b.png": "b" }),
          { ...byApi, replaced: (path) => replaced.push(path) },
        ),
      );
    } finally {
      rename.mockRestore();
    }
    expect(replaced).toContain("docs/photos/a.png");
  });

  test("Replace on a folder moves it whole to trash, a `.git` inside too, and keeps a record", async () => {
    await mkdir(join(nest, "docs/photos/.git"), { recursive: true });
    await writeFile(join(nest, "docs/photos/.git/HEAD"), "ref");
    await upload(
      { folder: "docs", choices: { "report.pdf": "replace", photos: "replace" } },
      { "report.pdf": "new", "photos/new.png": "new photo" },
    );
    expect(await namesIn("docs/photos")).toEqual(["new.png"]);
    const [record, ...others] = await records();
    expect(others).toEqual([]);
    expect(record).toMatchObject({
      principal: "local-owner",
      authority: "local-api",
      folder: "docs",
      startedAt: "2026-12-06T20:00:00.000Z",
      completedAt: "2026-12-06T20:00:00.000Z",
      outcome: "complete",
      replaced: [
        { path: "docs/report.pdf", kind: "file", size: "old report".length, by: "replace" },
        { path: "docs/photos", kind: "folder", items: 3, by: "replace" },
      ],
    });
  });

  test("records a plain upload, with everything it added and how many files that was", async () => {
    const sender = { kind: "browser", session: "s1", browser: "Safari on iPhone" } as const;
    await receiveUpload(
      nest,
      parseUploadPlan({
        folder: "docs",
        choices: { "report.pdf": "keep-both" },
        folders: ["trip/empty"],
      }),
      filesOf({ "report.pdf": "a", "new.txt": "b", "trip/days/one.md": "1", "trip/two.md": "2" }),
      { ...byApi, sender },
    );
    const digest = expect.any(String);
    expect(await records()).toMatchObject([
      {
        outcome: "complete",
        sender,
        files: 4,
        replaced: [],
        added: [
          { path: "docs/trip", digest },
          { path: "docs/report (2).pdf", digest },
          { path: "docs/new.txt", digest },
        ],
      },
    ]);
  });

  test("leaves no record of an upload that was cancelled", async () => {
    await upload(
      { folder: "docs", choices: { "report.pdf": "cancel", photos: "cancel" } },
      { "report.pdf": "a", "photos/new.png": "b" },
    );
    expect(await records()).toEqual([]);
  });

  test("a plain upload still succeeds when its record can't be written", async () => {
    await mkdir(join(nest, ".nido/audit"), { recursive: true });
    await writeFile(join(nest, UPLOAD_RECORDS_RELATIVE_DIR), "a file");
    const received = await receiveUpload(
      nest,
      parseUploadPlan({ folder: "docs" }),
      filesOf({ "new.txt": "b" }),
      byApi,
    );
    expect(received).toMatchObject({ changeId: null, items: [{ name: "new.txt" }] });
    expect(await read("docs/new.txt")).toBe("b");
  });

  test("reads a record from before Nido counted the files", () => {
    const old = {
      schema: "nido.upload-audit.v2",
      id: "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f70",
      folder: "docs",
      replaced: [],
      added: [],
    };
    expect(UploadRecordSchema.parse(old).files).toBeNull();
  });

  test("refuses an upload in a Nest with no `.nido`, where its journal goes, and changes nothing", async () => {
    await rm(join(nest, ".nido"), { recursive: true });
    const error = await failure(
      upload({ folder: "docs", choices: { "report.pdf": "replace" } }, { "report.pdf": "new" }),
    );
    expect(error).toBeInstanceOf(Error);
    expect(await read("docs/report.pdf")).toBe("old report");
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
  });

  test("Replace swaps a file for a folder of the same name", async () => {
    await upload(
      { folder: "docs", choices: { "report.pdf": "replace" } },
      { "report.pdf/a.txt": "a" },
    );
    expect(await read("docs/report.pdf/a.txt")).toBe("a");
  });

  test("Keep both saves the upload under a free name and leaves the old one", async () => {
    const result = await upload(
      { folder: "docs", choices: { "report.pdf": "keep-both", photos: "keep-both" } },
      { "report.pdf": "new report", "photos/new.png": "new photo" },
    );
    expect(result.items).toEqual([
      { name: "report.pdf", path: "docs/report (2).pdf", outcome: "kept-both" },
      { name: "photos", path: "docs/photos (2)", outcome: "kept-both" },
    ]);
    expect(await read("docs/report.pdf")).toBe("old report");
    expect(await read("docs/report (2).pdf")).toBe("new report");
    expect(await namesIn("docs/photos")).toEqual(["old.png"]);
    expect(await read("docs/photos (2)/new.png")).toBe("new photo");
  });

  test("Keep both skips a free name another uploaded item takes", async () => {
    const result = await upload(
      { folder: "docs", choices: { "report.pdf": "keep-both" } },
      { "report.pdf": "new report", "report (2).pdf": "second" },
    );
    expect(result.items).toEqual([
      { name: "report.pdf", path: "docs/report (3).pdf", outcome: "kept-both" },
      { name: "report (2).pdf", path: "docs/report (2).pdf", outcome: "created" },
    ]);
    expect(await read("docs/report (2).pdf")).toBe("second");
  });

  test("Cancel leaves the item out and uploads the rest", async () => {
    const result = await upload(
      { folder: "docs", choices: { "report.pdf": "cancel", photos: "cancel" } },
      { "report.pdf": "new report", "photos/new.png": "new", "notes.txt": "notes" },
    );
    expect(result.items).toEqual([
      { name: "notes.txt", path: "docs/notes.txt", outcome: "created" },
      { name: "report.pdf", path: "docs/report.pdf", outcome: "cancelled" },
      { name: "photos", path: "docs/photos", outcome: "cancelled" },
    ]);
    expect(await read("docs/report.pdf")).toBe("old report");
    expect(await namesIn("docs/photos")).toEqual(["old.png"]);
  });

  test("a choice for a name that turns out free just saves it", async () => {
    const result = await upload(
      { folder: "docs", choices: { "new.txt": "replace" } },
      { "new.txt": "new" },
    );
    expect(result.items).toEqual([{ name: "new.txt", path: "docs/new.txt", outcome: "created" }]);
  });

  test("refuses paths in `.git` or `.nido`, and leaves nothing behind", async () => {
    const protectedFiles: Record<string, string>[] = [
      { "code/.git/HEAD": "ref" },
      { ".nido/nest.json": "{}" },
    ];
    for (const files of protectedFiles) {
      const error = await failure(upload({ folder: "docs" }, { "a.txt": "a", ...files }));
      expect(error).toMatchObject({ code: "protected" });
      expect(error).toMatchObject({
        message: expect.stringMatching(/^Unable to write in “\.(git|nido)”: `docs\//u),
      });
    }
    expect(await failure(upload({ folder: ".git" }, { "a.txt": "a" }))).toMatchObject({
      code: "protected",
      refusal: { reason: "protected", path: ".git" },
    });
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
  });

  test("refuses a path given twice, or as a file and a folder, and leaves nothing behind", async () => {
    async function* twice(): AsyncGenerator<UploadFile> {
      yield* filesOf({ "a/b.txt": "1" });
      yield* filesOf({ "a/b.txt": "2" });
    }
    expect(
      await failure(receiveUpload(nest, parseUploadPlan({ folder: "docs" }), twice(), byApi)),
    ).toMatchObject({
      code: "invalid-upload",
    });
    expect(await failure(upload({ folder: "docs" }, { a: "file", "a/b": "folder" }))).toMatchObject(
      {
        code: "invalid-upload",
      },
    );
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
  });

  test("refuses an empty upload, a bad plan and a folder through a symlink", async () => {
    expect(await failure(upload({ folder: "docs" }, {}))).toMatchObject({ code: "invalid-upload" });
    expect(() => parseUploadPlan({ folder: "docs", choices: { a: "overwrite" } })).toThrow(
      UploadError,
    );
    expect(() => parseUploadPlan({ folder: "docs", extra: true })).toThrow(UploadError);
    await symlink(join(nest, "docs"), join(nest, "docs-link"));
    expect(await failure(upload({ folder: "docs-link/photos" }, { "a.txt": "a" }))).toMatchObject({
      code: "invalid-upload",
    });
  });

  test("refuses a name the file system finds too long, and leaves nothing behind", async () => {
    const long = `${"a".repeat(300)}.txt`;
    for (const files of [{ [long]: "a" }, { [`album/${long}`]: "a" }]) {
      const error = await failure(upload({ folder: "docs" }, files));
      expect(error).toBeInstanceOf(UploadError);
      expect(error).toMatchObject({ code: "invalid-upload" });
    }
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
  });

  test("records only what a Replace really replaced", async () => {
    async function* stagedGoMissing(): AsyncGenerator<UploadFile> {
      yield* filesOf({ "report.pdf": "new report", "photos/new.png": "new" });
      for (const name of await readdir(join(nest, "docs"))) {
        if (name.includes(".nido-")) await rm(join(nest, "docs", name), { recursive: true });
      }
    }
    const plan = parseUploadPlan({
      folder: "docs",
      choices: { "report.pdf": "replace", photos: "replace" },
    });
    const error = await failure(receiveUpload(nest, plan, stagedGoMissing(), byApi));
    expect(error).toMatchObject({
      code: "upload-incomplete",
      items: [],
      failed: [
        { name: "report.pdf", code: "ENOENT" },
        { name: "photos", code: "ENOENT" },
      ],
    });
    expect(await read("docs/report.pdf")).toBe("old report");
    expect(await namesIn("docs/photos")).toEqual(["old.png"]);
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
    expect(await records()).toEqual([]);
  });

  test("says which items didn't land, and why, when the disk fills while they arrive", async () => {
    async function* filling(): AsyncGenerator<UploadFile> {
      yield* filesOf({ "a.txt": "a" });
      yield {
        path: "album/b.txt",
        content: (async function* () {
          yield Buffer.from("part");
          throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
        })(),
      };
    }
    const error = await failure(
      receiveUpload(nest, parseUploadPlan({ folder: "docs" }), filling(), byApi),
    );
    expect(error).toBeInstanceOf(UploadIncompleteError);
    expect(error).toMatchObject({
      code: "upload-incomplete",
      items: [],
      failed: [
        { name: "a.txt", reason: "disk-full", code: "ENOSPC" },
        { name: "album", reason: "disk-full", code: "ENOSPC" },
      ],
    });
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
  });

  test("puts the other items in place when one can't land, and says which and why", async () => {
    async function* oneGoesMissing(): AsyncGenerator<UploadFile> {
      yield* filesOf({ "a.txt": "a", "b.txt": "b", "report.pdf": "new report" });
      // Every file has arrived; the staged `b.txt` vanishes before it's put in place.
      const staged = (await readdir(join(nest, "docs"))).find((name) => name.startsWith("b.txt."));
      await rm(join(nest, "docs", staged!));
    }
    const plan = parseUploadPlan({ folder: "docs", choices: { "report.pdf": "replace" } });
    const error = await failure(receiveUpload(nest, plan, oneGoesMissing(), byApi));
    expect(error).toMatchObject({
      code: "upload-incomplete",
      message: "Unable to upload “b.txt”: 2 of 3 items landed",
      items: [
        { name: "a.txt", path: "docs/a.txt", outcome: "created" },
        { name: "report.pdf", path: "docs/report.pdf", outcome: "replaced" },
      ],
      failed: [{ name: "b.txt", reason: "other", code: "ENOENT" }],
    });
    expect(await namesIn("docs")).toEqual(["a.txt", "photos", "report.pdf"]);
    expect(await read("docs/report.pdf")).toBe("new report");
    const [record] = await records();
    expect(record).toMatchObject({ outcome: "failed", files: 2 });
    expect(error).toMatchObject({ changeId: record?.id });
  });

  test("leaves nothing behind when a file's bytes fail partway", async () => {
    async function* broken(): AsyncGenerator<UploadFile> {
      yield* filesOf({ "first.txt": "first" });
      yield {
        path: "trip/second.txt",
        content: (async function* () {
          yield Buffer.from("part");
          throw new Error("connection lost");
        })(),
      };
    }
    const error = await failure(
      receiveUpload(nest, parseUploadPlan({ folder: "docs" }), broken(), byApi),
    );
    expect(error).toMatchObject({ message: "connection lost" });
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
  });

  test("leaves nothing behind when a file's bytes fail before its temp file opens", async () => {
    // The temp file is made before any bytes are read: one still opening when the upload gives up
    // would be made after the upload cleared its temp files, and stay.
    const namesWhenRead: string[][] = [];
    async function* broken(): AsyncGenerator<UploadFile> {
      yield {
        path: "cut.txt",
        content: (async function* () {
          namesWhenRead.push(await namesIn("docs"));
          yield Buffer.from("cut");
          throw new Error("connection lost");
        })(),
      };
    }
    const error = await failure(
      receiveUpload(nest, parseUploadPlan({ folder: "docs" }), broken(), byApi),
    );
    expect(error).toMatchObject({ message: "connection lost" });
    expect(namesWhenRead).toEqual([
      [expect.stringMatching(/^cut\.txt\.nido-.+\.tmp$/u), "photos", "report.pdf"],
    ]);
    expect(await namesIn("docs")).toEqual(["photos", "report.pdf"]);
  });
});
