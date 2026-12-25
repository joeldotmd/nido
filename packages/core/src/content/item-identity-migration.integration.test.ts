import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { sequentialIdFactory } from "../testing/sample-home.js";
import { createId } from "../utils/id.js";
import { refreshNestCatalog } from "./catalog.js";
import { recordClashText } from "./catalog-finding-text.js";
import { loadIdentityRecords } from "./item-identity-records.js";
import {
  migrateItemIdentityRecords,
  type ItemIdentityMigrationOptions,
} from "./item-identity-migration.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempNest(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "nido-id-migration-"));
  roots.push(root);
  await mkdir(join(root, ".nido", "content", "items"), { recursive: true });
  return root;
}

const content = (root: string, ...parts: string[]) => join(root, ".nido", "content", ...parts);
const json = (value: object) => `${JSON.stringify(value, null, 2)}\n`;

// The same IDs in every Nest, so an interrupted run can be compared with an uninterrupted one.
const ids = {
  file: createId(),
  folder: createId(),
  page: createId(),
  link: createId(),
  reference: createId(),
  broken: createId(),
  socket: createId(),
  current: createId(),
};

/** A Nest with every old kind, one record without `status`, and a record in the new shape. */
async function oldLayoutNest(): Promise<string> {
  const root = await tempNest();
  await writeFile(join(root, "a.bin"), "a");
  await mkdir(join(root, "box"));
  await writeFile(
    content(root, `${ids.file}.json`),
    json({ schema: "nido.content.v1", id: ids.file, kind: "file", path: "a.bin" }),
  );
  await writeFile(
    content(root, `${ids.folder}.json`),
    json({
      schema: "nido.content.v1",
      id: ids.folder,
      kind: "container",
      path: "gone",
      status: "missing",
    }),
  );
  await writeFile(
    content(root, `${ids.current}.json`),
    json({
      schema: "nido.item-identity.v1",
      id: ids.current,
      kind: "file",
      path: "new.bin",
      status: "active",
    }),
  );
  const item = (id: string, kind: string, path: string) =>
    writeFile(
      content(root, "items", `${id}.json`),
      json({ schema: "nido.item-identity.v1", id, kind, path, status: "active" }),
    );
  await item(ids.page, "markdown", "code/notes.md");
  await item(ids.link, "symlink", "link");
  await item(ids.reference, "reference", "a.nido-ref");
  await item(ids.broken, "invalid-reference", "b.nido-ref");
  await item(ids.socket, "unsupported", "socket");
  return root;
}

const newRecord = (id: string, kind: string, path: string, status = "active") => ({
  schema: "nido.item-identity.v1",
  id,
  kind,
  path,
  status,
});

/** The migration's options, the same in every run. */
function options(overrides: Partial<ItemIdentityMigrationOptions> = {}) {
  return {
    fs: nodeFileSystem,
    now: () => new Date("2026-11-17T10:00:00.000Z"),
    idFactory: sequentialIdFactory(),
    nidoVersion: "0.1.0",
    ...overrides,
  };
}

/**
 * Ignore random version values but check whether the format marker matches the current version.
 */
async function snapshot(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  const version = await readFile(content(root, "records-version"), "utf8").catch(() => null);
  const walk = async (dir: string): Promise<void> => {
    for (const name of (await readdir(dir)).sort()) {
      const path = join(dir, name);
      const key = relative(root, path).split("\\").join("/");
      if ((await stat(path)).isDirectory()) {
        files[key] = "<folder>";
        await walk(path);
      } else if (name === "format") {
        const text = await readFile(path, "utf8");
        const current = `nido.item-identity.v1\n${version === null ? "" : `${version}\n`}`;
        files[key] = text === current ? "<current format>" : text;
      } else if (name !== "records-version") {
        files[key] = await readFile(path, "utf8");
      }
    }
  };
  await walk(join(root, ".nido"));
  return files;
}

/** The node file system, failing its `failAt`th write, rename or new folder. */
function failingFileSystem(failAt: number) {
  let count = 0;
  const step = () => {
    count += 1;
    if (count === failAt) throw new Error(`simulated stop at step ${failAt}`);
  };
  return {
    ...nodeFileSystem,
    async writeText(path: string, text: string) {
      step();
      await nodeFileSystem.writeText(path, text);
    },
    async writeTextExclusive(path: string, text: string) {
      step();
      await nodeFileSystem.writeTextExclusive(path, text);
    },
    async rename(from: string, to: string) {
      step();
      await nodeFileSystem.rename(from, to);
    },
    async mkdir(path: string) {
      step();
      await nodeFileSystem.mkdir(path);
    },
  };
}

