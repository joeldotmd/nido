import { describe, expect, test } from "bun:test";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { nidoTempName } from "../filesystem/nest-exclusions.js";
import { NotRegularFileError } from "../filesystem/regular-file.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { createId } from "../utils/id.js";
import { identifyNonPageContent } from "./content-identity.js";
import { ensureItemId } from "./item-identity.js";
import { createNidoPageDocument } from "./page-metadata.js";
import { refreshNestCatalog } from "./catalog.js";
import { recordKindChangedText } from "./catalog-finding-text.js";
import {
  HISTORY_RELATIVE_PATH,
  readContentHistory,
  readResolvedContentHistory,
  saveCatalogIndex,
} from "./catalog-state.js";
import { loadIdentityRecords, saveItemIdentityRecord } from "./item-identity-records.js";

async function tempNest(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  await mkdir(join(root, ".nido"));
  return root;
}

describe("cataloging", () => {
  test("baselines quietly then records create, edit, move and delete without duplicate no-op history", async () => {
    const root = await tempNest("nido-catalog-basic-");
    try {
      const baseline = await refreshNestCatalog(root, { source: "startup" });
      expect(baseline.initialized).toBe(true);
      expect(baseline.events).toHaveLength(0);

      await writeFile(join(root, "notes.txt"), "one", "utf8");
      const created = await refreshNestCatalog(root, { source: "daemon" });
      expect(created.events).toEqual([
        expect.objectContaining({ type: "created", path: "notes.txt", confidence: "observed" }),
      ]);
      expect(created.events[0]?.id).toBeUndefined();

      await new Promise((resolve) => setTimeout(resolve, 5));
      await writeFile(join(root, "notes.txt"), "two-two", "utf8");
      const updated = await refreshNestCatalog(root, { source: "daemon" });
      expect(updated.events).toEqual([
        expect.objectContaining({ type: "updated", path: "notes.txt" }),
      ]);

      await rename(join(root, "notes.txt"), join(root, "renamed.txt"));
      const moved = await refreshNestCatalog(root, { source: "daemon" });
      expect(moved.events).toEqual([
        expect.objectContaining({
          type: "moved",
          fromPath: "notes.txt",
          path: "renamed.txt",
          confidence: "confirmed",
        }),
      ]);

      await rm(join(root, "renamed.txt"));
      const deleted = await refreshNestCatalog(root, { source: "daemon" });
      expect(deleted.events).toEqual([
        expect.objectContaining({ type: "deleted", path: "renamed.txt" }),
      ]);

      const beforeNoop = await readContentHistory(root);
      const noop = await refreshNestCatalog(root, { source: "periodic" });
      expect(noop.events).toHaveLength(0);
      expect(await readContentHistory(root)).toHaveLength(beforeNoop.length);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("doesn't record Nido's temp files", async () => {
    const root = await tempNest("nido-catalog-temp-");
    try {
      await refreshNestCatalog(root, { source: "startup" });
      await writeFile(join(root, "notes.txt"), "one", "utf8");
      await writeFile(join(root, nidoTempName("notes.txt", createId())), "two", "utf8");
      const created = await refreshNestCatalog(root, { source: "daemon" });
      expect(created.events).toEqual([
        expect.objectContaining({ type: "created", path: "notes.txt" }),
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("preserves Page UUID through an external move and notices page.md edits", async () => {
    const root = await tempNest("nido-catalog-page-");
    try {
      const id = createId();
      await mkdir(join(root, "project"));
      await writeFile(
        join(root, "project", "page.md"),
        createNidoPageDocument(id, "# One\n", { role: "project" }),
        "utf8",
      );
      await refreshNestCatalog(root, { source: "startup" });

      await rename(join(root, "project"), join(root, "renamed-project"));
      const moved = await refreshNestCatalog(root, { source: "daemon" });
      expect(moved.events).toEqual([
        expect.objectContaining({
          type: "moved",
          id,
          fromPath: "project",
          path: "renamed-project",
          confidence: "confirmed",
        }),
      ]);

      await new Promise((resolve) => setTimeout(resolve, 5));
      await writeFile(
        join(root, "renamed-project", "page.md"),
        createNidoPageDocument(id, "# Two changed\n", { role: "project" }),
        "utf8",
      );
      const edited = await refreshNestCatalog(root, { source: "daemon" });
      expect(edited.events).toEqual([
        expect.objectContaining({ type: "updated", id, path: "renamed-project" }),
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("keeps explicit non-Page identity through a same-filesystem external move", async () => {
    const root = await tempNest("nido-catalog-identity-");
    try {
      await writeFile(join(root, "asset.bin"), new Uint8Array([1, 2, 3]));
      const identified = await identifyNonPageContent(root, "asset.bin");
      expect(identified.reused).toBe(false);
      await refreshNestCatalog(root, { source: "startup" });

      await rename(join(root, "asset.bin"), join(root, "moved.bin"));
      const result = await refreshNestCatalog(root, { source: "daemon" });
      expect(result.events).toEqual([
        expect.objectContaining({
          type: "moved",
          id: identified.record.id,
          fromPath: "asset.bin",
          path: "moved.bin",
          confidence: "confirmed",
        }),
      ]);

      const record = JSON.parse(
        await readFile(join(root, ".nido", "content", `${identified.record.id}.json`), "utf8"),
      );
      expect(record).toMatchObject({
        schema: "nido.item-identity.v1",
        id: identified.record.id,
        kind: "file",
        path: "moved.bin",
      });
      const indexed = result.index.entries.find((entry) => entry.path === "moved.bin");
      expect(indexed?.id).toBe(identified.record.id);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("keeps the ID of an item given one since the last refresh through a move on disk", async () => {
    const root = await tempNest("nido-catalog-new-record-");
    try {
      // Inside a Git repository, a Page's ID is only in Nido's records.
      await writeGitRepository(join(root, "app"));
      await writeFile(join(root, "app", "README.md"), "# App\n");
      await writeFile(join(root, "asset.bin"), new Uint8Array([1, 2, 3]));
      await refreshNestCatalog(root, { source: "startup" });
      const page = await ensureItemId(root, "app/README.md");
      const file = await identifyNonPageContent(root, "asset.bin");

      await rename(join(root, "app", "README.md"), join(root, "app", "NOTES.md"));
      await rename(join(root, "asset.bin"), join(root, "moved.bin"));
      const result = await refreshNestCatalog(root, { source: "daemon" });
      expect(result.events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: "moved", id: page.id, path: "app/NOTES.md" }),
          expect.objectContaining({ type: "moved", id: file.record.id, path: "moved.bin" }),
        ]),
      );
      const records = await loadIdentityRecords(root);
      expect(records.find((record) => record.id === page.id)).toMatchObject({
        path: "app/NOTES.md",
        status: "active",
      });
      expect(records.find((record) => record.id === file.record.id)).toMatchObject({
        path: "moved.bin",
        status: "active",
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("uses Nido move intent to preserve ordinary-file move history across copy-delete execution", async () => {
    const root = await tempNest("nido-catalog-known-move-");
    try {
      await writeFile(join(root, "source.txt"), "move me", "utf8");
      await refreshNestCatalog(root, { source: "startup" });

      await copyFile(join(root, "source.txt"), join(root, "target.txt"));
      await rm(join(root, "source.txt"));

      const result = await refreshNestCatalog(root, {
        source: "nido-operation",
        intents: [{ type: "move", fromPath: "source.txt", toPath: "target.txt" }],
      });

      expect(result.events).toEqual([
        expect.objectContaining({
          type: "moved",
          fromPath: "source.txt",
          path: "target.txt",
          source: "nido-operation",
          confidence: "confirmed",
        }),
      ]);
      expect(
        result.events.some((event) => event.type === "created" && event.path === "target.txt"),
      ).toBe(false);
      expect(
        result.events.some((event) => event.type === "deleted" && event.path === "source.txt"),
      ).toBe(false);

      const history = await readResolvedContentHistory(root, "target.txt");
      expect(history).toEqual([
        expect.objectContaining({ type: "moved", fromPath: "source.txt", path: "target.txt" }),
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("resolved ordinary-file history follows confirmed moves but stops at path reuse", async () => {
    const root = await tempNest("nido-catalog-path-history-");
    try {
      await refreshNestCatalog(root, { source: "startup" });
      await writeFile(join(root, "source.txt"), "first", "utf8");
      await refreshNestCatalog(root, { source: "nido-operation" });
      await copyFile(join(root, "source.txt"), join(root, "target.txt"));
      await rm(join(root, "source.txt"));
      await refreshNestCatalog(root, {
        source: "nido-operation",
        intents: [{ type: "move", fromPath: "source.txt", toPath: "target.txt" }],
      });

      const movedHistory = await readResolvedContentHistory(root, "target.txt");
      expect(movedHistory).toEqual([
        expect.objectContaining({ type: "created", path: "source.txt" }),
        expect.objectContaining({ type: "moved", fromPath: "source.txt", path: "target.txt" }),
      ]);

      await rm(join(root, "target.txt"));
      await refreshNestCatalog(root, { source: "daemon" });
      const deletedHistory = await readResolvedContentHistory(root, "target.txt");
      expect(deletedHistory).toEqual([
        expect.objectContaining({ type: "created", path: "source.txt" }),
        expect.objectContaining({ type: "moved", fromPath: "source.txt", path: "target.txt" }),
        expect.objectContaining({ type: "deleted", path: "target.txt" }),
      ]);

      await writeFile(join(root, "target.txt"), "second", "utf8");
      await refreshNestCatalog(root, { source: "daemon" });

      const reusedHistory = await readResolvedContentHistory(root, "target.txt");
      expect(reusedHistory).toEqual([
        expect.objectContaining({ type: "created", path: "target.txt" }),
      ]);
      expect(reusedHistory[0]).not.toHaveProperty("id");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("does not bulk-allocate UUIDs and surfaces duplicate Page identity", async () => {
    const root = await tempNest("nido-catalog-conflict-");
    try {
      await writeFile(join(root, "ordinary.txt"), "plain", "utf8");
      const id = createId();
      for (const name of ["a", "b"]) {
        await mkdir(join(root, name));
        await writeFile(
          join(root, name, "page.md"),
          createNidoPageDocument(id, `# ${name}\n`),
          "utf8",
        );
      }

      const result = await refreshNestCatalog(root, { source: "startup" });
      expect(
        result.index.entries.find((entry) => entry.path === "ordinary.txt")?.id,
      ).toBeUndefined();
      expect(result.findings).toContainEqual(
        expect.objectContaining({ code: "identity-conflict", id }),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("does not treat a different Page UUID at the same path as identity continuity", async () => {
    const root = await tempNest("nido-catalog-page-replaced-");
    try {
      const oldId = createId();
      const newId = createId();
      await mkdir(join(root, "page"));
      await writeFile(
        join(root, "page", "page.md"),
        createNidoPageDocument(oldId, "# Old\n"),
        "utf8",
      );
      await refreshNestCatalog(root, { source: "startup" });

      await writeFile(
        join(root, "page", "page.md"),
        createNidoPageDocument(newId, "# New\n"),
        "utf8",
      );
      const result = await refreshNestCatalog(root, { source: "daemon" });

      expect(result.findings).toContainEqual(
        expect.objectContaining({ code: "identity-conflict", path: "page", id: newId }),
      );
      expect(result.events).toContainEqual(
        expect.objectContaining({ type: "deleted", path: "page", id: oldId }),
      );
      expect(result.events).toContainEqual(
        expect.objectContaining({ type: "created", path: "page", id: newId }),
      );
      expect(result.events.some((event) => event.type === "updated" && event.path === "page")).toBe(
        false,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("migrates older derived v1 index entries that predate status tracking", async () => {
    const root = await tempNest("nido-catalog-index-upgrade-");
    try {
      await writeFile(join(root, "old.txt"), "content", "utf8");
      await mkdir(join(root, ".nido", "catalog"), { recursive: true });
      await writeFile(
        join(root, ".nido", "catalog", "index.json"),
        JSON.stringify(
          {
            schema: "nido.reconciliation-index.v1",
            generatedAt: new Date().toISOString(),
            entries: [
              { path: ".", kind: "container" },
              { path: "old.txt", kind: "file" },
            ],
          },
          null,
          2,
        ),
        "utf8",
      );

      const result = await refreshNestCatalog(root, { source: "on-demand" });
      expect(result.index.entries.every((entry) => entry.status === "present")).toBe(true);
      expect(result.findings).toHaveLength(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("does not silently reattach non-Page identity when a deleted path is recreated as a new object", async () => {
    const root = await tempNest("nido-catalog-nonpage-reappear-");
    try {
      await writeFile(join(root, "asset.bin"), new Uint8Array([1, 2, 3]));
      const identified = await identifyNonPageContent(root, "asset.bin");
      await refreshNestCatalog(root, { source: "startup" });

      await rm(join(root, "asset.bin"));
      const deleted = await refreshNestCatalog(root, { source: "daemon" });
      expect(deleted.events).toContainEqual(
        expect.objectContaining({ type: "deleted", id: identified.record.id, path: "asset.bin" }),
      );
      expect(await loadIdentityRecords(root)).toContainEqual(
        expect.objectContaining({
          id: identified.record.id,
          path: "asset.bin",
          status: "missing",
        }),
      );

      await writeFile(join(root, "asset.bin"), new Uint8Array([1, 2, 3]));
      const recreated = await refreshNestCatalog(root, { source: "daemon" });
      expect(recreated.findings).toEqual([]);
      expect(recreated.events).not.toContainEqual(
        expect.objectContaining({ type: "reappeared", id: identified.record.id }),
      );
      expect(recreated.events.some((event) => event.type === "reappeared")).toBe(false);
      expect(recreated.events).toContainEqual(
        expect.objectContaining({ type: "created", path: "asset.bin", id: undefined }),
      );
      expect(
        recreated.index.entries.find(
          (entry) => entry.path === "asset.bin" && entry.status === "present",
        )?.id,
      ).toBeUndefined();
      const resolvedHistory = await readResolvedContentHistory(root, "asset.bin");
      expect(resolvedHistory).toEqual([
        expect.objectContaining({ type: "created", path: "asset.bin" }),
      ]);
      expect(resolvedHistory[0]).not.toHaveProperty("id");
      expect(await refreshNestCatalog(root, { source: "on-demand" })).toMatchObject({
        findings: [],
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("migrates a legacy stale active binding to a missing tombstone when its path was reused", async () => {
    const root = await tempNest("nido-catalog-nonpage-legacy-stale-binding-");
    try {
      await writeFile(join(root, "asset.bin"), "old", "utf8");
      const identified = await identifyNonPageContent(root, "asset.bin");
      await refreshNestCatalog(root, { source: "startup" });
      await rm(join(root, "asset.bin"));
      await refreshNestCatalog(root, { source: "daemon" });

      const records = await loadIdentityRecords(root);
      const oldRecord = records.find((record) => record.id === identified.record.id)!;
      await saveItemIdentityRecord(root, { ...oldRecord, status: "active" });
      await writeFile(join(root, "asset.bin"), "replacement", "utf8");

      const migrated = await refreshNestCatalog(root, { source: "on-demand" });
      expect(migrated.findings).toEqual([]);
      expect(migrated.events).toContainEqual(
        expect.objectContaining({ type: "created", path: "asset.bin", id: undefined }),
      );
      expect(migrated.events.some((event) => event.type === "reappeared")).toBe(false);
      expect(await loadIdentityRecords(root)).toContainEqual(
        expect.objectContaining({ id: identified.record.id, status: "missing" }),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reactivates a missing non-Page UUID when the same filesystem object genuinely returns", async () => {
    const root = await tempNest("nido-catalog-nonpage-return-");
    const outside = await mkdtemp(join(tmpdir(), "nido-catalog-nonpage-return-outside-"));
    try {
      await writeFile(join(root, "asset.bin"), "same object", "utf8");
      const identified = await identifyNonPageContent(root, "asset.bin");
      await refreshNestCatalog(root, { source: "startup" });

      await rename(join(root, "asset.bin"), join(outside, "asset.bin"));
      await refreshNestCatalog(root, { source: "daemon" });
      expect(await loadIdentityRecords(root)).toContainEqual(
        expect.objectContaining({ id: identified.record.id, status: "missing" }),
      );

      await rename(join(outside, "asset.bin"), join(root, "restored.bin"));
      const restored = await refreshNestCatalog(root, { source: "daemon" });
      expect(restored.findings).toEqual([]);
      expect(restored.events).toContainEqual(
        expect.objectContaining({
          type: "reappeared",
          id: identified.record.id,
          fromPath: "asset.bin",
          path: "restored.bin",
          confidence: "confirmed",
        }),
      );
      expect(await loadIdentityRecords(root)).toContainEqual(
        expect.objectContaining({
          id: identified.record.id,
          path: "restored.bin",
          status: "active",
        }),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  test("explicitly identifying a replacement at a reused path allocates a fresh active UUID", async () => {
    const root = await tempNest("nido-catalog-nonpage-reidentify-replacement-");
    try {
      await writeFile(join(root, "asset.bin"), "old", "utf8");
      const oldIdentity = await identifyNonPageContent(root, "asset.bin");
      await refreshNestCatalog(root, { source: "startup" });
      await rm(join(root, "asset.bin"));
      await refreshNestCatalog(root, { source: "daemon" });
      await writeFile(join(root, "asset.bin"), "replacement", "utf8");
      await refreshNestCatalog(root, { source: "daemon" });

      const replacement = await identifyNonPageContent(root, "asset.bin");
      expect(replacement.reused).toBe(false);
      expect(replacement.record.id).not.toBe(oldIdentity.record.id);
      expect(await loadIdentityRecords(root)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: oldIdentity.record.id, status: "missing" }),
          expect.objectContaining({
            id: replacement.record.id,
            path: "asset.bin",
            status: "active",
          }),
        ]),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("gives a file its ID when a record of another kind is still active at its path", async () => {
    const root = await tempNest("nido-catalog-replaced-link-");
    try {
      // Replace the symlink between refreshes. An intervening refresh would mark its record
      // missing.
      await symlink("target", join(root, "asset"));
      const link = {
        schema: "nido.item-identity.v1" as const,
        id: createId(),
        kind: "symlink" as const,
        path: "asset",
        status: "active" as const,
      };
      await saveItemIdentityRecord(root, link);
      await rm(join(root, "asset"));
      await writeFile(join(root, "asset"), "file", "utf8");

      const file = await identifyNonPageContent(root, "asset");
      await refreshNestCatalog(root, { source: "startup" });
      // Every later refresh, not only the one that saw the change.
      const refreshed = await refreshNestCatalog(root, { source: "daemon" });
      const entry = refreshed.index.entries.find(
        (candidate) => candidate.path === "asset" && candidate.status === "present",
      );
      expect(entry).toMatchObject({ kind: "file", id: file.record.id });
      // The symlink's record still needs a person, as a record whose kind no longer matches.
      expect(refreshed.findings).toEqual([
        {
          code: "invalid-content-identity",
          id: link.id,
          path: "asset",
          message: recordKindChangedText("asset", "symlink", "file"),
        },
      ]);
      expect(await loadIdentityRecords(root)).toContainEqual(link);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // A Page keeps its ID in a record when its frontmatter can't hold it.
  const recordedItems: {
    kind: "symlink" | "reference" | "page";
    ext: string;
    make: (path: string) => Promise<void>;
  }[] = [
    { kind: "symlink", ext: "", make: (path) => symlink("target", path) },
    { kind: "reference", ext: ".nido-ref", make: (path) => writeFile(path, "{}\n") },
    { kind: "page", ext: ".md", make: (path) => writeFile(path, "# Notes\n") },
  ];

  test.each(recordedItems)(
    "follows a $kind's ID record through a move, a delete and its return",
    async ({ kind, ext, make }) => {
      const root = await tempNest(`nido-catalog-${kind}-record-`);
      const outside = await mkdtemp(join(tmpdir(), `nido-catalog-${kind}-record-outside-`));
      try {
        await make(join(root, `a${ext}`));
        const id = createId();
        const record = { schema: "nido.item-identity.v1" as const, id, kind, path: `a${ext}` };
        await saveItemIdentityRecord(root, { ...record, status: "active" });
        await refreshNestCatalog(root, { source: "startup" });

        await rename(join(root, `a${ext}`), join(root, `b${ext}`));
        const moved = await refreshNestCatalog(root, { source: "daemon" });
        expect(moved.findings).toEqual([]);
        expect(moved.events).toEqual([
          expect.objectContaining({ type: "moved", id, fromPath: `a${ext}`, path: `b${ext}` }),
        ]);
        expect(await loadIdentityRecords(root)).toEqual([
          { ...record, path: `b${ext}`, status: "active" },
        ]);

        await rename(join(root, `b${ext}`), join(outside, `b${ext}`));
        const deleted = await refreshNestCatalog(root, { source: "daemon" });
        expect(deleted.findings).toEqual([]);
        expect(deleted.events).toEqual([
          expect.objectContaining({ type: "deleted", id, path: `b${ext}` }),
        ]);
        expect(await loadIdentityRecords(root)).toEqual([
          { ...record, path: `b${ext}`, status: "missing" },
        ]);

        await rename(join(outside, `b${ext}`), join(root, `c${ext}`));
        const returned = await refreshNestCatalog(root, { source: "daemon" });
        expect(returned.findings).toEqual([]);
        expect(returned.events).toEqual([
          expect.objectContaining({ type: "reappeared", id, fromPath: `b${ext}`, path: `c${ext}` }),
        ]);
        expect(await loadIdentityRecords(root)).toEqual([
          { ...record, path: `c${ext}`, status: "active" },
        ]);
      } finally {
        await rm(root, { recursive: true, force: true });
        await rm(outside, { recursive: true, force: true });
      }
    },
  );

  test("rapid delete and recreate cannot reuse an identified file UUID even if the filesystem reuses an inode", async () => {
    const root = await tempNest("nido-catalog-nonpage-rapid-recreate-");
    try {
      await writeFile(join(root, "asset.bin"), "old", "utf8");
      const identified = await identifyNonPageContent(root, "asset.bin");
      await refreshNestCatalog(root, { source: "startup" });
      await rm(join(root, "asset.bin"));
      await refreshNestCatalog(root, { source: "daemon" });

      await writeFile(join(root, "asset.bin"), "new object", "utf8");
      const recreated = await refreshNestCatalog(root, { source: "daemon" });
      expect(
        recreated.events.some(
          (event) => event.type === "reappeared" && event.id === identified.record.id,
        ),
      ).toBe(false);
      expect(recreated.events).toContainEqual(
        expect.objectContaining({ type: "created", path: "asset.bin", id: undefined }),
      );
      expect(
        recreated.index.entries.find(
          (entry) => entry.path === "asset.bin" && entry.status === "present",
        )?.id,
      ).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("does not use a weak dev+inode key to resurrect a deleted non-Page identity", async () => {
    const root = await tempNest("nido-catalog-nonpage-weak-object-key-");
    try {
      await writeFile(join(root, "asset.bin"), "old", "utf8");
      const identified = await identifyNonPageContent(root, "asset.bin");
      const fs = {
        ...nodeFileSystem,
        async describe(path: string) {
          const details = await nodeFileSystem.describe!(path);
          if (details && path === join(root, "asset.bin")) {
            return { ...details, objectKey: "1:2" };
          }
          return details;
        },
      };
      await refreshNestCatalog(root, { fs, source: "startup" });
      await rm(join(root, "asset.bin"));
      await refreshNestCatalog(root, { fs, source: "daemon" });
      await writeFile(join(root, "asset.bin"), "new", "utf8");

      const recreated = await refreshNestCatalog(root, { fs, source: "daemon" });
      expect(
        recreated.events.some(
          (event) => event.type === "reappeared" && event.id === identified.record.id,
        ),
      ).toBe(false);
      expect(recreated.events).toContainEqual(
        expect.objectContaining({ type: "created", path: "asset.bin", id: undefined }),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("keeps deleted Page last-known state and recognizes the same UUID when it reappears", async () => {
    const root = await tempNest("nido-catalog-reappear-");
    try {
      const id = createId();
      await mkdir(join(root, "page"));
      await writeFile(
        join(root, "page", "page.md"),
        createNidoPageDocument(id, "# Page\n"),
        "utf8",
      );
      await refreshNestCatalog(root, { source: "startup" });

      await rm(join(root, "page"), { recursive: true, force: true });
      const missing = await refreshNestCatalog(root, { source: "daemon" });
      expect(missing.events).toContainEqual(
        expect.objectContaining({ type: "deleted", id, path: "page" }),
      );
      expect(missing.index.entries).toContainEqual(
        expect.objectContaining({ id, path: "page", status: "missing" }),
      );

      await mkdir(join(root, "restored"));
      await writeFile(
        join(root, "restored", "page.md"),
        createNidoPageDocument(id, "# Restored\n"),
        "utf8",
      );
      const restored = await refreshNestCatalog(root, { source: "daemon" });
      expect(restored.events).toContainEqual(
        expect.objectContaining({
          type: "reappeared",
          id,
          fromPath: "page",
          path: "restored",
          confidence: "confirmed",
        }),
      );
      expect(
        restored.index.entries.some((entry) => entry.id === id && entry.status === "missing"),
      ).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("cataloging a Nest that holds Git repositories", () => {
  test("records each .git as a repository's mark and nothing inside it", async () => {
    const root = await tempNest("nido-catalog-git-");
    try {
      await writeGitRepository(root);
      await mkdir(join(root, "code", "app"), { recursive: true });
      await writeGitRepository(join(root, "code", "app"));
      await writeFile(join(root, "code", "app", "readme.md"), "# App\n", "utf8");
      await mkdir(join(root, "work"));
      await writeFile(join(root, "work", ".git"), "gitdir: ../.git/worktrees/work\n", "utf8");

      const { index } = await refreshNestCatalog(root, { source: "startup" });

      const paths = index.entries.map((entry) => entry.path);
      expect(paths).toContain(".git");
      expect(paths).toContain("code/app/.git");
      expect(paths).toContain("code/app/readme.md");
      expect(paths).toContain("work/.git");
      expect(paths.filter((path) => path.includes(".git/"))).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("drops what an older index recorded inside .git without writing deletions", async () => {
    const root = await tempNest("nido-catalog-old-git-");
    try {
      await writeGitRepository(root);
      await writeFile(join(root, "notes.md"), "# Notes\n", "utf8");
      const { index } = await refreshNestCatalog(root, { source: "startup" });
      // What an index written before `.git` was skipped holds.
      await saveCatalogIndex(root, {
        ...index,
        entries: [
          ...index.entries,
          { path: ".git/HEAD", kind: "file", status: "present", revision: "21:1" },
          { path: ".git/objects", kind: "container", status: "present" },
          { path: ".git/refs", kind: "container", status: "missing" },
        ],
      });
      const historyBefore = await readContentHistory(root);

      const refreshed = await refreshNestCatalog(root, { source: "daemon" });

      expect(refreshed.events).toEqual([]);
      expect(await readContentHistory(root)).toHaveLength(historyBefore.length);
      expect(refreshed.index.entries.map((entry) => entry.path)).toEqual([".", ".git", "notes.md"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("repairing ID records that lost their item", () => {
  type RecordedKind = "symlink" | "reference" | "page" | "file" | "unsupported";

  /** An active record, as one left behind when its item moved or went before the refresh followed it. */
  async function lostRecord(root: string, kind: RecordedKind, path: string) {
    const record = {
      schema: "nido.item-identity.v1" as const,
      id: createId(),
      kind,
      path,
      status: "active" as const,
    };
    await saveItemIdentityRecord(root, record);
    return record;
  }

  test.each([
    { kind: "symlink" as const, ext: "", make: (path: string) => symlink("target", path) },
    { kind: "reference" as const, ext: ".nido-ref", make: (path: string) => writeFile(path, "{}") },
    { kind: "page" as const, ext: ".md", make: (path: string) => writeFile(path, "# Notes\n") },
  ])("reconnects a $kind's record to its item along its earlier moves", async (item) => {
    const { kind, ext, make } = item;
    const root = await tempNest(`nido-catalog-repair-${kind}-`);
    try {
      await make(join(root, `a${ext}`));
      await refreshNestCatalog(root, { source: "startup" });
      await rename(join(root, `a${ext}`), join(root, `b${ext}`));
      await refreshNestCatalog(root, { source: "daemon" });
      await rename(join(root, `b${ext}`), join(root, `c${ext}`));
      await refreshNestCatalog(root, { source: "daemon" });
      const record = await lostRecord(root, kind, `a${ext}`);
      const history = await readContentHistory(root);

      const repaired = await refreshNestCatalog(root, { source: "on-demand" });
      expect(repaired.repair).toEqual({ reconnected: 1, markedMissing: 0 });
      expect(repaired.findings).toEqual([]);
      expect(repaired.events).toEqual([]);
      expect(await readContentHistory(root)).toEqual(history);
      expect(await loadIdentityRecords(root)).toEqual([{ ...record, path: `c${ext}` }]);
      expect(repaired.index.entries.find((entry) => entry.path === `c${ext}`)?.id).toBe(record.id);

      const next = await refreshNestCatalog(root, { source: "daemon" });
      expect(next.repair).toBeUndefined();
      expect(next.events).toEqual([]);
      expect(next.index.entries.find((entry) => entry.path === `c${ext}`)?.id).toBe(record.id);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("marks a record missing when nothing is at its path and nothing moved from it", async () => {
    const root = await tempNest("nido-catalog-repair-gone-");
    try {
      await refreshNestCatalog(root, { source: "startup" });
      const record = await lostRecord(root, "reference", "gone.nido-ref");
      const repaired = await refreshNestCatalog(root, { source: "on-demand" });
      expect(repaired.repair).toEqual({ reconnected: 0, markedMissing: 1 });
      expect(repaired.findings).toEqual([]);
      expect(repaired.events).toEqual([]);
      expect(await loadIdentityRecords(root)).toEqual([{ ...record, status: "missing" }]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("marks a record missing when more than one item moved from its path", async () => {
    const root = await tempNest("nido-catalog-repair-unclear-");
    try {
      await symlink("target", join(root, "a"));
      await refreshNestCatalog(root, { source: "startup" });
      await rename(join(root, "a"), join(root, "b"));
      await refreshNestCatalog(root, { source: "daemon" });
      await symlink("target", join(root, "a"));
      await refreshNestCatalog(root, { source: "daemon" });
      await rename(join(root, "a"), join(root, "c"));
      await refreshNestCatalog(root, { source: "daemon" });
      const record = await lostRecord(root, "symlink", "a");

      const repaired = await refreshNestCatalog(root, { source: "on-demand" });
      expect(repaired.repair).toEqual({ reconnected: 0, markedMissing: 1 });
      expect(repaired.findings).toEqual([]);
      expect(await loadIdentityRecords(root)).toEqual([{ ...record, status: "missing" }]);
      expect(repaired.index.entries.filter((entry) => entry.id)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("doesn't follow the moves of a later item that took its path", async () => {
    const root = await tempNest("nido-catalog-repair-later-item-");
    try {
      await symlink("target", join(root, "a"));
      await refreshNestCatalog(root, { source: "startup" });
      await rm(join(root, "a"));
      await refreshNestCatalog(root, { source: "daemon" });
      await symlink("other", join(root, "a"));
      await refreshNestCatalog(root, { source: "daemon" });
      await rename(join(root, "a"), join(root, "b"));
      await refreshNestCatalog(root, { source: "daemon" });
      const record = await lostRecord(root, "symlink", "a");

      const repaired = await refreshNestCatalog(root, { source: "on-demand" });
      expect(repaired.repair).toEqual({ reconnected: 0, markedMissing: 1 });
      expect(await loadIdentityRecords(root)).toEqual([{ ...record, status: "missing" }]);
      expect(repaired.index.entries.filter((entry) => entry.id)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("marks a record missing when its item was deleted further along its moves", async () => {
    const root = await tempNest("nido-catalog-repair-deleted-later-");
    try {
      await symlink("target", join(root, "a"));
      await refreshNestCatalog(root, { source: "startup" });
      await rename(join(root, "a"), join(root, "b"));
      await refreshNestCatalog(root, { source: "daemon" });
      await rm(join(root, "b"));
      await symlink("target", join(root, "a2"));
      await refreshNestCatalog(root, { source: "daemon" });
      await rename(join(root, "a2"), join(root, "b"));
      await refreshNestCatalog(root, { source: "daemon" });
      const first = await lostRecord(root, "symlink", "a");
      const second = await lostRecord(root, "symlink", "a2");

      const repaired = await refreshNestCatalog(root, { source: "on-demand" });
      expect(repaired.repair).toEqual({ reconnected: 1, markedMissing: 1 });
      expect(repaired.findings).toEqual([]);
      expect(await loadIdentityRecords(root)).toEqual(
        expect.arrayContaining([
          { ...first, status: "missing" },
          { ...second, path: "b" },
        ]),
      );
      const present = repaired.index.entries.filter((entry) => entry.status === "present");
      expect(present.find((entry) => entry.path === "b")?.id).toBe(second.id);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("leaves records that need a person, and unsupported ones, as they are", async () => {
    const root = await tempNest("nido-catalog-repair-leave-");
    try {
      await refreshNestCatalog(root, { source: "startup" });
      const first = await lostRecord(root, "file", "gone.bin");
      const second = await lostRecord(root, "file", "gone.bin");
      const socket = await lostRecord(root, "unsupported", "socket");

      const refreshed = await refreshNestCatalog(root, { source: "on-demand" });
      expect(refreshed.repair).toBeUndefined();
      // The scan's finding stays, for a person to look at.
      expect(refreshed.findings).toEqual([
        expect.objectContaining({ code: "invalid-content-identity", path: "gone.bin" }),
      ]);
      expect(await loadIdentityRecords(root)).toEqual(
        expect.arrayContaining([first, second, socket]),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("keeps a broken reference's ID without a finding", async () => {
    const root = await tempNest("nido-catalog-repair-broken-");
    try {
      await writeFile(join(root, "broken.nido-ref"), "not a reference");
      const record = await lostRecord(root, "reference", "broken.nido-ref");
      await refreshNestCatalog(root, { source: "startup" });
      const refreshed = await refreshNestCatalog(root, { source: "on-demand" });
      expect(refreshed.repair).toBeUndefined();
      expect(refreshed.findings).toEqual([]);
      expect(refreshed.index.entries.find((entry) => entry.path === "broken.nido-ref")?.id).toBe(
        record.id,
      );
      expect(await loadIdentityRecords(root)).toEqual([record]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

// Other accounts can plant symlinks here. The monitor may run as root, so neither reads nor writes
// may follow them.
describe("Nido's records and symlinks", () => {
  async function withPlantedLink(
    run: (root: string, target: string) => Promise<void>,
  ): Promise<void> {
    const root = await tempNest("nido-catalog-link-");
    const outside = await mkdtemp(join(tmpdir(), "nido-catalog-link-target-"));
    try {
      const target = join(outside, "target.txt");
      await writeFile(target, "Not Nido's.\n", "utf8");
      await run(root, target);
      expect(await readFile(target, "utf8")).toBe("Not Nido's.\n");
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  }

  test("refuses to append the activity log through a symlink", async () => {
    await withPlantedLink(async (root, target) => {
      await refreshNestCatalog(root, { source: "startup" });
      await mkdir(join(root, ".nido", "audit", "content"), { recursive: true });
      await symlink(target, join(root, HISTORY_RELATIVE_PATH));
      await writeFile(join(root, "notes.md"), "# Notes\n", "utf8");

      await expect(refreshNestCatalog(root, { source: "daemon" })).rejects.toThrow(
        NotRegularFileError,
      );
    });
  });

  test("reads the activity log only from a regular file", async () => {
    const root = await tempNest("nido-catalog-link-");
    const outside = await mkdtemp(join(tmpdir(), "nido-catalog-link-target-"));
    try {
      await refreshNestCatalog(root, { source: "startup" });
      await writeFile(join(root, "notes.md"), "# Notes\n", "utf8");
      const { index, events } = await refreshNestCatalog(root, { source: "daemon" });
      // A refresh stopped before it finished, whose log is now a link to a copy elsewhere.
      const target = join(outside, "events.jsonl");
      await rename(join(root, HISTORY_RELATIVE_PATH), target);
      const copied = await readFile(target, "utf8");
      await symlink(target, join(root, HISTORY_RELATIVE_PATH));
      await writeFile(
        join(root, ".nido", "catalog", "pending.json"),
        JSON.stringify({ schema: "nido.reconciliation-pending.v1", index, events }),
        "utf8",
      );

      await expect(refreshNestCatalog(root, { source: "daemon" })).rejects.toThrow(
        "isn't a regular file",
      );
      expect(await readFile(target, "utf8")).toBe(copied);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  // Windows can't refuse a symlink on open; there the check before writing is the guard.
  test.skipIf(process.platform === "win32")(
    "opens the activity log without following a symlink planted after the check",
    async () => {
      await withPlantedLink(async (root, target) => {
        const link = join(root, "events.jsonl");
        await symlink(target, link);
        await expect(nodeFileSystem.appendText(link, "{}\n")).rejects.toThrow(NotRegularFileError);
      });
    },
  );
});

describe("refreshNestCatalog: a restore's intent", () => {
  /** A Nest with a Git repository at `code/app`, its README given an ID in Nido's records. */
  async function repositoryWithReadme(prefix: string) {
    const root = await tempNest(prefix);
    await mkdir(join(root, "code/app"), { recursive: true });
    await writeGitRepository(join(root, "code/app"));
    await writeFile(join(root, "code/app/README.md"), "# App\n");
    const identified = await ensureItemId(root, "code/app/README.md");
    expect(identified.store).toBe("records");
    await refreshNestCatalog(root, { source: "startup" });
    return { root, id: identified.id };
  }

  test("a file inside a Git repository, deleted and restored, takes its ID back", async () => {
    const { root, id } = await repositoryWithReadme("nido-catalog-restore-git-");
    try {
      await rm(join(root, "code/app/README.md"));
      await refreshNestCatalog(root, { source: "daemon" });
      expect(await loadIdentityRecords(root)).toContainEqual(
        expect.objectContaining({ id, status: "missing" }),
      );

      await writeFile(join(root, "code/app/README.md"), "# App\n");
      const restored = await refreshNestCatalog(root, {
        source: "nido-operation",
        intents: [{ type: "restore", id, path: "code/app/README.md" }],
      });
      expect(restored.events).toContainEqual(
        expect.objectContaining({
          type: "reappeared",
          id,
          path: "code/app/README.md",
          confidence: "confirmed",
        }),
      );
      expect(restored.index.entries).toContainEqual(
        expect.objectContaining({ path: "code/app/README.md", id, status: "present" }),
      );
      expect(await loadIdentityRecords(root)).toContainEqual(
        expect.objectContaining({ id, path: "code/app/README.md", status: "active" }),
      );
      // Later refreshes keep it, with no intent.
      const later = await refreshNestCatalog(root, { source: "daemon" });
      expect(later.index.entries).toContainEqual(
        expect.objectContaining({ path: "code/app/README.md", id, status: "present" }),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("restored beside a taken name, the file there takes the ID, and its record follows", async () => {
    const { root, id } = await repositoryWithReadme("nido-catalog-restore-beside-");
    try {
      await rm(join(root, "code/app/README.md"));
      await refreshNestCatalog(root, { source: "daemon" });
      await writeFile(join(root, "code/app/README.md"), "# Someone else's\n");
      await writeFile(join(root, "code/app/README (restored).md"), "# App\n");
      const restored = await refreshNestCatalog(root, {
        source: "nido-operation",
        intents: [{ type: "restore", id, path: "code/app/README (restored).md" }],
      });
      expect(restored.index.entries).toContainEqual(
        expect.objectContaining({ path: "code/app/README (restored).md", id }),
      );
      expect(
        restored.index.entries.find(
          (entry) => entry.path === "code/app/README.md" && entry.status === "present",
        )?.id,
      ).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("written back before the catalog saw it go, it keeps its ID", async () => {
    const { root, id } = await repositoryWithReadme("nido-catalog-restore-unseen-");
    try {
      await rm(join(root, "code/app/README.md"));
      await writeFile(join(root, "code/app/README.md"), "# App\n");
      const restored = await refreshNestCatalog(root, {
        source: "nido-operation",
        intents: [{ type: "restore", id, path: "code/app/README.md" }],
      });
      expect(restored.index.entries).toContainEqual(
        expect.objectContaining({ path: "code/app/README.md", id, status: "present" }),
      );
      expect(restored.events.some((event) => event.type === "deleted")).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("without the intent, a file written again where one was deleted is a new item", async () => {
    const { root, id } = await repositoryWithReadme("nido-catalog-restore-none-");
    try {
      await rm(join(root, "code/app/README.md"));
      await refreshNestCatalog(root, { source: "daemon" });
      await writeFile(join(root, "code/app/README.md"), "# App\n");
      const again = await refreshNestCatalog(root, { source: "daemon" });
      expect(again.events).toContainEqual(
        expect.objectContaining({ type: "created", path: "code/app/README.md", id: undefined }),
      );
      expect(await loadIdentityRecords(root)).toContainEqual(
        expect.objectContaining({ id, status: "missing" }),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("an item with an ID of its own, or of another kind, keeps what it is", async () => {
    const { root, id } = await repositoryWithReadme("nido-catalog-restore-other-");
    try {
      await rm(join(root, "code/app/README.md"));
      await refreshNestCatalog(root, { source: "daemon" });
      await mkdir(join(root, "code/app/README.md"));
      const folder = await refreshNestCatalog(root, {
        source: "nido-operation",
        intents: [{ type: "restore", id, path: "code/app/README.md" }],
      });
      expect(
        folder.index.entries.some((entry) => entry.id === id && entry.status === "present"),
      ).toBe(false);

      const other = createId();
      const page = createNidoPageDocument(other, "# Other\n");
      await writeFile(join(root, "notes.md"), page);
      const own = await refreshNestCatalog(root, {
        source: "nido-operation",
        intents: [{ type: "restore", id, path: "notes.md" }],
      });
      expect(own.index.entries).toContainEqual(
        expect.objectContaining({ path: "notes.md", id: other }),
      );
      expect(await loadIdentityRecords(root)).toContainEqual(
        expect.objectContaining({ id, status: "missing" }),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
