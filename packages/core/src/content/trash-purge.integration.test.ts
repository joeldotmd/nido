import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import type { TrashRetention } from "../settings/setting-choices.js";
import { refreshNestCatalog } from "./catalog.js";
import { readTrashedItem, readContentOrTrashed } from "./trash-read.js";
import { listTrash, moveToTrash } from "./trash.js";
import { deleteTrashEntry } from "./trash-delete.js";
import { purgeExpiredTrash } from "./trash-purge.js";
import { restoreFromTrash } from "./trash-restore.js";
import {
  TRASH_AUDIT_RELATIVE_DIR,
  TRASH_RELATIVE_DIR,
  type TrashFileSystem,
} from "./trash-state.js";
import { TrashAuditRecordSchema } from "./trash-types.js";

const TRASHED = new Date("2026-12-01T09:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const after = (ms: number) => () => new Date(TRASHED.getTime() + ms);

let dir = "";
let nest = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-trash-purge-"));
  nest = join(dir, "nest");
  await mkdir(join(nest, ".nido"), { recursive: true });
  await mkdir(join(nest, "inbox/receipts/2026"), { recursive: true });
  for (const name of ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"]) {
    await writeFile(join(nest, "inbox", name), name);
  }
  await writeFile(join(nest, "inbox/receipts/scan.pdf"), "scan!");
  await writeFile(join(nest, "inbox/receipts/2026/jan.pdf"), "january");
  await refreshNestCatalog(nest);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const trashPath = (...parts: string[]) => join(nest, TRASH_RELATIVE_DIR, ...parts);
const trash = (path: string, at = TRASHED) =>
  moveToTrash(nest, path, { authority: "local-cli", now: () => at });
const purge = (retention: TrashRetention, now: () => Date, fs?: TrashFileSystem) =>
  purgeExpiredTrash(nest, { retention, now, fs });
const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );
const entryIds = async () =>
  (await readdir(trashPath()).catch(() => [])).filter((name) => name !== ".gitignore").sort();
const audit = async (id: string) =>
  TrashAuditRecordSchema.parse(
    JSON.parse(await readFile(join(nest, TRASH_AUDIT_RELATIVE_DIR, `${id}.json`), "utf8")),
  );
const fileError = (code: string) => Object.assign(new Error(code), { code });
const withFs = (overrides: Partial<TrashFileSystem>): TrashFileSystem => ({
  ...nodeFileSystem,
  ...overrides,
});