describe("moving item ID records into one store", () => {
  test("rewrites every old kind in the new shape, archives the old files and writes the audit file", async () => {
    const root = await oldLayoutNest();
    const before = await snapshot(root);
    const result = await migrateItemIdentityRecords(root, options());
    const migrationId = "01900000-0000-7000-8000-000000000001";
    expect(result).toEqual({
      status: "migrated",
      summary: {
        id: migrationId,
        auditPath: `.nido/audit/migrations/${migrationId}.json`,
        archivePath: `.nido/audit/migrations/${migrationId}/`,
        records: 7,
      },
    });

    const record = async (id: string) =>
      JSON.parse(await readFile(content(root, `${id}.json`), "utf8"));
    expect(await record(ids.file)).toEqual(newRecord(ids.file, "file", "a.bin"));
    expect(await record(ids.folder)).toEqual(newRecord(ids.folder, "container", "gone", "missing"));
    expect(await record(ids.page)).toEqual(newRecord(ids.page, "page", "code/notes.md"));
    expect(await record(ids.link)).toEqual(newRecord(ids.link, "symlink", "link"));
    expect(await record(ids.reference)).toEqual(
      newRecord(ids.reference, "reference", "a.nido-ref"),
    );
    expect(await record(ids.broken)).toEqual(newRecord(ids.broken, "reference", "b.nido-ref"));
    expect(await record(ids.socket)).toEqual(newRecord(ids.socket, "unsupported", "socket"));
    expect(await record(ids.current)).toEqual(newRecord(ids.current, "file", "new.bin"));
    await expect(stat(content(root, "items"))).rejects.toThrow();

    // The archive holds every old file as it was, and nothing else.
    const after = await snapshot(root);
    const archive = `.nido/audit/migrations/${migrationId}`;
    const archived = Object.entries(after).filter(([path]) => path.startsWith(`${archive}/`));
    expect(Object.fromEntries(archived)).toEqual<Record<string, string | undefined>>({
      [`${archive}/content`]: "<folder>",
      [`${archive}/content/${ids.file}.json`]: before[`.nido/content/${ids.file}.json`],
      [`${archive}/content/${ids.folder}.json`]: before[`.nido/content/${ids.folder}.json`],
      [`${archive}/items`]: "<folder>",
      ...Object.fromEntries(
        [ids.page, ids.link, ids.reference, ids.broken, ids.socket].map((id) => [
          `${archive}/items/${id}.json`,
          before[`.nido/content/items/${id}.json`],
        ]),
      ),
    });
    expect(JSON.parse(after[`${archive}.json`]!)).toEqual({
      schema: "nido.migration-audit.v1",
      id: migrationId,
      migration: "item-identity-records-to-one-store",
      completedAt: "2026-11-17T10:00:00.000Z",
      nidoVersion: "0.1.0",
      archive: `${archive}/`,
      records: {
        "nido.content.v1": { file: 1, container: 1 },
        items: { markdown: 1, symlink: 1, reference: 1, "invalid-reference": 1, unsupported: 1 },
      },
      defaultedStatus: 1,
    });
  });

  test("reads the same records before and after", async () => {
    const root = await oldLayoutNest();
    const before = await loadIdentityRecords(root);
    await migrateItemIdentityRecords(root, options());
    const after = await loadIdentityRecords(root);
    expect(after).toHaveLength(before.length);
    expect(after).toEqual(expect.arrayContaining(before));
  });

  test("changes nothing the second time", async () => {
    const root = await oldLayoutNest();
    await migrateItemIdentityRecords(root, options());
    const first = await snapshot(root);
    const version = await readFile(content(root, "records-version"), "utf8");
    expect(await migrateItemIdentityRecords(root, options())).toEqual({ status: "nothing-to-do" });
    expect(await snapshot(root)).toEqual(first);
    expect(await readFile(content(root, "records-version"), "utf8")).toBe(version);
  });

  test("marks the records changed once", async () => {
    const root = await oldLayoutNest();
    let marks = 0;
    const fs = {
      ...nodeFileSystem,
      async rename(from: string, to: string) {
        if (to === content(root, "records-version")) marks += 1;
        await nodeFileSystem.rename(from, to);
      },
    };
    await migrateItemIdentityRecords(root, options({ fs }));
    expect(marks).toBe(1);
  });

  test("finishes a run stopped at any step, as if it had never stopped", async () => {
    const expected = await snapshot(
      await oldLayoutNest().then(async (root) => {
        await migrateItemIdentityRecords(root, options());
        return root;
      }),
    );
    let failAt = 1;
    for (; ; failAt += 1) {
      const root = await oldLayoutNest();
      const stopped = await migrateItemIdentityRecords(
        root,
        options({ fs: failingFileSystem(failAt) }),
      ).then(
        () => false,
        () => true,
      );
      if (!stopped) break;
      // The reader sees every record, also halfway.
      expect(await loadIdentityRecords(root)).toHaveLength(8);
      // Stopped after the audit file, it has nothing left to do.
      const next = await migrateItemIdentityRecords(root, options());
      expect(["migrated", "nothing-to-do"]).toContain(next.status);
      expect(await snapshot(root)).toEqual(expected);
      await rm(root, { recursive: true, force: true });
    }
    // Every folder, archive copy, rewrite, copy up, the rename, the audit file and the version.
    expect(failAt).toBeGreaterThan(25);
  });

  test("keeps two active records for one path, one from each folder", async () => {
    const root = await tempNest();
    await writeFile(join(root, "a.bin"), "a");
    const [file, link] = [createId(), createId()];
    await writeFile(
      content(root, `${file}.json`),
      json({ schema: "nido.content.v1", id: file, kind: "file", path: "a.bin" }),
    );
    await writeFile(
      content(root, "items", `${link}.json`),
      json({ schema: "nido.item-identity.v1", id: link, kind: "symlink", path: "a.bin" }),
    );
    const result = await refreshNestCatalog(root);
    expect(result.migration?.records).toBe(2);
    expect(await loadIdentityRecords(root)).toEqual(
      expect.arrayContaining([
        newRecord(file, "file", "a.bin"),
        newRecord(link, "symlink", "a.bin"),
      ]),
    );
    expect(result.findings).toContainEqual(
      expect.objectContaining({ code: "invalid-content-identity", path: "a.bin" }),
    );
  });

  test("reads no record once the Nest is in one store", async () => {
    const migrated = await oldLayoutNest();
    await migrateItemIdentityRecords(migrated, options());
    // A Nest that never had old records, too.
    const current = await tempNest();
    await rm(content(current, "items"), { recursive: true });
    const id = createId();
    await writeFile(content(current, `${id}.json`), json(newRecord(id, "file", "a.bin")));
    await migrateItemIdentityRecords(current, options());

    for (const root of [migrated, current]) {
      const version = await readFile(content(root, "records-version"), "utf8").catch(() => null);
      expect(await readFile(content(root, "format"), "utf8")).toBe(
        version === null ? "nido.item-identity.v1\n" : `nido.item-identity.v1\n${version}\n`,
      );
      const reads: string[] = [];
      const fs = {
        ...nodeFileSystem,
        async readText(path: string) {
          reads.push(path);
          return nodeFileSystem.readText(path);
        },
      };
      expect(await migrateItemIdentityRecords(root, options({ fs }))).toEqual({
        status: "nothing-to-do",
      });
      // Only the marker and records-version.
      expect(reads.filter((path) => path.endsWith(".json"))).toEqual([]);
    }
  });

  test("still moves a record an older Nido wrote to .nido/content after the move", async () => {
    const root = await oldLayoutNest();
    await migrateItemIdentityRecords(root, options());
    // As an older Nido saves a file record: the record, then a new records-version.
    const id = createId();
    await writeFile(
      content(root, `${id}.json`),
      json({ schema: "nido.content.v1", id, kind: "file", path: "late.bin", status: "active" }),
    );
    await writeFile(content(root, "records-version"), createId());
    const result = await migrateItemIdentityRecords(root, options({ idFactory: createId }));
    expect(result).toMatchObject({ status: "migrated", summary: { records: 1 } });
    expect(await readFile(content(root, `${id}.json`), "utf8")).toBe(
      json(newRecord(id, "file", "late.bin")),
    );
  });

  test("still moves records an older Nido wrote to items/ after the move", async () => {
    const root = await oldLayoutNest();
    await migrateItemIdentityRecords(root, options());
    const id = createId();
    await mkdir(content(root, "items"));
    await writeFile(
      content(root, "items", `${id}.json`),
      json({ schema: "nido.item-identity.v1", id, kind: "symlink", path: "late-link" }),
    );
    const result = await migrateItemIdentityRecords(root, options({ idFactory: createId }));
    expect(result).toMatchObject({ status: "migrated", summary: { records: 1 } });
    expect(await loadIdentityRecords(root)).toEqual(
      expect.arrayContaining([newRecord(id, "symlink", "late-link")]),
    );
  });

  test("never guesses at an old kind in .nido/content", async () => {
    const root = await tempNest();
    const id = createId();
    await writeFile(
      content(root, `${id}.json`),
      json({ schema: "nido.item-identity.v1", id, kind: "invalid-reference", path: "a.nido-ref" }),
    );
    await expect(migrateItemIdentityRecords(root, options())).rejects.toThrow();
  });
});

