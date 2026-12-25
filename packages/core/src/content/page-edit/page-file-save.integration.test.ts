import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import type { PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { savePageFile, type PageFileSaveOptions } from "./page-file-save.js";
import { textRevision } from "./text-revision.js";

let nest = "";

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-page-save-"));
});

afterEach(async () => {
  await chmod(join(nest, "note.md"), 0o644).catch(() => undefined);
  await rm(nest, { recursive: true, force: true });
});

const OPTIONS: PageFileSaveOptions = { parser: mdastParser };

/** The second top-level block becomes a paragraph saying `value`. */
const second = (value: string): PageEdit => ({
  parent: null,
  from: 1,
  to: 2,
  blocks: [
    {
      kind: "new",
      data: { type: "paragraph", inline: [{ type: "text", value }] },
      continues: "b1",
      children: [],
    },
  ],
});

const revisionOf = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

async function page(text: string | Uint8Array, name = "note.md") {
  const path = join(nest, name);
  await writeFile(path, text);
  return { path, revision: revisionOf(await readFile(path)) };
}

describe("savePageFile", () => {
  test("writes the edits and answers the file's new revision and text", async () => {
    const { path, revision } = await page("one\n\ntwo\n\nthree\n");
    const outcome = await savePageFile(
      nest,
      "note.md",
      { revision, edits: [second("TWO")] },
      OPTIONS,
    );
    const after = await readFile(path);
    expect(after.toString()).toBe("one\n\nTWO\n\nthree\n");
    expect(outcome).toEqual({
      status: "saved",
      revision: revisionOf(after),
      text: "one\n\nTWO\n\nthree\n",
      change: { from: 5, to: 8, text: "TWO" },
      retake: [],
      report: {
        fromOutside: false,
        keptBoth: [],
        kept: [],
        keptAgainstDelete: [],
        tableRows: [],
        strayCellsDropped: 0,
      },
    });
  });

  test("keeps Windows line endings and a BOM", async () => {
    const { path, revision } = await page("﻿one\r\n\r\ntwo\r\n");
    const outcome = await savePageFile(
      nest,
      "note.md",
      { revision, edits: [second("TWO")] },
      OPTIONS,
    );
    const after = await readFile(path);
    expect(after.toString()).toBe("﻿one\r\n\r\nTWO\r\n");
    expect(outcome.status === "saved" && outcome.revision).toBe(revisionOf(after));
    expect(textRevision("one\r\n\r\nTWO\r\n", true)).toBe(revisionOf(after));
  });

  test("saves a Page folder's page.md", async () => {
    await mkdir(join(nest, "Trip"));
    const { path, revision } = await page("one\n\ntwo\n", "Trip/page.md");
    const outcome = await savePageFile(nest, "Trip", { revision, edits: [second("TWO")] }, OPTIONS);
    expect(outcome.status).toBe("saved");
    expect(await readFile(path, "utf8")).toBe("one\n\nTWO\n");
  });

  test("asks for the start text when the file changed since the revision, writing nothing", async () => {
    const { path } = await page("top\n\none\n\ntwo\n");
    const request = { revision: revisionOf("one\n\ntwo\n"), edits: [second("TWO")] };
    expect(await savePageFile(nest, "note.md", request, OPTIONS)).toEqual({
      status: "send-start-text",
    });
    expect(await readFile(path, "utf8")).toBe("top\n\none\n\ntwo\n");
  });

  test("with the start text, merges the edits with the change made elsewhere", async () => {
    const { path } = await page("top\n\none\n\ntwo\n");
    const request = {
      revision: revisionOf("one\n\ntwo\n"),
      startText: "one\n\ntwo\n",
      edits: [second("TWO")],
    };
    const outcome = await savePageFile(nest, "note.md", request, OPTIONS);
    expect(outcome).toMatchObject({ status: "saved", report: { fromOutside: true } });
    expect(await readFile(path, "utf8")).toBe("top\n\none\n\nTWO\n");
  });

  /** A file system that writes each of `later` to the file just before a save's swap. */
  function changingBeforeSwap(path: string, later: string[]): PageFileSaveOptions {
    return {
      ...OPTIONS,
      fs: {
        ...nodeFileSystem,
        syncFile: async (tempPath) => {
          const change = later.shift();
          if (change !== undefined) await writeFile(path, change);
          await nodeFileSystem.syncFile(tempPath);
        },
      },
    };
  }

  test("a file changed again during the write is read and merged again, then written", async () => {
    const { path, revision } = await page("one\n\ntwo\n");
    const request = { revision, startText: "one\n\ntwo\n", edits: [second("TWO")] };
    const options = changingBeforeSwap(path, ["top\n\none\n\ntwo\n"]);
    const outcome = await savePageFile(nest, "note.md", request, options);
    expect(outcome.status).toBe("saved");
    expect(await readFile(path, "utf8")).toBe("top\n\none\n\nTWO\n");
  });

  test("a file that keeps changing answers changed-again, keeping the last change", async () => {
    const { path, revision } = await page("one\n\ntwo\n");
    const request = { revision, startText: "one\n\ntwo\n", edits: [second("TWO")] };
    const later = ["x\n\none\n\ntwo\n", "y\n\none\n\ntwo\n", "z\n\none\n\ntwo\n"];
    const outcome = await savePageFile(nest, "note.md", request, changingBeforeSwap(path, later));
    expect(outcome).toEqual({ status: "changed-again" });
    expect(await readFile(path, "utf8")).toBe("z\n\none\n\ntwo\n");
  });

  test("a file deleted during the write answers as a missing Page, writing nothing", async () => {
    const { path, revision } = await page("one\n\ntwo\n");
    const request = { revision, startText: "one\n\ntwo\n", edits: [second("TWO")] };
    const deleting: PageFileSaveOptions = {
      ...OPTIONS,
      fs: {
        ...nodeFileSystem,
        syncFile: async (tempPath) => {
          await rm(path, { force: true });
          await nodeFileSystem.syncFile(tempPath);
        },
      },
    };
    const saving = savePageFile(nest, "note.md", request, deleting);
    await expect(saving).rejects.toMatchObject({ code: "not-found" });
    expect(await stat(path).catch(() => null)).toBeNull();
  });

  test("names an edit that can't be saved, writing nothing", async () => {
    const { path, revision } = await page("one\n\ntwo\n");
    const malformed: PageEdit = { ...second("TWO"), from: 5, to: 6 };
    const outcome = await savePageFile(
      nest,
      "note.md",
      { revision, edits: [second("TWO"), malformed] },
      OPTIONS,
    );
    expect(outcome.status === "refused" && outcome.refused.map((refusal) => refusal.edit)).toEqual([
      1,
    ]);
    expect(await readFile(path, "utf8")).toBe("one\n\ntwo\n");
  });

  test("answers read-only, and with writeAnyway saves the file, which stays read-only", async () => {
    const { path, revision } = await page("one\n\ntwo\n");
    await chmod(path, 0o444);
    const request = { revision, edits: [second("TWO")] };

    expect(await savePageFile(nest, "note.md", request, OPTIONS)).toEqual({ status: "read-only" });
    expect(await readFile(path, "utf8")).toBe("one\n\ntwo\n");

    const anyway = await savePageFile(nest, "note.md", { ...request, writeAnyway: true }, OPTIONS);
    expect(anyway.status).toBe("saved");
    expect(await readFile(path, "utf8")).toBe("one\n\nTWO\n");
    expect((await stat(path)).mode & 0o222).toBe(0);
  });

  test("answers not-permitted when the system refuses the write", async () => {
    const { path, revision } = await page("one\n\ntwo\n");
    const denied = Object.assign(new Error("denied"), { code: "EACCES" });
    const outcome = await savePageFile(
      nest,
      "note.md",
      { revision, edits: [second("TWO")] },
      {
        ...OPTIONS,
        fs: {
          ...nodeFileSystem,
          rename: () => Promise.reject(denied),
        },
      },
    );
    expect(outcome).toEqual({ status: "not-permitted" });
    expect(await readFile(path, "utf8")).toBe("one\n\ntwo\n");
  });

  test.skipIf(process.platform === "win32")("keeps the file's mode", async () => {
    const { path, revision } = await page("one\n\ntwo\n");
    await chmod(path, 0o640);
    const request = { revision, edits: [second("TWO")] };
    expect((await savePageFile(nest, "note.md", request, OPTIONS)).status).toBe("saved");
    expect((await stat(path)).mode & 0o777).toBe(0o640);
  });

  /** Expects a save of each path to throw, and the files to keep their text. */
  async function refused(paths: string[], files: string[], revision: string) {
    for (const path of paths) {
      await expect(
        savePageFile(nest, path, { revision, edits: [second("TWO")] }, OPTIONS),
      ).rejects.toThrow();
    }
    for (const name of files) expect(await readFile(join(nest, name), "utf8")).toBe("one\n\ntwo\n");
  }

  test("still refuses Nido's and Git's files", async () => {
    await mkdir(join(nest, ".nido"));
    await mkdir(join(nest, ".git"));
    const files = [".nido/note.md", ".git/note.md"];
    let revision = "";
    for (const name of files) revision = (await page("one\n\ntwo\n", name)).revision;
    await refused(files, files, revision);
  });

  // Making a symlink on Windows needs a privilege the test account may not have.
  test.skipIf(process.platform === "win32")("still refuses paths through a symlink", async () => {
    await mkdir(join(nest, "real"));
    await symlink(join(nest, "real"), join(nest, "linked"));
    await symlink(join(nest, "real", "page.md"), join(nest, "file-link.md"));
    const { revision } = await page("one\n\ntwo\n", "real/page.md");
    await refused(["linked/page.md", "file-link.md"], ["real/page.md"], revision);
  });
});
