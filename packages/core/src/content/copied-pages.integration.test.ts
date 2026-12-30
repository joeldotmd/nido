import { afterEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileLockPath, fileLockTakeoverPath } from "../filesystem/file-lock.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { isNidoTempName, nidoTempName } from "../filesystem/nest-exclusions.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { createId } from "../utils/id.js";
import { refreshNestCatalog } from "./catalog.js";
import { scanNestForCatalog } from "./catalog-scan.js";
import { ensureItemId } from "./item-identity.js";
import { loadIdentityRecords, saveItemIdentityRecord } from "./item-identity-records.js";
import { createNidoPageDocument, readNidoPageMetadata } from "./page-metadata.js";
import { moveToTrash } from "./trash.js";
import { restoreFromTrash } from "./trash-restore.js";
import { executeContentTransfer, planContentTransfer, recoverContentTransfer } from "./transfer.js";
import type { ContentTransferIfTaken, ContentTransferOperation } from "./transfer-types.js";

const nests: string[] = [];

async function tempNest(): Promise<string> {
  const nest = await mkdtemp(join(tmpdir(), "nido-copied-pages-"));
  await mkdir(join(nest, ".nido"));
  nests.push(nest);
  return nest;
}

afterEach(async () => {
  await Promise.all(nests.splice(0).map((nest) => rm(nest, { recursive: true, force: true })));
});

/** Writes a Page with an ID at `path`, a Markdown file or a folder's `page.md`. */
async function writePage(nest: string, path: string, title?: string): Promise<string> {
  const id = createId();
  const file = path.endsWith(".md") ? path : `${path}/page.md`;
  await mkdir(join(nest, file, ".."), { recursive: true });
  const text = createNidoPageDocument(id, `# ${path}\n`);
  await writeFile(join(nest, file), title ? text.replace("---\n", `---\ntitle: ${title}\n`) : text);
  return id;
}

const read = (nest: string, file: string) => readFile(join(nest, file), "utf8");
const idOf = async (nest: string, file: string) => readNidoPageMetadata(await read(nest, file))?.id;

async function transfer(
  nest: string,
  from: string,
  to: string,
  operation: ContentTransferOperation = "copy",
  ifTaken?: ContentTransferIfTaken,
) {
  const plan = await planContentTransfer(operation, nest, from, nest, to, { ifTaken });
  expect(plan.conflicts).toEqual([]);
  const approval = { confirmed: true as const, planId: plan.id, authority: "local-api" as const };
  expect(await executeContentTransfer(plan, approval)).toMatchObject({ status: "complete" });
  return plan;
}