describe("a catalog refresh", () => {
  test("moves a Nest's old records, also before its first catalog", async () => {
    const root = await tempNest();
    await symlink("missing-target", join(root, "link"));
    const id = createId();
    await writeFile(
      content(root, "items", `${id}.json`),
      json({ schema: "nido.item-identity.v1", id, kind: "symlink", path: "link" }),
    );
    const result = await refreshNestCatalog(root);
    expect(result.initialized).toBe(true);
    expect(result.migration).toMatchObject({ records: 1 });
    expect(result.index.entries.find((entry) => entry.path === "link")?.id).toBe(id);
    expect((await refreshNestCatalog(root)).migration).toBeUndefined();
  });

  test("stops a Nest's move on an ID with different records in both folders", async () => {
    const root = await oldLayoutNest();
    await writeFile(
      content(root, `${ids.link}.json`),
      json({ schema: "nido.content.v1", id: ids.link, kind: "file", path: "another-link" }),
    );
    const before = await snapshot(root);
    const result = await refreshNestCatalog(root);
    expect(result.migration).toBeUndefined();
    expect(result.findings).toContainEqual({
      code: "identity-conflict",
      id: ids.link,
      message: recordClashText(ids.link),
    });
    // Nothing but the catalog was written.
    const after = await snapshot(root);
    expect(Object.keys(after).filter((path) => !path.startsWith(".nido/catalog"))).toEqual(
      Object.keys(before),
    );
    for (const [path, text] of Object.entries(before)) expect(after[path]).toBe(text);
    await expect(stat(join(root, ".nido", "audit", "migrations"))).rejects.toThrow();
  });

  test("keeps the refresh's newer copy of an old record once a stopped move carries on", async () => {
    const root = await tempNest();
    await symlink("missing-target", join(root, "link"));
    await writeFile(join(root, "a.bin"), "a");
    const [link, clash] = [createId(), createId()];
    await writeFile(
      content(root, "items", `${link}.json`),
      json({ schema: "nido.item-identity.v1", id: link, kind: "symlink", path: "link" }),
    );
    // An ID in both old folders stops the move.
    await writeFile(
      content(root, `${clash}.json`),
      json({ schema: "nido.content.v1", id: clash, kind: "file", path: "a.bin" }),
    );
    await writeFile(
      content(root, "items", `${clash}.json`),
      json({ schema: "nido.item-identity.v1", id: clash, kind: "reference", path: "a.nido-ref" }),
    );
    await refreshNestCatalog(root);
    await rm(join(root, "link"));
    const deleted = await refreshNestCatalog(root);
    expect(deleted.migration).toBeUndefined();
    expect(deleted.events).toContainEqual(
      expect.objectContaining({ type: "deleted", id: link, path: "link" }),
    );

    // Someone settles the clash, and the next refresh moves the records.
    await rm(content(root, "items", `${clash}.json`));
    const moved = await refreshNestCatalog(root);
    expect(moved.migration).toMatchObject({ records: 2 });
    expect(moved.findings).toEqual([]);
    expect(await loadIdentityRecords(root)).toEqual(
      expect.arrayContaining([newRecord(link, "symlink", "link", "missing")]),
    );
  });
});