describe("purgeExpiredTrash", () => {
  test("deletes an entry whose time is up and ends its audit `expired`, with no authority", async () => {
    const entry = await trash("inbox/receipts");
    const now = after(30 * DAY);

    expect(await purge("30-days", now)).toEqual({ deleted: 1, failed: 0 });

    expect(await entryIds()).toEqual([]);
    expect(await audit(entry.id)).toMatchObject({
      outcome: "expired",
      endedAt: now().toISOString(),
      endedAuthority: null,
      restoredTo: null,
    });
  });

  test("keeps an entry one millisecond short of its time, for every named time", async () => {
    const times = { "7-days": 7, "30-days": 30, "90-days": 90, "1-year": 365 } as const;
    for (const [retention, days] of Object.entries(times)) {
      const entry = await trash("inbox/a.txt");
      expect(await purge(retention as TrashRetention, after(days * DAY - 1))).toEqual({
        deleted: 0,
        failed: 0,
      });
      expect(await entryIds()).toEqual([entry.id]);
      expect(await purge(retention as TrashRetention, after(days * DAY))).toEqual({
        deleted: 1,
        failed: 0,
      });
      expect(await entryIds()).toEqual([]);
      await writeFile(join(nest, "inbox/a.txt"), "a");
    }
  });

  test("counts a custom time in hours, days, weeks of 7 days and months of 30 days", async () => {
    const times: [TrashRetention, number][] = [
      [{ amount: 12, unit: "hours" }, 12 * 60 * 60 * 1000],
      [{ amount: 2, unit: "days" }, 2 * DAY],
      [{ amount: 2, unit: "weeks" }, 14 * DAY],
      [{ amount: 1, unit: "months" }, 30 * DAY],
    ];
    for (const [retention, ms] of times) {
      const entry = await trash("inbox/a.txt");
      await purge(retention, after(ms - 1));
      expect(await entryIds()).toEqual([entry.id]);
      await purge(retention, after(ms));
      expect(await entryIds()).toEqual([]);
      await writeFile(join(nest, "inbox/a.txt"), "a");
    }
  });

  test("with Never, deletes nothing however old", async () => {
    const entry = await trash("inbox/a.txt");
    expect(await purge("never", after(10_000 * DAY))).toEqual({ deleted: 0, failed: 0 });
    expect(await entryIds()).toEqual([entry.id]);
  });

  test("applies a changed setting to what's already in the trash", async () => {
    const entry = await trash("inbox/a.txt");
    const tenDays = after(10 * DAY);

    expect((await listTrash(nest, { retention: "90-days" }))[0]?.expiresAt).toBe(
      after(90 * DAY)().toISOString(),
    );
    await purge("30-days", tenDays);
    expect(await entryIds()).toEqual([entry.id]);
    await purge("7-days", tenDays);
    expect(await entryIds()).toEqual([]);
  });

  test("leaves an entry trashed in the future (a clock that moved)", async () => {
    const entry = await trash("inbox/a.txt", new Date(TRASHED.getTime() + 100 * DAY));
    await purge("7-days", after(30 * DAY));
    expect(await entryIds()).toEqual([entry.id]);
  });

  test("never deletes a damaged entry: no readable record, a `trashedAt` it can't read, or a name that doesn't fit", async () => {
    const unreadable = await trash("inbox/a.txt");
    const badTime = await trash("inbox/b.txt");
    const wrongName = await trash("inbox/c.txt");
    await writeFile(trashPath(unreadable.id, "entry.json"), "{ not json");
    const record = JSON.parse(await readFile(trashPath(badTime.id, "entry.json"), "utf8"));
    await writeFile(
      trashPath(badTime.id, "entry.json"),
      JSON.stringify({ ...record, trashedAt: "yesterday" }),
    );
    const other = JSON.parse(await readFile(trashPath(wrongName.id, "entry.json"), "utf8"));
    await writeFile(
      trashPath(wrongName.id, "entry.json"),
      JSON.stringify({ ...other, name: "z.txt", path: "inbox/z.txt" }),
    );

    expect(await purge("7-days", after(365 * DAY))).toEqual({ deleted: 0, failed: 0 });
    expect(await entryIds()).toEqual([unreadable.id, badTime.id, wrongName.id].sort());
  });

  test("answers zeros, throws nothing and changes nothing when `.nido/trash` is missing or a file", async () => {
    expect(await purge("7-days", after(365 * DAY))).toEqual({ deleted: 0, failed: 0 });
    await writeFile(join(nest, TRASH_RELATIVE_DIR), "not a folder");
    expect(await purge("7-days", after(365 * DAY))).toEqual({ deleted: 0, failed: 0 });
    expect(await readFile(join(nest, TRASH_RELATIVE_DIR), "utf8")).toBe("not a folder");
  });

  test("never deletes through a `.nido/trash` that's a symlink to old entries outside the Nest", async () => {
    const entry = await trash("inbox/a.txt");
    const outside = join(dir, "outside-trash");
    await rm(outside, { recursive: true, force: true });
    await rename(trashPath(), outside);
    await symlink(outside, trashPath(), "dir");

    expect(await purge("7-days", after(365 * DAY))).toEqual({ deleted: 0, failed: 0 });
    expect(await exists(join(outside, entry.id, "item/a.txt"))).toBe(true);
  });

  test("skips an entry folder that's a file, a symlink, or whose `item` is a file", async () => {
    const outside = join(dir, "outside-entry");
    const linked = await trash("inbox/a.txt");
    const fileItem = await trash("inbox/b.txt");
    await rename(trashPath(linked.id), outside);
    await symlink(outside, trashPath(linked.id), "dir");
    await rm(trashPath(fileItem.id, "item"), { recursive: true });
    await writeFile(trashPath(fileItem.id, "item"), "a file");
    const asFile = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f70";
    await writeFile(trashPath(asFile), "a file");

    expect(await purge("7-days", after(365 * DAY))).toEqual({ deleted: 0, failed: 0 });
    expect(await exists(join(outside, "item/a.txt"))).toBe(true);
    expect(await exists(trashPath(fileItem.id, "item"))).toBe(true);
    expect(await exists(trashPath(asFile))).toBe(true);
  });

  test("an expired folder holding a link to outside the Nest: the link goes, the outside folder stays", async () => {
    const outside = join(dir, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "keep.txt"), "keep");
    await symlink(outside, join(nest, "inbox/receipts/link"), "dir");
    await trash("inbox/receipts");

    expect(await purge("7-days", after(7 * DAY))).toEqual({ deleted: 1, failed: 0 });
    expect(await readFile(join(outside, "keep.txt"), "utf8")).toBe("keep");
  });

  test("still deletes when `.nido/audit/trash` is a file", async () => {
    await trash("inbox/a.txt");
    await rm(join(nest, TRASH_AUDIT_RELATIVE_DIR), { recursive: true, force: true });
    await writeFile(join(nest, TRASH_AUDIT_RELATIVE_DIR), "not a folder");

    expect(await purge("7-days", after(7 * DAY))).toEqual({ deleted: 1, failed: 0 });
    expect(await entryIds()).toEqual([]);
  });

  test("a failure inside one entry leaves it listed `interrupted`, goes on with the others, and the next check finishes it", async () => {
    const at = (minute: number) => new Date(TRASHED.getTime() + minute * 60_000);
    const first = await trash("inbox/a.txt", at(2));
    const second = await trash("inbox/b.txt", at(1));
    const third = await trash("inbox/c.txt", at(0));
    const claim = trashPath(second.id, "deleting-");
    const fs = withFs({
      remove: async (path) => {
        if (path.startsWith(claim)) throw fileError("EACCES");
        return nodeFileSystem.remove(path);
      },
    });

    expect(await purge("7-days", after(30 * DAY), fs)).toEqual({ deleted: 2, failed: 1 });
    expect(await exists(trashPath(first.id))).toBe(false);
    expect(await exists(trashPath(third.id))).toBe(false);
    expect((await audit(first.id)).outcome).toBe("expired");
    expect((await listTrash(nest)).map((row) => row.id)).toEqual([second.id]);
    expect((await audit(second.id)).outcome).toBe("interrupted");

    expect(await purge("7-days", after(30 * DAY))).toEqual({ deleted: 1, failed: 0 });
    expect(await entryIds()).toEqual([]);
    expect((await audit(second.id)).outcome).toBe("expired");
  });

  test("an entry gone between the list and its removal isn't counted and isn't an error", async () => {
    const entry = await trash("inbox/a.txt");
    const fs = withFs({
      rename: async (from, to) => {
        if (from.startsWith(trashPath(entry.id, "item"))) {
          await rm(trashPath(entry.id), { recursive: true, force: true });
        }
        return nodeFileSystem.rename(from, to);
      },
    });

    expect(await purge("7-days", after(30 * DAY), fs)).toEqual({ deleted: 0, failed: 0 });
  });

  test("two purges at once delete each of five entries once, and the counts add up", async () => {
    for (const name of ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"]) await trash(`inbox/${name}`);

    const [one, two] = await Promise.all([
      purge("7-days", after(30 * DAY)),
      purge("7-days", after(30 * DAY)),
    ]);

    expect(one.deleted + two.deleted).toBe(5);
    expect(one.failed + two.failed).toBe(0);
    expect(await entryIds()).toEqual([]);
  });

  test("requests a turn per entry and skips only the entry that can't get one", async () => {
    for (const name of ["a.txt", "b.txt", "c.txt"]) await trash(`inbox/${name}`);
    const left: number[] = [];
    const result = await purgeExpiredTrash(nest, {
      retention: "7-days",
      now: after(30 * DAY),
      inTurn: async (task) => {
        left.push((await entryIds()).length);
        if (left.length === 2) throw new Error("no turn");
        return task();
      },
    });

    expect(left).toEqual([3, 2, 2]);
    expect(result).toEqual({ deleted: 2, failed: 1 });
    expect(await entryIds()).toHaveLength(1);
  });

  test("records the deletion time in the audit log after waiting for a turn", async () => {
    const entry = await trash("inbox/a.txt");
    let clock = after(30 * DAY)();
    const deletedAt = after(30 * DAY + 2 * 60 * 60 * 1000)();
    await purgeExpiredTrash(nest, {
      retention: "7-days",
      now: () => clock,
      inTurn: (task) => {
        clock = deletedAt;
        return task();
      },
    });

    expect((await audit(entry.id)).endedAt).toBe(deletedAt.toISOString());
  });

  test("deletes only entries that are still expired when their turn comes", async () => {
    for (const name of ["a.txt", "b.txt", "c.txt"]) await trash(`inbox/${name}`);
    const later: TrashRetention[] = ["7-days", "90-days", "never"];
    const result = await purgeExpiredTrash(nest, {
      retention: "7-days",
      now: after(30 * DAY),
      retentionNow: async () => later.shift() ?? "7-days",
    });

    expect(result).toEqual({ deleted: 1, failed: 0 });
    expect(await entryIds()).toHaveLength(2);
  });

  test("an entry's folder that stays while another call's lock file is in it still goes", async () => {
    const entry = await trash("inbox/receipts");
    const folder = trashPath(entry.id);
    const stray = join(folder, "deleting.json.nido-tmp-other");
    let held = false;
    let released = false;
    // Simulate Windows: a file another call still has open stays in the folder for 20ms after the
    // removal returns, however often it's removed.
    const fs = withFs({
      remove: async (path) => {
        await nodeFileSystem.remove(path);
        if (path !== folder || released) return;
        if (!held) setTimeout(() => (released = true), 20);
        held = true;
        await mkdir(folder);
        await writeFile(stray, "");
      },
    });

    const purged = await purge("7-days", after(30 * DAY), fs);

    expect(purged.deleted).toBe(1);
    expect(held).toBe(true);
    expect(await entryIds()).toEqual([]);
  });

  test("a purge and a delete at once on one entry: it's deleted once", async () => {
    const entry = await trash("inbox/receipts");
    const [purged] = await Promise.all([
      purge("7-days", after(30 * DAY)),
      deleteTrashEntry(nest, entry.id, { authority: "local-api", confirmed: true }).catch(
        () => undefined,
      ),
    ]);

    expect(purged.failed).toBe(0);
    expect(await entryIds()).toEqual([]);
  });

  test("an entry restored before the check isn't touched, and the restored item is whole", async () => {
    const entry = await trash("inbox/receipts");
    await restoreFromTrash(nest, entry.id, { authority: "local-cli" });

    expect(await purge("7-days", after(30 * DAY))).toEqual({ deleted: 0, failed: 0 });
    expect(await readFile(join(nest, "inbox/receipts/2026/jan.pdf"), "utf8")).toBe("january");
  });
});

