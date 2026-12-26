import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { refreshNestCatalog } from "./catalog.js";
import { loadIdentityRecords } from "./item-identity-records.js";
import { identifyNonPageContent } from "./content-identity.js";
import { createNidoPageDocument, readNidoPageMetadata } from "./page-metadata.js";
import { listTrash } from "./trash.js";
import { restoreFromTrash } from "./trash-restore.js";
import { executeContentTransfer, planContentTransfer } from "./transfer.js";
import type {
  ContentTransferIfTaken,
  ContentTransferOperation,
  ContentTransferPlan,
  TransferFileSystem,
} from "./transfer-types.js";

const PAGE_ID = "019a4b2e-0000-7000-8000-0000000000c1";
const OTHER_PAGE_ID = "019a4b2e-0000-7000-8000-0000000000c2";

const made: string[] = [];
afterEach(async () => {
  await Promise.all(made.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function nestWith(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "nido-transfer-if-taken-"));
  made.push(root);
  await mkdir(join(root, ".nido"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  await refreshNestCatalog(root);
  return root;
}

const FILES = {
  "drafts/notes.md": "new notes\n",
  "inbox/notes.md": "old notes\n",
  "drafts/receipts/jan.pdf": "new january",
  "inbox/receipts/feb.pdf": "old february",
  "drafts/plan/page.md": createNidoPageDocument(PAGE_ID, "# New plan\n"),
  "inbox/plan/page.md": createNidoPageDocument(OTHER_PAGE_ID, "# Old plan\n"),
};

function plan(
  root: string,
  operation: ContentTransferOperation,
  from: string,
  to: string,
  ifTaken?: ContentTransferIfTaken,
): Promise<ContentTransferPlan> {
  return planContentTransfer(operation, root, from, root, to, { ifTaken });
}

async function run(planned: ContentTransferPlan) {
  expect(planned.conflicts).toEqual([]);
  return executeContentTransfer(planned, {
    confirmed: true,
    planId: planned.id,
    authority: "local-cli",
  });
}

const text = (root: string, path: string) => readFile(join(root, path), "utf8");
const pageId = async (root: string, page: string) =>
  readNidoPageMetadata(await text(root, `${page}/page.md`))?.id;

describe("a move or copy to a place under a file", () => {
  test("is refused with `target-parent-not-directory`, whatever the choice", async () => {
    const root = await nestWith(FILES);
    const choices: (ContentTransferIfTaken | undefined)[] = [undefined, "keep-both", "replace"];
    for (const to of ["inbox/notes.md/notes.md", "inbox/notes.md/a/b/notes.md"]) {
      for (const ifTaken of choices) {
        const planned = await plan(root, "move", "drafts/notes.md", to, ifTaken);
        expect(planned.status).toBe("conflict");
        expect(planned.conflicts.map(({ code, path }) => ({ code, path }))).toEqual([
          { code: "target-parent-not-directory", path: "inbox/notes.md" },
        ]);
      }
    }
    expect(await text(root, "inbox/notes.md")).toBe("old notes\n");
    expect(await text(root, "drafts/notes.md")).toBe("new notes\n");
  });
});

describe("a move or copy onto a name that exists", () => {
  test("is refused with `target-exists` when no choice is given", async () => {
    const root = await nestWith(FILES);
    const planned = await plan(root, "move", "drafts/notes.md", "inbox/notes.md");
    expect(planned.status).toBe("conflict");
    expect(planned.conflicts.map((conflict) => conflict.code)).toEqual(["target-exists"]);
    expect(planned.conflicts[0]!.path).toBe("inbox/notes.md");
  });

  describe("Keep both", () => {
    test.each([
      ["a file", "drafts/notes.md", "inbox/notes.md", "inbox/notes (2).md"],
      ["a folder", "drafts/receipts", "inbox/receipts", "inbox/receipts (2)"],
      ["a Page", "drafts/plan", "inbox/plan", "inbox/plan (2)"],
    ])("moves %s beside the other as “name (2)”", async (_, from, to, kept) => {
      const root = await nestWith(FILES);
      const planned = await plan(root, "move", from, to, "keep-both");
      expect(planned.targetPath).toBe(kept);
      const result = await run(planned);
      expect(result).toMatchObject({ status: "complete", targetPath: kept });
      expect(existsSync(join(root, from))).toBe(false);
      expect(existsSync(join(root, to))).toBe(true);
      expect(existsSync(join(root, kept))).toBe(true);
      expect(await listTrash(root)).toEqual([]);
    });

    test("counts on to the first free name", async () => {
      const root = await nestWith({ ...FILES, "inbox/notes (2).md": "second\n" });
      const planned = await plan(root, "move", "drafts/notes.md", "inbox/notes.md", "keep-both");
      expect(planned.targetPath).toBe("inbox/notes (3).md");
    });

    test("keeps a moved Page's ID with it", async () => {
      const root = await nestWith(FILES);
      await run(await plan(root, "move", "drafts/plan", "inbox/plan", "keep-both"));
      expect(await pageId(root, "inbox/plan (2)")).toBe(PAGE_ID);
      expect(await pageId(root, "inbox/plan")).toBe(OTHER_PAGE_ID);
    });

    test("keeps a moved file's ID record with it", async () => {
      const root = await nestWith(FILES);
      const { record } = await identifyNonPageContent(root, "drafts/receipts/jan.pdf");
      await run(await plan(root, "move", "drafts/receipts", "inbox/receipts", "keep-both"));
      const records = await loadIdentityRecords(root);
      expect(records.find((found) => found.id === record.id)?.path).toBe(
        "inbox/receipts (2)/jan.pdf",
      );
    });

    test("copies a file and a folder as “name (2)”", async () => {
      const root = await nestWith(FILES);
      await run(await plan(root, "copy", "drafts/notes.md", "inbox/notes.md", "keep-both"));
      await run(await plan(root, "copy", "drafts/receipts", "inbox/receipts", "keep-both"));
      expect(await text(root, "inbox/notes (2).md")).toBe("new notes\n");
      expect(await text(root, "inbox/notes.md")).toBe("old notes\n");
      expect(await readdir(join(root, "inbox/receipts (2)"))).toEqual(["jan.pdf"]);
      expect(existsSync(join(root, "drafts/notes.md"))).toBe(true);
    });

    test("updates the links to what moved to its new name", async () => {
      const root = await nestWith({ ...FILES, "index.md": "[notes](drafts/notes.md)\n" });
      await run(await plan(root, "move", "drafts/notes.md", "inbox/notes.md", "keep-both"));
      expect(await text(root, "index.md")).toBe("[notes](inbox/notes%20%282%29.md)\n");
    });

    test("is blocked by the taken name when every numbered name is taken", async () => {
      const root = await nestWith(FILES);
      const folder = join(root, "inbox");
      const planned = await planContentTransfer(
        "move",
        root,
        "drafts/notes.md",
        root,
        "inbox/notes.md",
        {
          ifTaken: "keep-both",
          fs: {
            ...nodeFileSystem,
            stat: async (path) =>
              dirname(path) === folder && /^notes \(\d+\)\.md$/u.test(basename(path))
                ? nodeFileSystem.stat(join(folder, "notes.md"))
                : nodeFileSystem.stat(path),
          },
        },
      );
      expect(planned.conflicts.map((conflict) => conflict.code)).toEqual(["target-exists"]);
      expect(planned.targetPath).toBe("inbox/notes.md");
    });

    test("plans the target as given when its name is free", async () => {
      const root = await nestWith(FILES);
      const planned = await plan(root, "move", "drafts/notes.md", "inbox/new.md", "keep-both");
      expect(planned.targetPath).toBe("inbox/new.md");
    });
  });

  describe("Replace", () => {
    test.each([
      ["a file", "drafts/notes.md", "inbox/notes.md", "page"],
      ["a folder", "drafts/receipts", "inbox/receipts", "container"],
      ["a Page", "drafts/plan", "inbox/plan", "page"],
    ])("moves the %s there to trash, then moves the item in", async (_, from, to, kind) => {
      const root = await nestWith(FILES);
      const planned = await plan(root, "move", from, to, "replace");
      expect(planned.replacesTarget).toBe(true);
      const result = await run(planned);
      if (result.status !== "complete") throw new Error(result.status);
      expect(result.replaced).toMatchObject({ path: to, kind });
      expect(existsSync(join(root, from))).toBe(false);
      const [entry] = await listTrash(root);
      expect(entry).toMatchObject({ id: result.replaced!.id, path: to });
    });

    test("moves a file's new content into the place, and the old one comes back from the trash", async () => {
      const root = await nestWith(FILES);
      const result = await run(
        await plan(root, "move", "drafts/notes.md", "inbox/notes.md", "replace"),
      );
      if (result.status !== "complete") throw new Error(result.status);
      expect(await text(root, "inbox/notes.md")).toBe("new notes\n");
      const restored = await restoreFromTrash(root, result.replaced!.id, {
        authority: "local-cli",
        ifTaken: "keep-both",
      });
      expect(restored.path).toBe("inbox/notes (restored).md");
      expect(await text(root, "inbox/notes (restored).md")).toBe("old notes\n");
    });

    test("gives a moved Page the place of the Page it replaced", async () => {
      const root = await nestWith(FILES);
      const result = await run(await plan(root, "move", "drafts/plan", "inbox/plan", "replace"));
      if (result.status !== "complete") throw new Error(result.status);
      expect(await pageId(root, "inbox/plan")).toBe(PAGE_ID);
      expect(result.replaced!.ids).toEqual([
        { id: OTHER_PAGE_ID, kind: "page", path: "inbox/plan" },
      ]);
    });

    test("takes the place of a file with an ID record", async () => {
      const root = await nestWith(FILES);
      const old = await identifyNonPageContent(root, "inbox/receipts/feb.pdf");
      const moving = await identifyNonPageContent(root, "drafts/receipts/jan.pdf");
      await run(await plan(root, "move", "drafts/receipts", "inbox/receipts", "replace"));
      const active = (await loadIdentityRecords(root)).filter(
        (record) => record.status === "active",
      );
      expect(active.find((record) => record.id === moving.record.id)?.path).toBe(
        "inbox/receipts/jan.pdf",
      );
      expect(active.find((record) => record.id === old.record.id)).toBeUndefined();
    });

    test("copies a file and a folder over what's there", async () => {
      const root = await nestWith(FILES);
      await run(await plan(root, "copy", "drafts/notes.md", "inbox/notes.md", "replace"));
      await run(await plan(root, "copy", "drafts/receipts", "inbox/receipts", "replace"));
      expect(await text(root, "inbox/notes.md")).toBe("new notes\n");
      expect(await readdir(join(root, "inbox/receipts"))).toEqual(["jan.pdf"]);
      expect(existsSync(join(root, "drafts/notes.md"))).toBe(true);
      expect((await listTrash(root)).map((entry) => entry.path).sort()).toEqual([
        "inbox/notes.md",
        "inbox/receipts",
      ]);
    });

    test("is refused for the folder that holds the source, and moves nothing to trash", async () => {
      const root = await nestWith(FILES);
      const planned = await plan(root, "move", "inbox/notes.md", "inbox", "replace");
      expect(planned.conflicts.map((conflict) => conflict.code)).toEqual(["source-target-overlap"]);
      expect(await listTrash(root)).toEqual([]);
    });

    test("leaves the item there when the transfer is blocked at its run", async () => {
      const root = await nestWith(FILES);
      const planned = await plan(root, "move", "drafts/notes.md", "inbox/notes.md", "replace");
      await writeFile(join(root, "drafts/notes.md"), "changed\n");
      const result = await executeContentTransfer(planned, {
        confirmed: true,
        planId: planned.id,
        authority: "local-cli",
      });
      expect(result.status).toBe("blocked");
      expect(await text(root, "inbox/notes.md")).toBe("old notes\n");
      expect(await listTrash(root)).toEqual([]);
    });

    test("moves the item in when what it replaced is gone before the run", async () => {
      const root = await nestWith(FILES);
      const planned = await plan(root, "move", "drafts/notes.md", "inbox/notes.md", "replace");
      await rm(join(root, "inbox/notes.md"));
      const result = await run(planned);
      expect(result).toMatchObject({ status: "complete" });
      expect(result.status === "complete" && result.replaced).toBeUndefined();
      expect(await text(root, "inbox/notes.md")).toBe("new notes\n");
    });

    /** Runs `planned` with Core's own file system, changed by `overrides`. */
    const runWith = (planned: ContentTransferPlan, overrides: Partial<TransferFileSystem>) =>
      executeContentTransfer(
        planned,
        { confirmed: true, planId: planned.id, authority: "local-cli" },
        { fs: { ...nodeFileSystem, ...overrides } },
      );
    const fileError = (code: string) => Object.assign(new Error(code), { code });

    test("puts the item back when the transfer rolls back", async () => {
      const root = await nestWith(FILES);
      const planned = await plan(root, "move", "drafts/notes.md", "inbox/notes.md", "replace");
      let trashedFirst = false;
      const result = await runWith(planned, {
        copyFileExclusive: async () => {
          // The item went to trash before the copy started.
          trashedFirst =
            !existsSync(join(root, "inbox/notes.md")) && (await listTrash(root)).length === 1;
          throw fileError("EIO");
        },
      });
      expect(trashedFirst).toBe(true);
      expect(result).toMatchObject({ status: "interrupted", recovery: "rolled-back" });
      expect(result.replaced).toBeUndefined();
      expect(await text(root, "inbox/notes.md")).toBe("old notes\n");
      expect(await text(root, "drafts/notes.md")).toBe("new notes\n");
      expect(await listTrash(root)).toEqual([]);
    });

    test("puts the item back when the run is blocked after it went to trash", async () => {
      const root = await nestWith(FILES);
      const planned = await plan(root, "move", "drafts/notes.md", "inbox/notes.md", "replace");
      const target = join(root, "inbox/notes.md");
      let trashedFirst = false;
      const result = await runWith(planned, {
        // Once the item is in the trash, the check before the run sees something at the target.
        stat: async (path) => {
          const found = await nodeFileSystem.stat(path);
          if (path !== target || found) return found;
          trashedFirst = (await listTrash(root)).length === 1;
          return nodeFileSystem.stat(join(root, "drafts/notes.md"));
        },
      });
      expect(trashedFirst).toBe(true);
      expect(result).toMatchObject({
        status: "blocked",
        conflicts: [{ code: "stale-target", path: "inbox/notes.md" }],
      });
      expect(result.replaced).toBeUndefined();
      expect(await text(root, "inbox/notes.md")).toBe("old notes\n");
      expect(await text(root, "drafts/notes.md")).toBe("new notes\n");
      expect(await listTrash(root)).toEqual([]);
    });

    test("puts the item back when the run throws before it starts", async () => {
      const root = await nestWith(FILES);
      const planned = await plan(root, "move", "drafts/notes.md", "inbox/notes.md", "replace");
      const target = join(root, "inbox/notes.md");
      let trashed = false;
      const run = runWith(planned, {
        stat: async (path) => {
          const found = await nodeFileSystem.stat(path);
          if (path === target && !found) trashed = true;
          return found;
        },
        // The catalog refresh before the run reads folders.
        readdir: async (path) => {
          if (trashed) throw fileError("EIO");
          return nodeFileSystem.readdir(path);
        },
      });
      await expect(run).rejects.toThrow("EIO");
      expect(await text(root, "inbox/notes.md")).toBe("old notes\n");
      expect(await listTrash(root)).toEqual([]);
    });

    test("names the item still in the trash when its place was taken meanwhile", async () => {
      const root = await nestWith(FILES);
      const planned = await plan(root, "move", "drafts/notes.md", "inbox/notes.md", "replace");
      const target = join(root, "inbox/notes.md");
      const result = await runWith(planned, {
        // Another app writes a file there the moment the place is free.
        stat: async (path) => {
          if (path === target && !existsSync(target)) writeFileSync(target, "another app\n");
          return nodeFileSystem.stat(path);
        },
      });
      expect(result.status).toBe("blocked");
      expect(result.replaced).toMatchObject({ path: "inbox/notes.md" });
      const [entry] = await listTrash(root);
      expect(entry).toMatchObject({ id: result.replaced!.id, path: "inbox/notes.md" });
      expect(await text(root, "inbox/notes.md")).toBe("another app\n");
    });

    test("plans no edit to the files in what it replaces", async () => {
      const root = await nestWith({
        ...FILES,
        "inbox/receipts/index.md": "[jan](../../drafts/receipts/jan.pdf)\n",
      });
      const planned = await plan(root, "move", "drafts/receipts", "inbox/receipts", "replace");
      expect(planned.links?.files.map((file) => file.path)).toEqual([]);
    });
  });
});