describe("copying Pages", () => {
  test("gives each copied Page, and every Page in a copied folder, its own ID", async () => {
    const nest = await tempNest();
    const project = await writePage(nest, "project", "Project");
    const inner = await writePage(nest, "project/plan");
    const loose = await writePage(nest, "project/notes.md");
    await mkdir(join(nest, "archive"));

    await transfer(nest, "project", "archive/project");

    const copies = [
      await idOf(nest, "archive/project/page.md"),
      await idOf(nest, "archive/project/plan/page.md"),
      await idOf(nest, "archive/project/notes.md"),
    ];
    expect(new Set([...copies, project, inner, loose]).size).toBe(6);
    // The originals keep theirs, and only the ID line changed.
    expect(await idOf(nest, "project/page.md")).toBe(project);
    expect(await read(nest, "archive/project/page.md")).toBe(
      (await read(nest, "project/page.md")).replace(project, copies[0]!),
    );
    // The copy keeps its title: Keep both didn't number it.
    expect(await read(nest, "archive/project/page.md")).toContain("title: Project\n");
    const { findings } = await scanNestForCatalog(nest);
    expect(findings).toEqual([]);
  });

  test("a copy into a Git repository keeps its new ID in a record and its file as copied", async () => {
    const nest = await tempNest();
    const id = await writePage(nest, "plan", "Plan");
    await writeGitRepository(join(nest, "code"));

    const plan = await transfer(nest, "plan", "code/plan");

    const copied = plan.copiedPages?.[0]?.id?.to;
    expect(copied).toBeDefined();
    expect(copied).not.toBe(id);
    expect(await read(nest, "code/plan/page.md")).toBe(await read(nest, "plan/page.md"));
    expect(await idOf(nest, "plan/page.md")).toBe(id);
    expect((await loadIdentityRecords(nest)).filter((record) => record.id === copied)).toEqual([
      {
        schema: "nido.item-identity.v1",
        id: copied!,
        kind: "page",
        path: "code/plan",
        status: "active",
      },
    ]);
    expect((await ensureItemId(nest, "code/plan")).id).toBe(copied!);
    expect((await scanNestForCatalog(nest)).findings).toEqual([]);
  });

  test("a Page copied into a Git repository keeps its own ID after a restore", async () => {
    const nest = await tempNest();
    const id = await writePage(nest, "plan", "Plan");
    await writeGitRepository(join(nest, "code"));
    await refreshNestCatalog(nest);

    const plan = await transfer(nest, "plan", "code/plan");
    const copied = plan.copiedPages?.[0]?.id?.to;
    expect(copied).toBeDefined();
    const entry = await moveToTrash(nest, "code/plan", { authority: "local-cli" });
    await restoreFromTrash(nest, entry.id, { authority: "local-cli" });

    expect((await ensureItemId(nest, "code/plan")).id).toBe(copied!);
    expect((await ensureItemId(nest, "plan")).id).toBe(id);
    expect((await scanNestForCatalog(nest)).findings).toEqual([]);
  });

  test("a copy of a read-only Page keeps its new ID in a record, its file and mode as copied", async () => {
    const nest = await tempNest();
    const id = await writePage(nest, "notes.md");
    await chmod(join(nest, "notes.md"), 0o444);
    await mkdir(join(nest, "archive"));

    const plan = await transfer(nest, "notes.md", "archive/notes.md");

    const copied = plan.copiedPages?.[0]?.id?.to;
    expect(copied).toBeDefined();
    expect(copied).not.toBe(id);
    expect(await read(nest, "archive/notes.md")).toBe(await read(nest, "notes.md"));
    expect((await stat(join(nest, "archive/notes.md"))).mode & 0o777).toBe(0o444);
    expect((await loadIdentityRecords(nest)).filter((record) => record.id === copied)).toEqual([
      {
        schema: "nido.item-identity.v1",
        id: copied!,
        kind: "page",
        path: "archive/notes.md",
        status: "active",
      },
    ]);
    expect((await ensureItemId(nest, "archive/notes.md")).id).toBe(copied!);
    expect((await scanNestForCatalog(nest)).findings).toEqual([]);
  });

  test("numbers a Page folder's title as Keep both numbers its name", async () => {
    const nest = await tempNest();
    await writePage(nest, "meeting-notes", "Meeting notes");
    await writePage(nest, "plan");

    await transfer(nest, "meeting-notes", "meeting-notes", "copy", "keep-both");
    await transfer(nest, "plan", "plan", "copy", "keep-both");

    expect(await read(nest, "meeting-notes (2)/page.md")).toContain("title: Meeting notes (2)\n");
    expect(await read(nest, "meeting-notes/page.md")).toContain("title: Meeting notes\n");
    // Without a saved title, the name makes it, so none is written.
    expect(await read(nest, "plan (2)/page.md")).not.toContain("title:");
  });

  // Without an embedded ID, numbering the title would be the only edit.
  test("keeps the original title when Keep both copies a read-only Page or one in a Git repository", async () => {
    const nest = await tempNest();
    for (const folder of ["read-only", "repository"]) {
      await mkdir(join(nest, folder));
      await writeFile(join(nest, folder, "page.md"), "---\ntitle: Trip\n---\n# Trip\n");
    }
    await chmod(join(nest, "read-only/page.md"), 0o444);
    await writeGitRepository(join(nest, "repository"));

    await transfer(nest, "read-only", "read-only", "copy", "keep-both");
    await transfer(nest, "repository", "repository", "copy", "keep-both");

    expect(await read(nest, "read-only (2)/page.md")).toBe("---\ntitle: Trip\n---\n# Trip\n");
    expect((await stat(join(nest, "read-only (2)/page.md"))).mode & 0o777).toBe(0o444);
    expect(await read(nest, "repository (2)/page.md")).toBe("---\ntitle: Trip\n---\n# Trip\n");
  });

  test("keeps a number in the title that the name didn't have", async () => {
    const nest = await tempNest();
    await writePage(nest, "budget", "Budget (2026)");
    await writePage(nest, "trip-plan (2)", "Trip plan (2)");

    await transfer(nest, "budget", "budget");
    await transfer(nest, "trip-plan (2)", "trip-plan (2)");

    expect(await read(nest, "budget (2)/page.md")).toContain("title: Budget (2026) (2)\n");
    expect(await read(nest, "trip-plan (3)/page.md")).toContain("title: Trip plan (3)\n");
  });

  test("a copy onto its own path takes Keep both's name, whatever was chosen", async () => {
    const nest = await tempNest();
    await writeFile(join(nest, "notes.md"), "# Notes\n");
    for (const ifTaken of [undefined, "keep-both", "replace"] as const) {
      const plan = await planContentTransfer("copy", nest, "notes.md", nest, "notes.md", {
        ifTaken,
      });
      expect(plan).toMatchObject({ status: "ready", targetPath: "notes (2).md", conflicts: [] });
    }
    // Into another folder where the name is taken, nothing is chosen for you.
    await mkdir(join(nest, "inbox"));
    await writeFile(join(nest, "inbox/notes.md"), "# Other\n");
    const other = await planContentTransfer("copy", nest, "notes.md", nest, "inbox/notes.md");
    expect(other.conflicts).toEqual([expect.objectContaining({ code: "target-exists" })]);
  });

  test("refuses to copy a chat's transcript, or a folder holding one", async () => {
    const nest = await tempNest();
    const chat = "sources/conversations/nido-chats/2026/CONV-0123";
    await writePage(nest, `${chat}/transcript.md`);
    await mkdir(join(nest, "archive"));

    for (const [from, to] of [
      [chat, chat],
      [`${chat}/transcript.md`, "archive/transcript.md"],
      ["sources/conversations/nido-chats/2026", "archive/2026"],
      ["sources", "archive/sources"],
    ]) {
      const plan = await planContentTransfer("copy", nest, from!, nest, to!);
      expect(plan.conflicts).toEqual([
        expect.objectContaining({ code: "copy-would-duplicate-chat", path: from }),
      ]);
    }
    // A move keeps the one record, so it isn't refused here.
    const move = await planContentTransfer("move", nest, chat, nest, "archive/CONV-0123");
    expect(move.conflicts.map((item) => item.code)).not.toContain("copy-would-duplicate-chat");
  });

  test("keeps the title of a Page moved with Keep both", async () => {
    const nest = await tempNest();
    await writePage(nest, "inbox/notes", "Notes");
    await writePage(nest, "notes", "Notes");

    await transfer(nest, "inbox/notes", "notes", "move", "keep-both");

    expect(await read(nest, "notes (2)/page.md")).toContain("title: Notes\n");
  });

  test("writes a Page's new record ID into its file too", async () => {
    const nest = await tempNest();
    const id = await writePage(nest, "notes.md");
    const record = {
      schema: "nido.item-identity.v1" as const,
      id,
      kind: "page" as const,
      path: "notes.md",
      status: "active" as const,
    };
    await saveItemIdentityRecord(nest, record);

    await transfer(nest, "notes.md", "copy.md");

    const copy = (await loadIdentityRecords(nest)).find((item) => item.path === "copy.md");
    expect(copy?.id).not.toBe(id);
    expect(await idOf(nest, "copy.md")).toBe(copy!.id);
  });

  test("refuses a Page whose `nido:` block can't be read, rather than copy its ID", async () => {
    const nest = await tempNest();
    await mkdir(join(nest, "page"));
    await writeFile(
      join(nest, "page", "page.md"),
      "---\nnido:\n  schema: nido.page.v1\n  id: not-an-id\n---\n",
    );

    const plan = await planContentTransfer("copy", nest, "page", nest, "page-copy");
    const file = await planContentTransfer("copy", nest, "page/page.md", nest, "copy.md");

    // Named by its path in the Nest, as other conflicts are, whether a folder or the file is copied.
    for (const { conflicts } of [plan, file]) {
      expect(conflicts).toEqual([
        expect.objectContaining({ code: "copy-would-duplicate-identity", path: "page/page.md" }),
      ]);
    }
    await expect(stat(join(nest, "page-copy"))).rejects.toThrow();
  });

  test("a copy of a Page whose ID it can't swap keeps a new ID in a record, its file as copied", async () => {
    const nest = await tempNest();
    const id = createId();
    // The ID is written before the `nido:` block too, so swapping it there would change that line.
    const text = `---\nsee: ${id}\nnido:\n  schema: nido.page.v1\n  id: ${id}\n---\n# Page\n`;
    await mkdir(join(nest, "page"));
    await writeFile(join(nest, "page", "page.md"), text);

    const plan = await transfer(nest, "page", "page-copy");

    const copied = plan.copiedPages?.[0]?.record?.id;
    expect(copied).toBeDefined();
    expect(copied).not.toBe(id);
    expect(await read(nest, "page-copy/page.md")).toBe(text);
    expect((await loadIdentityRecords(nest)).filter((record) => record.id === copied)).toEqual([
      {
        schema: "nido.item-identity.v1",
        id: copied!,
        kind: "page",
        path: "page-copy",
        status: "active",
      },
    ]);
    expect((await ensureItemId(nest, "page-copy")).id).toBe(copied!);
  });

  test("recovery finishes a copy whose Pages already have their new IDs", async () => {
    const nest = await tempNest();
    const id = await writePage(nest, "notes", "Notes");
    const plan = await planContentTransfer("copy", nest, "notes", nest, "notes", {
      ifTaken: "keep-both",
    });
    // The audit can't be written, so the copy stops after its Pages got their IDs.
    const fs = {
      ...nodeFileSystem,
      async isWritable(path: string) {
        if (path.includes(join(".nido", "audit", "transfers"))) return false;
        return nodeFileSystem.isWritable(path);
      },
    };
    const approval = { confirmed: true as const, planId: plan.id, authority: "local-api" as const };
    expect(await executeContentTransfer(plan, approval, { fs })).toMatchObject({
      status: "interrupted",
      recovery: "required",
    });
    const copy = await idOf(nest, "notes (2)/page.md");
    expect(copy).not.toBe(id);

    expect(await recoverContentTransfer(nest, plan.id)).toMatchObject({ status: "complete" });
    expect(await idOf(nest, "notes (2)/page.md")).toBe(copy);
    expect(await read(nest, "notes (2)/page.md")).toContain("title: Notes (2)\n");
  });

  /**
   * Simulate a stop before the first matching change (by default, the rename to `to`).
   * No further changes reach disk. Only removal of Nido’s lock and temporary files reports success.
   */
  function goneBefore(
    to: string,
    isAt = (args: unknown[], name: string) => name === "rename" && args[1] === to,
  ): typeof nodeFileSystem {
    let gone = false;
    return new Proxy(nodeFileSystem, {
      get(target, name) {
        const method: unknown = Reflect.get(target, name);
        if (typeof method !== "function") return method;
        if (!/^(write|append|mkdir|remove|rename|copy|chmod)/u.test(String(name))) return method;
        return async (...args: unknown[]): Promise<unknown> => {
          if (isAt(args, String(name))) gone = true;
          // Leave the file in place. An error would only trigger 64 retries to remove the lock.
          if (gone && name === "remove" && isNidoTempName(String(args[0]))) return;
          if (gone) throw new Error("simulated stop");
          return Reflect.apply(method, target, args);
        };
      },
    });
  }

  /** Simulate a stop just before replacing `to` and return the interrupted transfer’s ID. */
  async function stopBefore(
    nest: string,
    operation: ContentTransferOperation,
    from: string,
    target: string,
    to: string,
  ): Promise<string> {
    const plan = await planContentTransfer(operation, nest, from, nest, target);
    const approval = { confirmed: true as const, planId: plan.id, authority: "local-api" as const };
    const fs = goneBefore(join(nest, to));
    expect(await executeContentTransfer(plan, approval, { fs })).toMatchObject({
      status: "interrupted",
      recovery: "required",
    });
    return plan.id;
  }

  const leftovers = async (nest: string, folder: string) =>
    (await readdir(join(nest, folder), { recursive: true })).filter((path) => isNidoTempName(path));

  test("recovers a copy interrupted while assigning new page IDs", async () => {
    const nest = await tempNest();
    const files = ["a.md", "b.md", "c.md", "sub/page.md"];
    const ids: string[] = [];
    for (const file of files) ids.push(await writePage(nest, `notes/${file}`));
    // This temporary file was in the source snapshot, so recovery must keep its copy.
    const copied = nidoTempName("b.md", createId());
    await writeFile(join(nest, "notes", copied), "old");
    const id = await stopBefore(nest, "copy", "notes", "copy", "copy/b.md");
    // Count the copied temporary file, the interrupted write’s temporary file, and its lock.
    expect((await leftovers(nest, "copy")).length).toBe(3);

    expect(await recoverContentTransfer(nest, id)).toMatchObject({ status: "complete" });
    expect(await leftovers(nest, "copy")).toEqual([copied]);
    const copies = await Promise.all(files.map((file) => idOf(nest, `copy/${file}`)));
    expect(new Set([...ids, ...copies]).size).toBe(files.length * 2);
    expect(await Promise.all(files.map((file) => idOf(nest, `notes/${file}`)))).toEqual(ids);
  });

  test("recovers copies and moves interrupted while updating a link in the destination", async () => {
    for (const operation of ["copy", "move"] as const) {
      const nest = await tempNest();
      await writePage(nest, "inbox/notes.md");
      await writeFile(join(nest, "inbox/links.md"), "[Chart](../chart.png)\n");
      await writeFile(join(nest, "chart.png"), "png");
      await mkdir(join(nest, "archive"));
      const id = await stopBefore(
        nest,
        operation,
        "inbox",
        "archive/inbox",
        "archive/inbox/links.md",
      );
      expect((await leftovers(nest, "archive")).length).toBe(2);

      expect(await recoverContentTransfer(nest, id)).toMatchObject({ status: "complete" });
      expect(await leftovers(nest, "archive")).toEqual([]);
      expect(await read(nest, "archive/inbox/links.md")).toBe("[Chart](../../chart.png)\n");
    }
  });

  test("recovers a copy interrupted while updating a link in the source", async () => {
    const nest = await tempNest();
    await writePage(nest, "trip/page.md");
    await writeFile(join(nest, "trip/links.md"), "[[itinerary]]\n");
    await writePage(nest, "trip/days/itinerary.md");
    await refreshNestCatalog(nest);
    const id = await stopBefore(nest, "copy", "trip", "copy", "trip/links.md");
    expect((await leftovers(nest, "trip")).length).toBe(2);

    expect(await recoverContentTransfer(nest, id)).toMatchObject({ status: "complete" });
    expect(await leftovers(nest, "trip")).toEqual([]);
    expect(await read(nest, "trip/links.md")).toBe("[[trip/days/itinerary]]\n");
  });

  test("recovers a copy that includes a stale lock and its takeover file", async () => {
    // Interrupt the copy at the locked page, then repeat at the next page after the copied lock is
    // gone.
    for (const stopAt of ["copy/b.md", "copy/c.md"]) {
      const nest = await tempNest();
      const files = ["a.md", "b.md", "c.md"];
      for (const file of files) await writePage(nest, `notes/${file}`);
      const locked = join(nest, "notes/b.md");
      // Simulate a stale lock with a process ID that no process uses.
      const lock = `${JSON.stringify({ pid: 2 ** 30, startedAt: null, id: createId() })}\n`;
      await writeFile(fileLockPath(locked), lock);
      await writeFile(fileLockTakeoverPath(locked), lock);
      const id = await stopBefore(nest, "copy", "notes", "copy", stopAt);

      expect(await recoverContentTransfer(nest, id)).toMatchObject({ status: "complete" });
      const ids = await Promise.all(
        files.flatMap((file) => [idOf(nest, `notes/${file}`), idOf(nest, `copy/${file}`)]),
      );
      expect(new Set(ids).size).toBe(files.length * 2);
      // Both lock files must remain in the source folder.
      expect((await leftovers(nest, "notes")).length).toBe(2);
    }
  });

  test("refuses a symlink in the destination without deleting files outside the Nest", async () => {
    const nest = await tempNest();
    const outside = await tempNest();
    await writePage(nest, "notes/sub/page.md");
    const id = await stopBefore(nest, "copy", "notes", "copy", "copy/sub/page.md");
    await rename(join(nest, "copy/sub"), join(outside, "sub"));
    await symlink(join(outside, "sub"), join(nest, "copy/sub"), "junction");
    const before = await leftovers(outside, "sub");
    expect(before.length).toBe(2);

    expect(await recoverContentTransfer(nest, id)).toMatchObject({
      status: "interrupted",
      recovery: "required",
      message: "Unable to verify the transfer destination during recovery",
    });
    expect(await leftovers(outside, "sub")).toEqual(before);
  });

  // `leave` controls what remains beside the page after interruption. Keep both the lock and the
  // temporary file, just the lock, or neither.
  test("stops at a symlink above the destination and resumes when the original folder returns", async () => {
    for (const leave of ["both", "lock", "nothing"] as const) {
      const nest = await tempNest();
      const outside = await tempNest();
      const files = ["a.md", "b.md", "c.md"];
      for (const file of files) await writePage(nest, `notes/${file}`);
      await mkdir(join(nest, "archive"));
      const id = await stopBefore(nest, "copy", "notes", "archive/copy", "archive/copy/b.md");
      const lock = basename(fileLockPath("b.md"));
      for (const name of await leftovers(nest, "archive/copy")) {
        if (leave === "nothing" || (leave === "lock" && name !== lock)) {
          await rm(join(nest, "archive/copy", name));
        }
      }
      const moved = join(outside, "archive");
      await rename(join(nest, "archive"), moved);
      await symlink(moved, join(nest, "archive"), "junction");
      const contents = async () =>
        Promise.all(
          (await readdir(join(moved, "copy")))
            .sort()
            .map(async (name) => [name, await readFile(join(moved, "copy", name), "utf8")]),
        );
      const before = await contents();

      expect(await recoverContentTransfer(nest, id)).toMatchObject({
        status: "interrupted",
        recovery: "required",
        message: "Unable to verify the transfer destination during recovery",
      });
      expect(await contents()).toEqual(before);

      // The same transfer can finish once the original folder is back.
      await rm(join(nest, "archive"));
      await rename(moved, join(nest, "archive"));
      expect(await recoverContentTransfer(nest, id)).toMatchObject({ status: "complete" });
    }
  }, 20_000);

  test("leaves the source lock and page links intact when a symlink replaces a parent folder", async () => {
    const nest = await tempNest();
    const outside = await tempNest();
    await writePage(nest, "work/trip/page.md");
    await writeFile(join(nest, "work/trip/links.md"), "[[itinerary]]\n");
    await writePage(nest, "work/trip/days/itinerary.md");
    await refreshNestCatalog(nest);
    const id = await stopBefore(nest, "copy", "work/trip", "copy", "work/trip/links.md");
    const moved = join(outside, "work");
    await rename(join(nest, "work"), moved);
    await symlink(moved, join(nest, "work"), "junction");
    // Keep only the lock. A leftover temporary file could stop recovery even without the symlink
    // check.
    const lock = basename(fileLockPath("links.md"));
    for (const name of await leftovers(moved, "trip")) {
      if (name !== lock) await rm(join(moved, "trip", name));
    }

    expect(await recoverContentTransfer(nest, id)).toMatchObject({
      status: "interrupted",
      recovery: "required",
      message: "Recovery found changed copy source",
    });
    expect(await leftovers(moved, "trip")).toEqual([lock]);
    expect(await read(moved, "trip/links.md")).toBe("[[itinerary]]\n");
  });

  test("refuses to delete files through a symlink during copy rollback or move cleanup", async () => {
    // Interrupt the copy while it writes the destination and the move while it removes the source.
    for (const [operation, stopAt, linked, message] of [
      ["copy", "write", "archive", "Unable to verify the transfer destination during recovery"],
      [
        "move",
        "removeFile",
        "work",
        "Unable to finish cleaning up the move's source during recovery",
      ],
    ] as const) {
      const nest = await tempNest();
      const outside = await tempNest();
      for (const file of ["a.md", "b.md"]) await writePage(nest, `work/notes/${file}`);
      await mkdir(join(nest, "archive"));
      const plan = await planContentTransfer(operation, nest, "work/notes", nest, "archive/notes");
      const approval = {
        confirmed: true as const,
        planId: plan.id,
        authority: "local-api" as const,
      };
      const fs =
        stopAt === "write"
          ? goneBefore("", (args) => args.some((arg) => arg === join(nest, "archive/notes/b.md")))
          : goneBefore(
              "",
              (args, name) => name === "removeFile" && args[0] === join(nest, "work/notes/a.md"),
            );
      await executeContentTransfer(plan, approval, { fs }).catch(() => undefined);
      const moved = join(outside, linked);
      await rename(join(nest, linked), moved);
      await symlink(moved, join(nest, linked), "junction");
      const contents = async () => (await readdir(moved, { recursive: true })).sort();
      const before = await contents();
      expect(before).toContain(join("notes", "a.md"));

      expect(await recoverContentTransfer(nest, plan.id)).toMatchObject({
        status: "interrupted",
        recovery: "required",
        message,
      });
      expect(await contents()).toEqual(before);
    }
  });
});