describe("expiresAt", () => {
  test("listTrash fills it from `retention`; null with Never, for a damaged row, and without `retention`", async () => {
    const good = await trash("inbox/a.txt");
    const damaged = await trash("inbox/b.txt", new Date(TRASHED.getTime() - 1000));
    await writeFile(trashPath(damaged.id, "entry.json"), "{ not json");

    const rows = await listTrash(nest, { retention: "30-days" });
    expect(rows.map((row) => [row.id, row.expiresAt])).toEqual([
      [good.id, after(30 * DAY)().toISOString()],
      [damaged.id, null],
    ]);
    expect((await listTrash(nest, { retention: "never" })).map((row) => row.expiresAt)).toEqual([
      null,
      null,
    ]);
    expect((await listTrash(nest)).map((row) => row.expiresAt)).toEqual([null, null]);
  });

  test("a read by entry and by path fills `trash.expiresAt` and each `trashedAtPath` mark", async () => {
    const older = await trash("inbox/a.txt", new Date(TRASHED.getTime() - DAY));
    await writeFile(join(nest, "inbox/a.txt"), "again");
    const newer = await trash("inbox/a.txt");

    const byEntry = await readTrashedItem(nest, newer.id, { retention: "7-days" });
    expect(byEntry.trash?.expiresAt).toBe(after(7 * DAY)().toISOString());

    const byPath = await readContentOrTrashed(nest, "inbox/a.txt", {
      nestRoot: nest,
      retention: "7-days",
    });
    expect(byPath.trash?.expiresAt).toBe(after(7 * DAY)().toISOString());
    expect(byPath.trashedAtPath?.map((mark) => [mark.entryId, mark.expiresAt])).toEqual([
      [older.id, after(6 * DAY)().toISOString()],
    ]);

    const without = await readTrashedItem(nest, newer.id);
    expect(without.trash?.expiresAt).toBeNull();
  });
});
