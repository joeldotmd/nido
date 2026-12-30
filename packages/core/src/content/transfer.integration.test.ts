import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  copyFile,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { existsSync } from "node:fs";
import { currentPlanConflicts } from "./transfer-plan.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { createId } from "../utils/id.js";
import { refreshNestCatalog } from "./catalog.js";
import { isChangeRunning } from "./change-runner.js";
import { identifyNonPageContent } from "./content-identity.js";
import { createNidoPageDocument } from "./page-metadata.js";
import { readContentHistory } from "./catalog-state.js";
import { loadIdentityRecords, saveItemIdentityRecord } from "./item-identity-records.js";
import {
  executeContentTransfer,
  listUnfinishedTransfers,
  planContentTransfer,
  recoverContentTransfer,
} from "./transfer.js";
import { auditRelativePath, transactionRelativePath } from "./transfer-state.js";
import {
  TransferAuditRecordSchema,
  TransferSourceRecordSchema,
  TransferTransactionSchema,
} from "./transfer-types.js";
import { undoText } from "./undo/undo-text.js";
import { undoChange } from "./undo/undo.js";

async function tempNest(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  await mkdir(join(root, ".nido"));
  return root;
}

describe("safe content transfer", () => {
  test("resolves nested source/target Nests from a common Home root", async () => {
    const home = await tempNest("nido-transfer-common-home-");
    const sourceNest = join(home, "nests", "source");
    const targetNest = join(home, "nests", "target");
    try {
      await mkdir(join(sourceNest, ".nido"), { recursive: true });
      await mkdir(join(targetNest, ".nido"), { recursive: true });
      await writeFile(join(sourceNest, "asset.bin"), Buffer.from([4, 3, 2, 1]));
      const identified = await identifyNonPageContent(sourceNest, "asset.bin");

      const plan = await planContentTransfer(
        "move",
        home,
        "nests/source/asset.bin",
        home,
        "nests/target/moved.bin",
      );

      expect(plan.status).toBe("ready");
      expect(plan.sourceNestRootPath).toBe(sourceNest);
      expect(plan.nestRootPath).toBe(targetNest);
      expect(plan.identityMigrations).toContainEqual(
        expect.objectContaining({
          id: identified.record.id,
          sourceNestRootPath: sourceNest,
          sourcePath: "asset.bin",
          targetNestRootPath: targetNest,
          targetPath: "moved.bin",
        }),
      );
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  // Regression: the Home's own `.nido` was taken for a Nest's, so copying a file that sits next to
  // `nests/` read the whole Home and wrote a catalog and audit into the Home's `.nido`.
  test("treats a file next to `nests/` as outside any Nest, not in a Nest at the Home", async () => {
    const home = await mkdtemp(join(tmpdir(), "nido-transfer-home-file-"));
    const nest = join(home, "nests", "test");
    try {
      await mkdir(join(home, ".nido"));
      await writeFile(join(home, ".nido", "home.json"), '{ "version": 1, "nests": [] }\n');
      await mkdir(join(nest, ".nido"), { recursive: true });
      await mkdir(join(nest, "inbox"));
      await writeFile(join(home, "README.md"), "# Home\n");
      const readFolders: string[] = [];
      const fs = {
        ...nodeFileSystem,
        readdir: (path: string) => {
          readFolders.push(path);
          return nodeFileSystem.readdir(path);
        },
      };

      const plan = await planContentTransfer("copy", home, "README.md", nest, "inbox/README.md", {
        fs,
      });
      expect(plan.status).toBe("ready");
      expect(plan.sourceNestRootPath).toBeNull();
      expect(plan.nestRootPath).toBe(nest);
      const result = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );

      expect(result.status).toBe("complete");
      expect(await readFile(join(nest, "inbox", "README.md"), "utf8")).toBe("# Home\n");
      expect(readFolders).not.toContain(home);
      expect(await readdir(join(home, ".nido"))).toEqual(["home.json"]);

      const intoHome = await planContentTransfer("copy", nest, "inbox/README.md", home, "copy.md");
      expect(intoHome.conflicts.map((conflict) => conflict.code)).toEqual(["target-not-in-nest"]);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  test("moves identified non-Page identity across Nests and migrates the UUID binding", async () => {
    const sourceNest = await tempNest("nido-transfer-identity-source-");
    const targetNest = await tempNest("nido-transfer-identity-target-");
    try {
      await writeFile(join(sourceNest, "asset.bin"), Buffer.from([1, 2, 3, 4]));
      const identified = await identifyNonPageContent(sourceNest, "asset.bin");

      const plan = await planContentTransfer(
        "move",
        sourceNest,
        "asset.bin",
        targetNest,
        "moved.bin",
      );
      expect(plan.status).toBe("ready");
      expect(plan.identityMigrations).toContainEqual(
        expect.objectContaining({
          id: identified.record.id,
          kind: "file",
          sourcePath: "asset.bin",
          targetPath: "moved.bin",
        }),
      );

      const result = await executeContentTransfer(plan, {
        confirmed: true,
        planId: plan.id,
        authority: "local-scripted",
      });
      expect(result).toMatchObject({ status: "complete", operation: "move" });
      if (result.status !== "complete") throw new Error("Expected completed cross-Nest move");
      await expect(stat(join(sourceNest, "asset.bin"))).rejects.toThrow();
      expect(await readFile(join(targetNest, "moved.bin"))).toEqual(Buffer.from([1, 2, 3, 4]));

      const audit: unknown = JSON.parse(await readFile(result.auditPath, "utf8"));
      expect(audit).toMatchObject({
        source: { scope: "nest", relation: "other", path: "asset.bin" },
        targetPath: "moved.bin",
      });
      expect(JSON.stringify(audit)).not.toContain(sourceNest);

      expect(await loadIdentityRecords(sourceNest)).toEqual([]);
      expect(await loadIdentityRecords(targetNest)).toEqual([
        expect.objectContaining({
          schema: "nido.item-identity.v1",
          id: identified.record.id,
          kind: "file",
          path: "moved.bin",
        }),
      ]);

      expect(await readContentHistory(sourceNest, { id: identified.record.id })).toContainEqual(
        expect.objectContaining({ type: "deleted", path: "asset.bin", id: identified.record.id }),
      );
      expect(await readContentHistory(targetNest, { id: identified.record.id })).toContainEqual(
        expect.objectContaining({ type: "created", path: "moved.bin", id: identified.record.id }),
      );
    } finally {
      await rm(sourceNest, { recursive: true, force: true });
      await rm(targetNest, { recursive: true, force: true });
    }
  });

  test("moves all identified descendants with a directory across Nests", async () => {
    const sourceNest = await tempNest("nido-transfer-subtree-source-");
    const targetNest = await tempNest("nido-transfer-subtree-target-");
    try {
      await mkdir(join(sourceNest, "tree", "sub"), { recursive: true });
      await writeFile(join(sourceNest, "tree", "child.bin"), Buffer.from([1, 1, 2, 3]));
      await writeFile(join(sourceNest, "tree", "sub", "nested.bin"), Buffer.from([5, 8]));
      const rootIdentity = await identifyNonPageContent(sourceNest, "tree");
      const childIdentity = await identifyNonPageContent(sourceNest, "tree/child.bin");
      const subIdentity = await identifyNonPageContent(sourceNest, "tree/sub");

      const plan = await planContentTransfer("move", sourceNest, "tree", targetNest, "moved-tree");
      expect(plan.status).toBe("ready");
      expect(plan.identityMigrations).toHaveLength(3);
      expect(plan.identityMigrations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: rootIdentity.record.id,
            sourcePath: "tree",
            targetPath: "moved-tree",
          }),
          expect.objectContaining({
            id: childIdentity.record.id,
            sourcePath: "tree/child.bin",
            targetPath: "moved-tree/child.bin",
          }),
          expect.objectContaining({
            id: subIdentity.record.id,
            sourcePath: "tree/sub",
            targetPath: "moved-tree/sub",
          }),
        ]),
      );

      const result = await executeContentTransfer(plan, {
        confirmed: true,
        planId: plan.id,
        authority: "local-scripted",
      });
      expect(result).toMatchObject({ status: "complete", operation: "move" });
      expect(await loadIdentityRecords(sourceNest)).toEqual([]);
      expect(await loadIdentityRecords(targetNest)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: rootIdentity.record.id, path: "moved-tree" }),
          expect.objectContaining({ id: childIdentity.record.id, path: "moved-tree/child.bin" }),
          expect.objectContaining({ id: subIdentity.record.id, path: "moved-tree/sub" }),
        ]),
      );
    } finally {
      await rm(sourceNest, { recursive: true, force: true });
      await rm(targetNest, { recursive: true, force: true });
    }
  });

  describe("never overwrites another item's record that has the moved ID in the target Nest", () => {
    /** A Nest with an identified file to move, and a target Nest with a records folder. */
    async function nests() {
      const sourceNest = await tempNest("nido-transfer-taken-id-source-");
      const targetNest = await tempNest("nido-transfer-taken-id-target-");
      await writeFile(join(sourceNest, "asset.bin"), Buffer.from([1, 2, 3]));
      const { record } = await identifyNonPageContent(sourceNest, "asset.bin");
      await mkdir(join(targetNest, ".nido", "content"));
      const recordPath = join(targetNest, ".nido", "content", `${record.id}.json`);
      /** Another item's record in the target Nest, with the ID being moved. */
      const takeId = async (kind: "symlink" | "reference", path: string) => {
        await saveItemIdentityRecord(targetNest, {
          schema: "nido.item-identity.v1",
          id: record.id,
          kind,
          path,
          status: "active",
        });
        return readFile(recordPath, "utf8");
      };
      const cleanUp = () =>
        Promise.all([
          rm(sourceNest, { recursive: true, force: true }),
          rm(targetNest, { recursive: true, force: true }),
        ]);
      return { sourceNest, targetNest, recordPath, takeId, cleanUp };
    }
    const confirm = (plan: { id: string }) => ({
      confirmed: true as const,
      planId: plan.id,
      authority: "local-scripted" as const,
    });

    test("when planned", async () => {
      const { sourceNest, targetNest, recordPath, takeId, cleanUp } = await nests();
      try {
        const taken = await takeId("symlink", "link");
        const plan = await planContentTransfer(
          "move",
          sourceNest,
          "asset.bin",
          targetNest,
          "moved.bin",
        );
        expect(plan.status).toBe("conflict");
        expect(plan.conflicts).toContainEqual(
          expect.objectContaining({ code: "target-identity-conflict", path: "moved.bin" }),
        );
        expect(await readFile(recordPath, "utf8")).toBe(taken);
      } finally {
        await cleanUp();
      }
    });

    test("when the ID is taken after review", async () => {
      const { sourceNest, targetNest, recordPath, takeId, cleanUp } = await nests();
      try {
        const plan = await planContentTransfer(
          "move",
          sourceNest,
          "asset.bin",
          targetNest,
          "moved.bin",
        );
        expect(plan.status).toBe("ready");
        const taken = await takeId("reference", "a.nido-ref");
        const result = await executeContentTransfer(plan, confirm(plan));
        expect(result).toMatchObject({
          status: "blocked",
          conflicts: [expect.objectContaining({ code: "target-identity-conflict" })],
        });
        expect(await readFile(recordPath, "utf8")).toBe(taken);
        expect(await readFile(join(sourceNest, "asset.bin"))).toEqual(Buffer.from([1, 2, 3]));
      } finally {
        await cleanUp();
      }
    });

    test("when the ID is taken while the transfer runs", async () => {
      const { sourceNest, targetNest, recordPath, takeId, cleanUp } = await nests();
      try {
        const plan = await planContentTransfer(
          "move",
          sourceNest,
          "asset.bin",
          targetNest,
          "moved.bin",
        );
        expect(plan.status).toBe("ready");
        // Taken once the file is in place: after every check before the copy.
        let taken: string | undefined;
        const fs = {
          ...nodeFileSystem,
          async readdir(path: string) {
            if (
              !taken &&
              path === join(targetNest, ".nido", "content") &&
              existsSync(join(targetNest, "moved.bin"))
            ) {
              taken = await takeId("symlink", "link");
            }
            return nodeFileSystem.readdir(path);
          },
        };
        const result = await executeContentTransfer(plan, confirm(plan), { fs });
        expect(taken).toBeDefined();
        expect(result.status).not.toBe("complete");
        expect(await readFile(recordPath, "utf8")).toBe(taken!);
        expect(await loadIdentityRecords(sourceNest)).toContainEqual(
          expect.objectContaining({ kind: "file", path: "asset.bin" }),
        );
      } finally {
        await cleanUp();
      }
    });
  });

  test("blocks a subtree move when a nested target identity path is already reserved", async () => {
    const sourceNest = await tempNest("nido-transfer-subtree-conflict-source-");
    const targetNest = await tempNest("nido-transfer-subtree-conflict-target-");
    try {
      await mkdir(join(sourceNest, "tree"));
      await writeFile(join(sourceNest, "tree", "child.bin"), Buffer.from([1, 2]));
      const childIdentity = await identifyNonPageContent(sourceNest, "tree/child.bin");

      await mkdir(join(targetNest, "moved-tree"));
      await writeFile(join(targetNest, "moved-tree", "child.bin"), Buffer.from([9]));
      const reserved = await identifyNonPageContent(targetNest, "moved-tree/child.bin");
      await rm(join(targetNest, "moved-tree"), { recursive: true, force: true });

      const plan = await planContentTransfer("move", sourceNest, "tree", targetNest, "moved-tree");
      expect(plan.status).toBe("conflict");
      expect(plan.conflicts).toContainEqual(
        expect.objectContaining({ code: "target-identity-conflict", path: "moved-tree/child.bin" }),
      );
      expect(await readFile(join(sourceNest, "tree", "child.bin"))).toEqual(Buffer.from([1, 2]));
      expect(await loadIdentityRecords(sourceNest)).toContainEqual(
        expect.objectContaining({ id: childIdentity.record.id, path: "tree/child.bin" }),
      );
      expect(await loadIdentityRecords(targetNest)).toContainEqual(
        expect.objectContaining({ id: reserved.record.id, path: "moved-tree/child.bin" }),
      );
      await expect(stat(join(targetNest, "moved-tree"))).rejects.toThrow();
    } finally {
      await rm(sourceNest, { recursive: true, force: true });
      await rm(targetNest, { recursive: true, force: true });
    }
  });

  test("updates all identified descendant bindings on same-Nest directory move", async () => {
    const nest = await tempNest("nido-transfer-subtree-same-nest-");
    try {
      await mkdir(join(nest, "tree", "sub"), { recursive: true });
      await writeFile(join(nest, "tree", "child.bin"), Buffer.from([3, 2, 1]));
      const rootIdentity = await identifyNonPageContent(nest, "tree");
      const childIdentity = await identifyNonPageContent(nest, "tree/child.bin");
      const subIdentity = await identifyNonPageContent(nest, "tree/sub");

      const plan = await planContentTransfer("move", nest, "tree", nest, "moved-tree");
      expect(plan.status).toBe("ready");
      expect(plan.identityMigrations).toHaveLength(3);

      const result = await executeContentTransfer(plan, {
        confirmed: true,
        planId: plan.id,
        authority: "local-scripted",
      });
      expect(result).toMatchObject({ status: "complete", operation: "move" });
      expect(await loadIdentityRecords(nest)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: rootIdentity.record.id, path: "moved-tree" }),
          expect.objectContaining({ id: childIdentity.record.id, path: "moved-tree/child.bin" }),
          expect.objectContaining({ id: subIdentity.record.id, path: "moved-tree/sub" }),
        ]),
      );
      expect(await readContentHistory(nest, { id: childIdentity.record.id })).toContainEqual(
        expect.objectContaining({
          type: "moved",
          fromPath: "tree/child.bin",
          path: "moved-tree/child.bin",
          id: childIdentity.record.id,
        }),
      );
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  test("copies identified non-Page content across Nests with a fresh UUID", async () => {
    const sourceNest = await tempNest("nido-transfer-identity-copy-source-");
    const targetNest = await tempNest("nido-transfer-identity-copy-target-");
    try {
      await writeFile(join(sourceNest, "asset.bin"), Buffer.from([5, 6, 7]));
      const identified = await identifyNonPageContent(sourceNest, "asset.bin");
      const plan = await planContentTransfer(
        "copy",
        sourceNest,
        "asset.bin",
        targetNest,
        "copied.bin",
      );
      expect(plan.status).toBe("ready");
      expect(plan.identityMigrations).toHaveLength(1);
      const copyIdentity = plan.identityMigrations?.[0];
      expect(copyIdentity).toMatchObject({
        id: identified.record.id,
        kind: "file",
        sourcePath: "asset.bin",
        targetPath: "copied.bin",
      });
      expect(copyIdentity?.targetId).toBeDefined();
      expect(copyIdentity?.targetId).not.toBe(identified.record.id);

      const result = await executeContentTransfer(plan, {
        confirmed: true,
        planId: plan.id,
        authority: "local-scripted",
      });
      expect(result).toMatchObject({ status: "complete", operation: "copy" });
      expect(await readFile(join(sourceNest, "asset.bin"))).toEqual(Buffer.from([5, 6, 7]));
      expect(await readFile(join(targetNest, "copied.bin"))).toEqual(Buffer.from([5, 6, 7]));
      expect(await loadIdentityRecords(sourceNest)).toEqual([
        expect.objectContaining({ id: identified.record.id, path: "asset.bin" }),
      ]);
      expect(await loadIdentityRecords(targetNest)).toEqual([
        expect.objectContaining({ id: copyIdentity?.targetId, path: "copied.bin", kind: "file" }),
      ]);
      const targetHistory = await readContentHistory(targetNest, { id: copyIdentity?.targetId });
      expect(targetHistory).toContainEqual(
        expect.objectContaining({
          type: "created",
          path: "copied.bin",
          id: copyIdentity?.targetId,
        }),
      );
    } finally {
      await rm(sourceNest, { recursive: true, force: true });
      await rm(targetNest, { recursive: true, force: true });
    }
  });

  test("copies every identified descendant in a non-Page subtree with fresh UUIDs", async () => {
    const sourceNest = await tempNest("nido-transfer-copy-subtree-source-");
    const targetNest = await tempNest("nido-transfer-copy-subtree-target-");
    try {
      await mkdir(join(sourceNest, "tree", "sub"), { recursive: true });
      await writeFile(join(sourceNest, "tree", "child.bin"), Buffer.from([1, 2, 3]));
      const rootIdentity = await identifyNonPageContent(sourceNest, "tree");
      const childIdentity = await identifyNonPageContent(sourceNest, "tree/child.bin");
      const subIdentity = await identifyNonPageContent(sourceNest, "tree/sub");

      const plan = await planContentTransfer("copy", sourceNest, "tree", targetNest, "tree-copy");
      expect(plan.status).toBe("ready");
      expect(plan.identityMigrations).toHaveLength(3);
      const sourceIds = new Set([
        rootIdentity.record.id,
        childIdentity.record.id,
        subIdentity.record.id,
      ]);
      const targetIds = new Set(plan.identityMigrations?.map((migration) => migration.targetId));
      expect(targetIds.size).toBe(3);
      for (const targetId of targetIds) {
        expect(targetId).toBeDefined();
        expect(sourceIds.has(targetId!)).toBe(false);
      }

      const result = await executeContentTransfer(plan, {
        confirmed: true,
        planId: plan.id,
        authority: "local-scripted",
      });
      expect(result).toMatchObject({ status: "complete", operation: "copy" });
      expect(await loadIdentityRecords(sourceNest)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: rootIdentity.record.id, path: "tree" }),
          expect.objectContaining({ id: childIdentity.record.id, path: "tree/child.bin" }),
          expect.objectContaining({ id: subIdentity.record.id, path: "tree/sub" }),
        ]),
      );
      expect(await loadIdentityRecords(targetNest)).toEqual(
        expect.arrayContaining(
          plan.identityMigrations!.map((migration) =>
            expect.objectContaining({ id: migration.targetId, path: migration.targetPath }),
          ),
        ),
      );
    } finally {
      await rm(sourceNest, { recursive: true, force: true });
      await rm(targetNest, { recursive: true, force: true });
    }
  });

  test("same-Nest identified copy keeps source UUID and allocates a different target UUID", async () => {
    const nest = await tempNest("nido-transfer-identity-copy-same-nest-");
    try {
      await writeFile(join(nest, "source.txt"), "source", "utf8");
      const sourceIdentity = await identifyNonPageContent(nest, "source.txt");
      const plan = await planContentTransfer("copy", nest, "source.txt", nest, "copy.txt");
      expect(plan.status).toBe("ready");
      const copyIdentity = plan.identityMigrations?.[0];
      expect(copyIdentity?.targetId).toBeDefined();
      expect(copyIdentity?.targetId).not.toBe(sourceIdentity.record.id);

      const result = await executeContentTransfer(plan, {
        confirmed: true,
        planId: plan.id,
        authority: "local-scripted",
      });
      expect(result).toMatchObject({ status: "complete", operation: "copy" });
      const records = await loadIdentityRecords(nest);
      expect(records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: sourceIdentity.record.id, path: "source.txt" }),
          expect.objectContaining({ id: copyIdentity?.targetId, path: "copy.txt" }),
        ]),
      );
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  test("recovers an identified copy with the same preallocated fresh target UUID", async () => {
    const sourceNest = await tempNest("nido-transfer-identity-copy-recover-source-");
    const targetNest = await tempNest("nido-transfer-identity-copy-recover-target-");
    try {
      await writeFile(join(sourceNest, "asset.bin"), Buffer.from([2, 4, 6]));
      const sourceIdentity = await identifyNonPageContent(sourceNest, "asset.bin");
      const plan = await planContentTransfer(
        "copy",
        sourceNest,
        "asset.bin",
        targetNest,
        "copied.bin",
      );
      const targetId = plan.identityMigrations?.[0]?.targetId;
      expect(targetId).toBeDefined();
      expect(targetId).not.toBe(sourceIdentity.record.id);

      let interruptedOnce = false;
      const fs = {
        ...nodeFileSystem,
        async rename(from: string, to: string) {
          if (!interruptedOnce && targetId && to.endsWith(`${targetId}.json`)) {
            interruptedOnce = true;
            throw new Error("simulated copy identity finalization interruption");
          }
          await nodeFileSystem.rename(from, to);
        },
      };

      const interrupted = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      expect(interrupted).toMatchObject({ status: "interrupted", recovery: "required" });
      expect(await readFile(join(sourceNest, "asset.bin"))).toEqual(Buffer.from([2, 4, 6]));
      expect(await readFile(join(targetNest, "copied.bin"))).toEqual(Buffer.from([2, 4, 6]));
      expect(await loadIdentityRecords(sourceNest)).toContainEqual(
        expect.objectContaining({ id: sourceIdentity.record.id, path: "asset.bin" }),
      );
      expect(await loadIdentityRecords(targetNest)).toEqual([]);

      const recovered = await recoverContentTransfer(targetNest, plan.id);
      expect(recovered).toMatchObject({ status: "complete", operation: "copy", recovered: true });
      expect(await loadIdentityRecords(sourceNest)).toContainEqual(
        expect.objectContaining({ id: sourceIdentity.record.id, path: "asset.bin" }),
      );
      expect(await loadIdentityRecords(targetNest)).toEqual([
        expect.objectContaining({ id: targetId, path: "copied.bin", kind: "file" }),
      ]);
    } finally {
      await rm(sourceNest, { recursive: true, force: true });
      await rm(targetNest, { recursive: true, force: true });
    }
  });

  test("recovers cross-Nest identity migration interrupted after target binding is written", async () => {
    const sourceNest = await tempNest("nido-transfer-identity-recover-source-");
    const targetNest = await tempNest("nido-transfer-identity-recover-target-");
    try {
      await writeFile(join(sourceNest, "asset.bin"), Buffer.from([9, 8, 7]));
      const identified = await identifyNonPageContent(sourceNest, "asset.bin");
      const plan = await planContentTransfer(
        "move",
        sourceNest,
        "asset.bin",
        targetNest,
        "moved.bin",
      );
      expect(plan.status).toBe("ready");

      let interruptedOnce = false;
      const identityFilename = `${identified.record.id}.json`;
      const fs = {
        ...nodeFileSystem,
        async remove(path: string) {
          if (
            !interruptedOnce &&
            path.endsWith(identityFilename) &&
            path.includes(join(sourceNest, ".nido", "content"))
          ) {
            interruptedOnce = true;
            throw new Error("simulated identity migration interruption");
          }
          await nodeFileSystem.remove(path);
        },
      };

      const interrupted = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      expect(interrupted).toMatchObject({ status: "interrupted", recovery: "required" });
      await expect(stat(join(sourceNest, "asset.bin"))).rejects.toThrow();
      expect(await readFile(join(targetNest, "moved.bin"))).toEqual(Buffer.from([9, 8, 7]));
      expect(await loadIdentityRecords(sourceNest)).toContainEqual(
        expect.objectContaining({ id: identified.record.id, path: "asset.bin" }),
      );
      expect(await loadIdentityRecords(targetNest)).toContainEqual(
        expect.objectContaining({ id: identified.record.id, path: "moved.bin" }),
      );

      const recovered = await recoverContentTransfer(targetNest, plan.id);
      expect(recovered).toMatchObject({ status: "complete", operation: "move", recovered: true });
      expect(await loadIdentityRecords(sourceNest)).toEqual([]);
      expect(await loadIdentityRecords(targetNest)).toEqual([
        expect.objectContaining({ id: identified.record.id, path: "moved.bin" }),
      ]);
    } finally {
      await rm(sourceNest, { recursive: true, force: true });
      await rm(targetNest, { recursive: true, force: true });
    }
  });

  /** An active ID record for the item at `path`, as `nido identify` keeps it. */
  async function recordFor(nest: string, kind: "page" | "reference", path: string) {
    const record = {
      schema: "nido.item-identity.v1" as const,
      id: createId(),
      kind,
      path,
      status: "active" as const,
    };
    await saveItemIdentityRecord(nest, record);
    return record;
  }

  const approve = (plan: { id: string }) => ({
    confirmed: true as const,
    planId: plan.id,
    authority: "local-scripted" as const,
  });

  test("an item moved to another Nest and back keeps its ID", async () => {
    const firstNest = await tempNest("nido-transfer-back-first-");
    const otherNest = await tempNest("nido-transfer-back-other-");
    try {
      await writeFile(join(firstNest, "asset.bin"), Buffer.from([9, 8, 7]));
      const { record } = await identifyNonPageContent(firstNest, "asset.bin");
      await refreshNestCatalog(firstNest);
      for (const [from, to] of [
        [firstNest, otherNest],
        [otherNest, firstNest],
      ] as const) {
        const plan = await planContentTransfer("move", from, "asset.bin", to, "asset.bin");
        expect(await executeContentTransfer(plan, approve(plan))).toMatchObject({
          status: "complete",
        });
        expect(await loadIdentityRecords(from)).toEqual([]);
        expect(await loadIdentityRecords(to)).toEqual([
          expect.objectContaining({ id: record.id, path: "asset.bin", status: "active" }),
        ]);
      }
    } finally {
      await rm(firstNest, { recursive: true, force: true });
      await rm(otherNest, { recursive: true, force: true });
    }
  });

  describe("the source Nest's record of a move between Nests", () => {
    const SOURCE_ID = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f61";
    const TARGET_ID = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f62";
    let sourceNest = "";
    let targetNest = "";

    async function nestWith(prefix: string, id: string, displayName: string): Promise<string> {
      const nest = await tempNest(prefix);
      const metadata = { version: 1, id, displayName, purpose: "personal" };
      await writeFile(join(nest, ".nido", "nest.json"), JSON.stringify(metadata));
      return nest;
    }

    beforeEach(async () => {
      sourceNest = await nestWith("nido-transfer-record-source-", SOURCE_ID, "Home");
      targetNest = await nestWith("nido-transfer-record-target-", TARGET_ID, "Work");
      await mkdir(join(sourceNest, "docs"));
      await writeFile(join(sourceNest, "docs", "plan.md"), "# Plan\n");
    });

    afterEach(async () => {
      await rm(sourceNest, { recursive: true, force: true });
      await rm(targetNest, { recursive: true, force: true });
    });

    const sender = { kind: "browser", session: "s1", browser: "Safari on iPhone" } as const;
    const plan = (operation: "move" | "copy" = "move") =>
      planContentTransfer(operation, sourceNest, "docs/plan.md", targetNest, "plan.md");
    const recordPath = (nest: string, id: string) =>
      join(nest, ".nido", "audit", "transfers", `${id}.json`);
    const read = async (nest: string, id: string): Promise<unknown> =>
      JSON.parse(await readFile(recordPath(nest, id), "utf8"));
    const sourceRecord = async (id: string) =>
      TransferSourceRecordSchema.parse(await read(sourceNest, id));

    /** Fail the first attempt to remove the original so recovery can retry. */
    function stopsAtRemoval() {
      let stopped = false;
      return {
        ...nodeFileSystem,
        async removeFile(path: string) {
          if (!stopped && path === join(sourceNest, "docs", "plan.md")) {
            stopped = true;
            throw new Error("simulated stop");
          }
          await nodeFileSystem.removeFile(path);
        },
      };
    }

    test("is there while the move runs, and names both Nests and paths once it's done", async () => {
      const move = await plan();
      const seen: unknown[] = [];
      const fs = {
        ...nodeFileSystem,
        async copyFileExclusive(from: string, to: string) {
          const record = await sourceRecord(move.id);
          seen.push(record.outcome, await isChangeRunning(record));
          await nodeFileSystem.copyFileExclusive(from, to);
        },
      };

      const result = await executeContentTransfer(move, { ...approve(move), sender }, { fs });

      expect(result).toMatchObject({
        status: "complete",
        undo: { nestRootPath: targetNest, fromOtherNest: true, movedFromNest: sourceNest },
      });
      expect(seen).toEqual(["interrupted", true]);
      const record = await sourceRecord(move.id);
      expect(record).toEqual({
        schema: "nido.transfer-source-audit.v1",
        id: move.id,
        operation: "move",
        principal: "local-owner",
        authority: "local-scripted",
        sender,
        sourcePath: "docs/plan.md",
        target: { nestId: TARGET_ID, nestName: "Work", path: "plan.md" },
        startedAt: expect.any(String),
        completedAt: expect.any(String),
        outcome: "complete",
        recovered: false,
        keptPaths: [],
        runner: null,
      });
      expect(await read(targetNest, move.id)).toMatchObject({
        schema: "nido.transfer-audit.v4",
        sender,
        source: {
          scope: "nest",
          relation: "other",
          nestId: SOURCE_ID,
          nestName: "Home",
          path: "docs/plan.md",
        },
        targetPath: "plan.md",
        outcome: "complete",
      });
      // Both records must use Nest-relative paths.
      const texts = [sourceNest, targetNest].map((nest) =>
        readFile(recordPath(nest, move.id), "utf8"),
      );
      for (const text of await Promise.all(texts)) {
        expect(text).not.toContain(basename(sourceNest));
        expect(text).not.toContain(basename(targetNest));
      }
    });

    test("offers no undo, and refuses it in either Nest, when a Nest had no ID", async () => {
      await rm(join(sourceNest, ".nido", "nest.json"));
      await rm(join(targetNest, ".nido", "nest.json"));
      const move = await plan();
      const result = await executeContentTransfer(move, approve(move));
      expect(result).toMatchObject({ status: "complete", undo: null });

      await expect(
        undoChange(sourceNest, move.id, { authority: "local-cli" }),
      ).rejects.toMatchObject({
        code: "not-found",
        message: `Unable to undo \`${move.id}\`: no change in this Nest has this ID.`,
      });
      await expect(
        undoChange(targetNest, move.id, { authority: "local-cli" }),
      ).rejects.toMatchObject({ code: "other-nest" });
    });

    test("doesn't count as running once the move stopped, and recovery finishes it", async () => {
      const move = await plan();
      const stopped = await executeContentTransfer(
        move,
        { ...approve(move), sender },
        { fs: stopsAtRemoval() },
      );

      expect(stopped).toMatchObject({ status: "interrupted", recovery: "required" });
      expect(await sourceRecord(move.id)).toMatchObject({
        outcome: "interrupted",
        sender,
        runner: null,
      });
      expect(await read(targetNest, move.id)).toMatchObject({ outcome: "interrupted", sender });

      // Remove both files to verify that recovery uses the names saved when the move started.
      for (const nest of [sourceNest, targetNest]) await rm(join(nest, ".nido", "nest.json"));
      await recoverContentTransfer(targetNest, move.id);

      expect(await sourceRecord(move.id)).toMatchObject({
        outcome: "complete",
        recovered: true,
        sender,
        target: { nestId: TARGET_ID, nestName: "Work" },
      });
      expect(await read(targetNest, move.id)).toMatchObject({
        outcome: "complete",
        sender,
        source: { nestId: SOURCE_ID, nestName: "Home" },
      });
    });

    test("says `rolled-back` when the move is taken back", async () => {
      const move = await plan();
      const fs = {
        ...nodeFileSystem,
        async copyFileExclusive() {
          throw new Error("simulated stop");
        },
      };

      const result = await executeContentTransfer(move, approve(move), { fs });

      expect(result).toMatchObject({ status: "interrupted", recovery: "rolled-back" });
      expect(await sourceRecord(move.id)).toMatchObject({ outcome: "rolled-back", runner: null });
      expect(await read(targetNest, move.id)).toMatchObject({ outcome: "rolled-back" });
    });

    test("a killed move isn't running, and recovery ends both records", async () => {
      const move = await plan();
      const script = `
        const { executeContentTransfer } = await import(${JSON.stringify(import.meta.resolve("./transfer.js"))});
        const { nodeFileSystem } = await import(${JSON.stringify(import.meta.resolve("../filesystem/filesystem.js"))});
        const plan = JSON.parse(process.argv[1]);
        const fs = {
          ...nodeFileSystem,
          copyFileExclusive() {
            process.kill(process.pid, "SIGKILL");
            return new Promise(() => {});
          },
        };
        const approval = { confirmed: true, planId: plan.id, authority: "local-scripted" };
        await executeContentTransfer(plan, approval, { fs });
      `;
      const child = Bun.spawn([process.execPath, "-e", script, JSON.stringify(move)], {
        stderr: "inherit",
      });
      expect(await child.exited).not.toBe(0);
      const left = await sourceRecord(move.id);
      expect(left).toMatchObject({ outcome: "interrupted", runner: { pid: child.pid } });
      expect(await isChangeRunning(left)).toBe(false);

      await recoverContentTransfer(targetNest, move.id);

      expect(await sourceRecord(move.id)).toMatchObject({ outcome: "rolled-back", runner: null });
      expect(await read(targetNest, move.id)).toMatchObject({ outcome: "rolled-back" });
      expect(await readFile(join(sourceNest, "docs", "plan.md"), "utf8")).toBe("# Plan\n");
    });

    test("the move doesn't start when it can't be written", async () => {
      const move = await plan();
      await mkdir(join(sourceNest, ".nido", "audit"), { recursive: true });
      await writeFile(join(sourceNest, ".nido", "audit", "transfers"), "a file");

      await expect(executeContentTransfer(move, approve(move))).rejects.toThrow();

      expect(await readFile(join(sourceNest, "docs", "plan.md"), "utf8")).toBe("# Plan\n");
      await expect(stat(join(targetNest, "plan.md"))).rejects.toThrow();
      expect(await listUnfinishedTransfers(targetNest)).toEqual({ transfers: [], unreadable: [] });
    });

    test("recovery finishes without it when the source Nest is gone", async () => {
      const move = await plan();
      await executeContentTransfer(move, approve(move), { fs: stopsAtRemoval() });
      await rm(sourceNest, { recursive: true });

      await recoverContentTransfer(targetNest, move.id);

      await expect(stat(join(sourceNest, ".nido", "audit"))).rejects.toThrow();
    });

    test("the ID and name are null when a Nest's `nest.json` can't be read", async () => {
      await writeFile(join(sourceNest, ".nido", "nest.json"), "not JSON");
      await rm(join(targetNest, ".nido", "nest.json"));
      const move = await plan();
      await executeContentTransfer(move, approve(move));

      expect((await sourceRecord(move.id)).target).toMatchObject({ nestId: null, nestName: null });
      expect(await read(targetNest, move.id)).toMatchObject({
        source: { nestId: null, nestName: null },
      });
    });

    test("records and transactions from before Nido kept the name read as null", async () => {
      const move = await plan();
      await executeContentTransfer(move, approve(move), { fs: stopsAtRemoval() });
      const path = join(targetNest, transactionRelativePath(move.id));
      const {
        sourceNestName: _source,
        targetNestName: _target,
        ...old
      } = TransferTransactionSchema.parse(JSON.parse(await readFile(path, "utf8")));
      await writeFile(path, JSON.stringify(old));

      await recoverContentTransfer(targetNest, move.id);

      const record = await sourceRecord(move.id);
      expect(record.target).toEqual({ nestId: TARGET_ID, nestName: null, path: "plan.md" });
      expect(record.sender).toBeNull();
      const { sender: _sender, ...unsent } = record;
      expect(TransferSourceRecordSchema.parse(unsent).sender).toBeNull();
      const { nestName: _name, ...target } = record.target;
      expect(TransferSourceRecordSchema.parse({ ...record, target }).target.nestName).toBeNull();
      const audit = TransferAuditRecordSchema.parse(await read(targetNest, move.id));
      const source = {
        scope: "nest",
        relation: "other",
        nestId: SOURCE_ID,
        path: "docs/plan.md",
      } as const;
      expect(audit.source).toEqual({ ...source, nestName: null });
      expect(TransferAuditRecordSchema.parse({ ...audit, source }).source).toEqual(audit.source);
    });

    test("a copy leaves none, since it changes nothing there", async () => {
      const copy = await plan("copy");
      expect(await executeContentTransfer(copy, approve(copy))).toMatchObject({
        status: "complete",
      });
      await expect(stat(recordPath(sourceNest, copy.id))).rejects.toThrow();
    });
  });

  test("moves a reference's ID record across Nests", async () => {
    const sourceNest = await tempNest("nido-transfer-reference-source-");
    const targetNest = await tempNest("nido-transfer-reference-target-");
    try {
      await writeFile(
        join(sourceNest, "health.nido-ref"),
        `schema: nido.reference.v1\ntarget:\n  id: ${createId()}\n`,
      );
      const record = await recordFor(sourceNest, "reference", "health.nido-ref");

      const plan = await planContentTransfer(
        "move",
        sourceNest,
        "health.nido-ref",
        targetNest,
        "moved.nido-ref",
      );
      expect(plan.status).toBe("ready");
      expect(plan.identityMigrations).toEqual([
        expect.objectContaining({ id: record.id, kind: "reference", targetPath: "moved.nido-ref" }),
      ]);
      expect(await executeContentTransfer(plan, approve(plan))).toMatchObject({
        status: "complete",
      });
      expect(await loadIdentityRecords(sourceNest)).toEqual([]);
      expect(await loadIdentityRecords(targetNest)).toEqual([
        { ...record, path: "moved.nido-ref" },
      ]);
    } finally {
      await rm(sourceNest, { recursive: true, force: true });
      await rm(targetNest, { recursive: true, force: true });
    }
  });

  test("moves a Page whose ID is kept in a record across Nests, with the record", async () => {
    const sourceNest = await tempNest("nido-transfer-recorded-page-source-");
    const targetNest = await tempNest("nido-transfer-recorded-page-target-");
    try {
      await mkdir(join(sourceNest, "plan"));
      await writeFile(join(sourceNest, "plan", "page.md"), "# Plan\n");
      const record = await recordFor(sourceNest, "page", "plan");

      const plan = await planContentTransfer("move", sourceNest, "plan", targetNest, "moved-plan");
      expect(plan.status).toBe("ready");
      expect(await executeContentTransfer(plan, approve(plan))).toMatchObject({
        status: "complete",
      });
      expect(await loadIdentityRecords(sourceNest)).toEqual([]);
      expect(await loadIdentityRecords(targetNest)).toEqual([{ ...record, path: "moved-plan" }]);
      expect(await readContentHistory(targetNest, { id: record.id })).toContainEqual(
        expect.objectContaining({ type: "created", path: "moved-plan", kind: "page" }),
      );
    } finally {
      await rm(sourceNest, { recursive: true, force: true });
      await rm(targetNest, { recursive: true, force: true });
    }
  });

  test("gives the copy of a Page whose ID is kept in a record a new ID", async () => {
    const nest = await tempNest("nido-transfer-recorded-page-copy-");
    try {
      await writeFile(join(nest, "notes.md"), "# Notes\n");
      const record = await recordFor(nest, "page", "notes.md");

      const plan = await planContentTransfer("copy", nest, "notes.md", nest, "copy.md");
      expect(plan.status).toBe("ready");
      expect(await executeContentTransfer(plan, approve(plan))).toMatchObject({
        status: "complete",
      });
      const records = await loadIdentityRecords(nest);
      const copy = records.find((candidate) => candidate.path === "copy.md");
      expect(records).toEqual(
        expect.arrayContaining([record, { ...record, id: copy!.id, path: "copy.md" }]),
      );
      expect(copy!.id).not.toBe(record.id);
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  // `local-api`: approved through the API. `local-cli`: `nido move`, which asks no question.
  test.each(["local-api", "local-cli"] as const)(
    "keeps the original sender and %s authority when recovery finishes a move",
    async (authority) => {
      const sender =
        authority === "local-api"
          ? ({ kind: "browser", session: "s1", browser: "Safari on iPhone" } as const)
          : undefined;
      const nest = await tempNest(`nido-transfer-${authority}-authority-`);
      try {
        await writeFile(join(nest, "notes.md"), "# Notes\n");
        const plan = await planContentTransfer("move", nest, "notes.md", nest, "kept.md");
        // Stops after the copy, so the move is left for recovery to finish.
        const fs = {
          ...nodeFileSystem,
          async removeFile(path: string) {
            if (path === join(nest, "notes.md")) throw new Error("simulated stop");
            await nodeFileSystem.removeFile!(path);
          },
        };
        const stopped = await executeContentTransfer(
          plan,
          { confirmed: true, planId: plan.id, authority, sender },
          { fs },
        );
        expect(stopped).toMatchObject({ status: "interrupted", recovery: "required" });
        const record: unknown = JSON.parse(
          await readFile(
            join(nest, ".nido", "transactions", "transfers", `${plan.id}.json`),
            "utf8",
          ),
        );
        expect(record).toMatchObject({ authority, sender: sender ?? null });

        const recovered = await recoverContentTransfer(nest, plan.id);
        expect(recovered).toMatchObject({ status: "complete", recovered: true });
        if (recovered.status !== "complete") throw new Error("Recovery didn't complete");
        const audit: unknown = JSON.parse(await readFile(recovered.auditPath, "utf8"));
        expect(audit).toMatchObject({
          principal: "local-owner",
          authority,
          sender: sender ?? null,
        });
      } finally {
        await rm(nest, { recursive: true, force: true });
      }
    },
  );

  test("copies binary content, verifies it, and writes audit state", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-transfer-source-"));
    const targetRoot = await tempNest("nido-transfer-target-");
    try {
      const bytes = Uint8Array.from([0, 255, 4, 9, 128, 42]);
      await writeFile(join(sourceRoot, "image.bin"), bytes);
      await mkdir(join(targetRoot, "media"));

      const plan = await planContentTransfer(
        "copy",
        sourceRoot,
        "image.bin",
        targetRoot,
        "media/image.bin",
      );
      expect(plan).toMatchObject({
        status: "ready",
        operation: "copy",
        requiresConfirmation: true,
      });
      expect(plan.snapshot?.totalBytes).toBe(bytes.length);

      const result = await executeContentTransfer(plan, {
        confirmed: true,
        planId: plan.id,
        authority: "local-scripted",
      });
      expect(result).toMatchObject({ status: "complete", operation: "copy", recovered: false });
      expect(await readFile(join(sourceRoot, "image.bin"))).toEqual(Buffer.from(bytes));
      expect(await readFile(join(targetRoot, "media", "image.bin"))).toEqual(Buffer.from(bytes));
      const auditPath = join(targetRoot, ".nido", "audit", "transfers", `${plan.id}.json`);
      expect(await stat(auditPath)).toBeTruthy();
      const audit: unknown = JSON.parse(await readFile(auditPath, "utf8"));
      expect(audit).toMatchObject({
        schema: "nido.transfer-audit.v4",
        principal: "local-owner",
        authority: "local-scripted",
        source: { scope: "external", name: "image.bin" },
        targetPath: "media/image.bin",
      });
      expect(audit).not.toHaveProperty("sourceRootPath");
      expect(audit).not.toHaveProperty("targetRootPath");
      await expect(
        stat(join(targetRoot, ".nido", "transactions", "transfers", `${plan.id}.json`)),
      ).rejects.toThrow();
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
    }
  });

  test("streams hashing/copying without whole-file byte reads on the node filesystem", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-transfer-stream-source-"));
    const targetRoot = await tempNest("nido-transfer-stream-target-");
    try {
      const sourcePath = join(sourceRoot, "large.bin");
      await writeFile(sourcePath, Buffer.alloc(2 * 1024 * 1024, 7));
      const fs = {
        ...nodeFileSystem,
        async readBytes() {
          throw new Error("whole-file read must not be used");
        },
        async writeBytesExclusive() {
          throw new Error("whole-file write must not be used");
        },
      };

      const plan = await planContentTransfer(
        "copy",
        sourceRoot,
        "large.bin",
        targetRoot,
        "large.bin",
        { fs },
      );
      expect(plan.status).toBe("ready");
      const result = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      expect(result.status).toBe("complete");
      expect((await stat(join(targetRoot, "large.bin"))).size).toBe(2 * 1024 * 1024);
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
    }
  });

  test("blocks execution when the destination parent is no longer writable", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-transfer-writable-source-"));
    const targetRoot = await tempNest("nido-transfer-writable-target-");
    try {
      await writeFile(join(sourceRoot, "notes.txt"), "notes", "utf8");
      await mkdir(join(targetRoot, "inbox"));
      const plan = await planContentTransfer(
        "copy",
        sourceRoot,
        "notes.txt",
        targetRoot,
        "inbox/notes.txt",
      );
      const fs = {
        ...nodeFileSystem,
        async isWritable(path: string) {
          if (path === join(targetRoot, "inbox")) return false;
          return nodeFileSystem.isWritable(path);
        },
      };

      const result = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      expect(result).toMatchObject({ status: "blocked", conflicts: [{ code: "stale-target" }] });
      await expect(stat(join(targetRoot, "inbox", "notes.txt"))).rejects.toThrow();
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
    }
  });

  test("does not remove move source when its parent is no longer writable", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-transfer-source-writable-source-"));
    const targetRoot = await tempNest("nido-transfer-source-writable-target-");
    try {
      await writeFile(join(sourceRoot, "notes.txt"), "notes", "utf8");
      const plan = await planContentTransfer(
        "move",
        sourceRoot,
        "notes.txt",
        targetRoot,
        "notes.txt",
      );
      const fs = {
        ...nodeFileSystem,
        async isWritable(path: string) {
          if (path === sourceRoot) return false;
          return nodeFileSystem.isWritable(path);
        },
      };

      const blocked = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      expect(blocked).toMatchObject({ status: "blocked", conflicts: [{ code: "stale-source" }] });
      expect(await readFile(join(sourceRoot, "notes.txt"), "utf8")).toBe("notes");
      await expect(stat(join(targetRoot, "notes.txt"))).rejects.toThrow();
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
    }
  });

  test("keeps a verified copy recoverable when audit finalization is temporarily unavailable", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-transfer-audit-source-"));
    const targetRoot = await tempNest("nido-transfer-audit-target-");
    try {
      await writeFile(join(sourceRoot, "notes.txt"), "notes", "utf8");
      const plan = await planContentTransfer(
        "copy",
        sourceRoot,
        "notes.txt",
        targetRoot,
        "notes.txt",
      );
      const fs = {
        ...nodeFileSystem,
        async isWritable(path: string) {
          if (path.includes(join(".nido", "audit", "transfers"))) return false;
          return nodeFileSystem.isWritable(path);
        },
      };

      const interrupted = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      expect(interrupted).toMatchObject({ status: "interrupted", recovery: "required" });
      expect(await readFile(join(sourceRoot, "notes.txt"), "utf8")).toBe("notes");
      expect(await readFile(join(targetRoot, "notes.txt"), "utf8")).toBe("notes");
      expect(
        await stat(join(targetRoot, ".nido", "transactions", "transfers", `${plan.id}.json`)),
      ).toBeTruthy();

      const recovered = await recoverContentTransfer(targetRoot, plan.id);
      expect(recovered).toMatchObject({ status: "complete", operation: "copy", recovered: true });
      await expect(
        stat(join(targetRoot, ".nido", "transactions", "transfers", `${plan.id}.json`)),
      ).rejects.toThrow();
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
    }
  });

  test("moves a directory only after destination verification", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-transfer-move-source-"));
    const targetRoot = await tempNest("nido-transfer-move-target-");
    try {
      await mkdir(join(sourceRoot, "project", "nested"), { recursive: true });
      await writeFile(join(sourceRoot, "project", "page.md"), "# Project\n", "utf8");
      await writeFile(
        join(sourceRoot, "project", "nested", "data.bin"),
        Uint8Array.from([3, 2, 1]),
      );
      await mkdir(join(targetRoot, "projects"));

      const plan = await planContentTransfer(
        "move",
        sourceRoot,
        "project",
        targetRoot,
        "projects/project",
      );
      const result = await executeContentTransfer(plan, {
        confirmed: true,
        planId: plan.id,
        authority: "local-scripted",
      });

      expect(result).toMatchObject({ status: "complete", operation: "move" });
      await expect(stat(join(sourceRoot, "project"))).rejects.toThrow();
      expect(await readFile(join(targetRoot, "projects", "project", "page.md"), "utf8")).toBe(
        "# Project\n",
      );
      expect(await readFile(join(targetRoot, "projects", "project", "nested", "data.bin"))).toEqual(
        Buffer.from([3, 2, 1]),
      );
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
    }
  });

  test("saves a folder move's record a few times, not once or more per file", async () => {
    const root = await tempNest("nido-transfer-record-saves-");
    try {
      const files = 30;
      await mkdir(join(root, "big"));
      for (let index = 0; index < files; index++) {
        await writeFile(join(root, "big", `${index}.md`), `# ${index}\n`, "utf8");
      }
      const plan = await planContentTransfer("move", root, "big", root, "moved");
      let recordSaves = 0;
      const fs = {
        ...nodeFileSystem,
        async rename(from: string, to: string) {
          if (to.endsWith(`${plan.id}.json`)) recordSaves += 1;
          await nodeFileSystem.rename(from, to);
        },
      };

      const result = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      expect(result).toMatchObject({ status: "complete" });
      expect((await readdir(join(root, "moved"))).length).toBe(files);
      expect(recordSaves).toBeGreaterThan(0);
      expect(recordSaves).toBeLessThan(files);
      expect(await readdir(join(root, ".nido", "transactions", "transfers"))).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("logs one step per entry it copies and one per entry it removes", async () => {
    const root = await tempNest("nido-transfer-progress-lines-");
    try {
      const files = 30;
      await mkdir(join(root, "big"));
      for (let index = 0; index < files; index++) {
        await writeFile(join(root, "big", `${index}.md`), `# ${index}\n`, "utf8");
      }
      const plan = await planContentTransfer("move", root, "big", root, "moved");
      let steps = 0;
      const fs = {
        ...nodeFileSystem,
        async appendText(path: string, content: string) {
          if (path.endsWith(".progress.jsonl")) steps += 1;
          await nodeFileSystem.appendText(path, content);
        },
      };

      const result = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      expect(result).toMatchObject({ status: "complete" });
      // The folder and its files, copied and then removed, plus the last step of each.
      const entries = files + 1;
      expect(steps).toBe(2 * (entries + 1));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("rolls back an entry it copied but stopped before logging", async () => {
    const root = await tempNest("nido-transfer-unlogged-copy-");
    try {
      await mkdir(join(root, "tree"));
      await writeFile(join(root, "tree", "a.txt"), "a", "utf8");
      await writeFile(join(root, "tree", "b.txt"), "b", "utf8");
      const plan = await planContentTransfer("move", root, "tree", root, "moved");
      let steps = 0;
      const fs = {
        ...nodeFileSystem,
        async appendText(path: string, content: string) {
          // The third step would log `a.txt` as copied: stop with it copied but only pending.
          if (path.endsWith(".progress.jsonl") && ++steps === 3) {
            throw new Error("simulated crash before logging");
          }
          await nodeFileSystem.appendText(path, content);
        },
      };

      const result = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      expect(result).toMatchObject({ status: "interrupted", recovery: "rolled-back" });
      await expect(stat(join(root, "moved"))).rejects.toThrow();
      expect((await readdir(join(root, "tree"))).sort()).toEqual(["a.txt", "b.txt"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("blocks collisions and unsafe source trees before mutation", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-transfer-conflict-source-"));
    const targetRoot = await tempNest("nido-transfer-conflict-target-");
    const outside = await mkdtemp(join(tmpdir(), "nido-transfer-conflict-outside-"));
    try {
      await writeFile(join(sourceRoot, "notes.md"), "# Notes", "utf8");
      await writeFile(join(targetRoot, "notes.md"), "existing", "utf8");
      const collision = await planContentTransfer(
        "copy",
        sourceRoot,
        "notes.md",
        targetRoot,
        "notes.md",
      );
      expect(collision).toMatchObject({
        status: "conflict",
        conflicts: [{ code: "target-exists" }],
      });
      expect(await readFile(join(targetRoot, "notes.md"), "utf8")).toBe("existing");

      await mkdir(join(sourceRoot, "tree"));
      await symlink(outside, join(sourceRoot, "tree", "shortcut"), "dir");
      const symlinkPlan = await planContentTransfer("copy", sourceRoot, "tree", targetRoot, "tree");
      expect(symlinkPlan).toMatchObject({
        status: "conflict",
        conflicts: [{ code: "source-tree-unsafe" }],
      });
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  test("refuses to move or copy into .git, and writes nothing", async () => {
    const nest = await tempNest("nido-transfer-tool-folders-");
    try {
      await writeGitRepository(nest);
      await writeFile(join(nest, "notes.md"), "# Notes", "utf8");
      const gitBefore = (await readdir(join(nest, ".git"))).sort();

      // `.GIT` is the same folder as `.git` on macOS and Windows.
      for (const target of [".git/notes.md", ".GIT/notes.md"]) {
        for (const operation of ["move", "copy"] as const) {
          const plan = await planContentTransfer(operation, nest, "notes.md", nest, target);
          expect(plan).toMatchObject({
            status: "conflict",
            conflicts: [
              {
                code: "target-protected",
                message: `Unable to write in \`.git\`: \`${target}\``,
                // The folder it would go into, as written.
                protectedName: { name: target.split("/")[0], ownName: false },
              },
            ],
          });
        }
      }
      // Renamed to `.git` itself: that's the item's own name.
      expect(await planContentTransfer("move", nest, "notes.md", nest, ".Git")).toMatchObject({
        status: "conflict",
        conflicts: [{ code: "target-protected", protectedName: { name: ".Git", ownName: true } }],
      });
      // A target root inside `.git` is still inside it.
      const fromInside = await planContentTransfer(
        "copy",
        nest,
        "notes.md",
        join(nest, ".git"),
        "notes.md",
      );
      expect(fromInside).toMatchObject({
        status: "conflict",
        conflicts: [
          {
            code: "target-protected",
            message:
              "Transfer destination must stay inside ordinary Nest content, outside protected `.nido` state and `.git`",
          },
        ],
      });
      // The root is the `.git` here, so no name in the target is: clients fall back to a general
      // sentence.
      expect(fromInside.conflicts[0]).not.toHaveProperty("protectedName");

      expect((await readdir(join(nest, ".git"))).sort()).toEqual(gitBefore);
      expect(await readFile(join(nest, "notes.md"), "utf8")).toBe("# Notes");
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  test("refuses to move or copy what's in .git, and writes nothing", async () => {
    const nest = await tempNest("nido-transfer-tool-sources-");
    try {
      await writeGitRepository(nest);
      await mkdir(join(nest, "code"));
      await writeGitRepository(join(nest, "code"));
      await mkdir(join(nest, "notes"));
      const before = (await readdir(join(nest, ".git"))).sort();

      for (const [source, target] of [
        [".git/HEAD", "notes/HEAD"],
        ["code/.git", "code/gitdata"],
        // Renamed in place, or moved under its own name: still refused as itself, not for the
        // `.git` in its new path.
        ["code/.git/HEAD", "code/.git/HEAD2"],
        ["code/.git", "notes/.git"],
      ]) {
        for (const operation of ["move", "copy"] as const) {
          const plan = await planContentTransfer(operation, nest, source!, nest, target!);
          expect(plan).toMatchObject({
            status: "conflict",
            conflicts: [{ code: "source-protected" }],
          });
          expect(plan.conflicts).toHaveLength(1);
          expect(plan.conflicts[0]).not.toHaveProperty("protectedName");
        }
      }

      expect((await readdir(join(nest, ".git"))).sort()).toEqual(before);
      expect(existsSync(join(nest, "code", ".git", "HEAD"))).toBe(true);
      expect(await readdir(join(nest, "notes"))).toEqual([]);
      // A folder that holds a repository still moves.
      const holder = await planContentTransfer("move", nest, "code", nest, "notes/code");
      expect(holder.status).toBe("ready");
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  test("moves and copies into and out of a sync tool's folders like any other", async () => {
    const nest = await tempNest("nido-transfer-sync-folders-");
    const run = async (
      operation: "move" | "copy",
      source: string,
      target: string,
    ): Promise<string> => {
      const plan = await planContentTransfer(operation, nest, source, nest, target);
      expect(plan.status).toBe("ready");
      const result = await executeContentTransfer(plan, {
        confirmed: true,
        planId: plan.id,
        authority: "local-scripted",
      });
      return result.status;
    };
    try {
      await mkdir(join(nest, ".stversions"));
      await mkdir(join(nest, ".stfolder"));
      await writeFile(join(nest, "notes.md"), "# Notes", "utf8");
      await writeFile(join(nest, ".stversions", "old.md"), "# Old", "utf8");

      expect(await run("copy", "notes.md", ".stversions/notes.md")).toBe("complete");
      expect(await run("move", "notes.md", ".stignore")).toBe("complete");
      expect(await run("copy", ".stversions/old.md", "old.md")).toBe("complete");
      expect(await run("move", ".stfolder", "marker")).toBe("complete");

      expect(await readFile(join(nest, ".stversions", "notes.md"), "utf8")).toBe("# Notes");
      expect(await readFile(join(nest, ".stignore"), "utf8")).toBe("# Notes");
      expect(await readFile(join(nest, "old.md"), "utf8")).toBe("# Old");
      expect(existsSync(join(nest, "marker"))).toBe(true);
      expect(existsSync(join(nest, ".stfolder"))).toBe(false);
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  test("refuses a source in .git even when a .nido folder was made inside .git", async () => {
    const nest = await tempNest("nido-transfer-nido-in-git-");
    try {
      await writeGitRepository(nest);
      await mkdir(join(nest, ".git", ".nido"));
      await mkdir(join(nest, "notes"));
      // From the Nest, and the way the CLI names it: from its own folder.
      for (const [root, source] of [
        [nest, ".git/HEAD"],
        [join(nest, ".git"), "HEAD"],
      ]) {
        const plan = await planContentTransfer("move", root!, source!, nest, "notes/HEAD");
        expect(plan).toMatchObject({
          status: "conflict",
          conflicts: [{ code: "source-protected" }],
        });
      }
      expect(existsSync(join(nest, ".git", "HEAD"))).toBe(true);
      expect(await readdir(join(nest, "notes"))).toEqual([]);
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  test("says which check stopped a move after review", async () => {
    const root = await tempNest("move-checks-");
    try {
      const archive = join(root, "archive");
      const file = join(root, "notes.txt");
      await mkdir(archive);
      await writeFile(file, "before");
      const plan = await planContentTransfer("move", root, "notes.txt", root, "archive/notes.txt");
      expect(plan.status).toBe("ready");
      const reasons = async (fs = nodeFileSystem) =>
        (await currentPlanConflicts(plan, fs)).map((item) => item.reason);
      expect(await reasons()).toEqual([]);
      expect(
        await executeContentTransfer(plan, {
          confirmed: true,
          planId: "old",
          authority: "local-scripted",
        }),
      ).toMatchObject({ conflicts: [{ reason: "approval-mismatch" }] });
      const incomplete = { ...plan, snapshot: null };
      expect(await currentPlanConflicts(incomplete, nodeFileSystem)).toMatchObject([
        { reason: "plan-incomplete" },
      ]);
      expect(
        await reasons({ ...nodeFileSystem, isWritable: async (path) => path !== root }),
      ).toContain("source-read-only");
      expect(
        await reasons({ ...nodeFileSystem, isWritable: async (path) => path !== archive }),
      ).toContain("target-read-only");
      expect(
        await reasons({
          ...nodeFileSystem,
          stat: async (path) => {
            if (path === file) throw new Error("read failed");
            return nodeFileSystem.stat(path);
          },
        }),
      ).toContain("source-unreadable");
      await writeFile(file, "after");
      expect(await reasons()).toContain("source-changed");
      await rm(file);
      expect(await reasons()).toContain("source-missing");
      await writeFile(file, "before");
      await writeFile(join(archive, "notes.txt"), "taken");
      expect(await reasons()).toContain("target-taken");
      await mkdir(join(archive, ".nido"));
      expect(await reasons()).toContain("target-nest");
      await rm(archive, { recursive: true });
      expect(await reasons()).toContain("target-parent-missing");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("blocks stale source and stale destination after review", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-transfer-stale-source-"));
    const targetRoot = await tempNest("nido-transfer-stale-target-");
    try {
      await writeFile(join(sourceRoot, "notes.txt"), "before", "utf8");
      const staleSourcePlan = await planContentTransfer(
        "copy",
        sourceRoot,
        "notes.txt",
        targetRoot,
        "notes.txt",
      );
      await writeFile(join(sourceRoot, "notes.txt"), "after", "utf8");
      expect(
        await executeContentTransfer(staleSourcePlan, {
          confirmed: true,
          planId: staleSourcePlan.id,
          authority: "local-scripted",
        }),
      ).toMatchObject({ status: "blocked", conflicts: [{ code: "stale-source" }] });
      await expect(stat(join(targetRoot, "notes.txt"))).rejects.toThrow();

      await writeFile(join(sourceRoot, "other.txt"), "source", "utf8");
      const staleTargetPlan = await planContentTransfer(
        "copy",
        sourceRoot,
        "other.txt",
        targetRoot,
        "other.txt",
      );
      await writeFile(join(targetRoot, "other.txt"), "new target", "utf8");
      expect(
        await executeContentTransfer(staleTargetPlan, {
          confirmed: true,
          planId: staleTargetPlan.id,
          authority: "local-scripted",
        }),
      ).toMatchObject({ status: "blocked", conflicts: [{ code: "stale-target" }] });
      expect(await readFile(join(targetRoot, "other.txt"), "utf8")).toBe("new target");
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
    }
  });

  test("rolls back only its own unchanged target paths after interrupted copy", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-transfer-rollback-source-"));
    const targetRoot = await tempNest("nido-transfer-rollback-target-");
    try {
      await mkdir(join(sourceRoot, "tree"));
      await writeFile(join(sourceRoot, "tree", "a.txt"), "a", "utf8");
      await writeFile(join(sourceRoot, "tree", "b.txt"), "b", "utf8");
      const plan = await planContentTransfer("copy", sourceRoot, "tree", targetRoot, "tree");
      let writes = 0;
      const fs = {
        ...nodeFileSystem,
        async copyFileExclusive(source: string, target: string) {
          writes += 1;
          if (writes === 2) throw new Error("simulated copy failure");
          await copyFile(source, target);
        },
      };

      const result = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      expect(result).toMatchObject({ status: "interrupted", recovery: "rolled-back" });
      await expect(stat(join(targetRoot, "tree"))).rejects.toThrow();
      expect((await readdir(join(sourceRoot, "tree"))).sort()).toEqual(["a.txt", "b.txt"]);
      await expect(
        stat(join(targetRoot, ".nido", "transactions", "transfers", `${plan.id}.json`)),
      ).rejects.toThrow();
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
    }
  });

  describe("recovering a stopped copy whose original changed", () => {
    let nest = "";
    let id = "";
    const at = (path: string) => join(nest, ...path.split("/"));

    beforeEach(async () => {
      nest = await tempNest("nido-transfer-kept-");
      await mkdir(at("big/sub"), { recursive: true });
      await mkdir(at("box"));
      for (const name of ["a.md", "b.md", "c.md", "sub/d.md"]) {
        await writeFile(at(`big/${name}`), `${name}\n`);
      }
      const plan = await planContentTransfer("copy", nest, "big", nest, "box/big");
      id = plan.id;
      const script = `
        const { executeContentTransfer } = await import(${JSON.stringify(import.meta.resolve("./transfer.js"))});
        const { nodeFileSystem } = await import(${JSON.stringify(import.meta.resolve("../filesystem/filesystem.js"))});
        const plan = JSON.parse(process.argv[1]);
        let copied = 0;
        const fs = {
          ...nodeFileSystem,
          async copyFileExclusive(from, to) {
            await nodeFileSystem.copyFileExclusive(from, to);
            copied += 1;
            if (copied === 4) {
              process.kill(process.pid, "SIGKILL");
              await new Promise(() => {});
            }
          },
        };
        await executeContentTransfer(plan, { confirmed: true, planId: plan.id, authority: "local-cli" }, { fs });
      `;
      const child = Bun.spawn([process.execPath, "-e", script, JSON.stringify(plan)], {
        stderr: "inherit",
      });
      expect(await child.exited).not.toBe(0);
      expect((await readdir(at("box/big"))).sort()).toEqual(["a.md", "b.md", "c.md", "sub"]);
      await writeFile(at("big/a.md"), "edited\n");
      await rm(at("big/b.md"));
    });

    afterEach(async () => {
      await rm(nest, { recursive: true, force: true });
    });

    test("keeps and names only the files whose original changed, and ends", async () => {
      expect(await recoverContentTransfer(nest, id)).toMatchObject({
        status: "interrupted",
        recovery: "rolled-back",
        keptPaths: ["box/big/a.md", "box/big/b.md"],
      });

      expect((await readdir(at("box/big"))).sort()).toEqual(["a.md", "b.md"]);
      expect(await readFile(at("box/big/a.md"), "utf8")).toBe("a.md\n");
      expect(await readFile(at("box/big/b.md"), "utf8")).toBe("b.md\n");
      expect(await readFile(at("big/a.md"), "utf8")).toBe("edited\n");
      expect(await listUnfinishedTransfers(nest)).toEqual({ transfers: [], unreadable: [] });
      expect(JSON.parse(await readFile(at(auditRelativePath(id)), "utf8"))).toMatchObject({
        outcome: "rolled-back",
        recovered: true,
        keptPaths: ["box/big/a.md", "box/big/b.md"],
      });
      // "Rolled back, so nothing changed" would be wrong here.
      await expect(undoChange(nest, id, { authority: "local-cli" })).rejects.toMatchObject({
        code: "refused",
        message: undoText.recovered("box/big"),
      });
    });

    test("still refuses while the copy holds a file it didn't put there", async () => {
      await writeFile(at("box/big/mine.md"), "mine\n");
      expect(await recoverContentTransfer(nest, id)).toMatchObject({
        recovery: "required",
        message: 'Rollback refused to remove non-empty target: "."',
      });
      expect((await readdir(at("box/big"))).sort()).toEqual(["a.md", "b.md", "mine.md"]);

      await rm(at("box/big/mine.md"));
      expect(await recoverContentTransfer(nest, id)).toMatchObject({
        recovery: "rolled-back",
        keptPaths: ["box/big/a.md", "box/big/b.md"],
      });
    });

    test("reports no kept files when every original is unchanged", async () => {
      await writeFile(at("big/a.md"), "a.md\n");
      await writeFile(at("big/b.md"), "b.md\n");
      const result = await recoverContentTransfer(nest, id);
      expect(result).toMatchObject({ recovery: "rolled-back" });
      expect(result).not.toHaveProperty("keptPaths");
      expect(await readdir(at("box"))).toEqual([]);
    });
  });

  test("never removes a concurrently-created destination it did not own", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-transfer-race-source-"));
    const targetRoot = await tempNest("nido-transfer-race-target-");
    try {
      await writeFile(join(sourceRoot, "notes.txt"), "source", "utf8");
      const plan = await planContentTransfer(
        "copy",
        sourceRoot,
        "notes.txt",
        targetRoot,
        "notes.txt",
      );
      const fs = {
        ...nodeFileSystem,
        async copyFileExclusive(_source: string, target: string) {
          await writeFile(target, "concurrent", "utf8");
          const error = Object.assign(new Error("already exists"), { code: "EEXIST" });
          throw error;
        },
      };

      const result = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      expect(result).toMatchObject({ status: "interrupted", recovery: "rolled-back" });
      expect(await readFile(join(targetRoot, "notes.txt"), "utf8")).toBe("concurrent");
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
    }
  });

  test("recovers interrupted move source cleanup from durable transaction state", async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), "nido-transfer-recover-source-"));
    const targetRoot = await tempNest("nido-transfer-recover-target-");
    try {
      await mkdir(join(sourceRoot, "tree"));
      await writeFile(join(sourceRoot, "tree", "a.txt"), "a", "utf8");
      const plan = await planContentTransfer("move", sourceRoot, "tree", targetRoot, "tree");
      let failed = false;
      const fs = {
        ...nodeFileSystem,
        async removeFile(path: string) {
          if (!failed && path.endsWith("a.txt")) {
            failed = true;
            throw new Error("simulated source cleanup interruption");
          }
          await nodeFileSystem.removeFile!(path);
        },
      };

      const interrupted = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      expect(interrupted).toMatchObject({ status: "interrupted", recovery: "required" });
      expect(await readFile(join(targetRoot, "tree", "a.txt"), "utf8")).toBe("a");
      expect(await readFile(join(sourceRoot, "tree", "a.txt"), "utf8")).toBe("a");
      // Records that can't be read, or point outside their root, or name another transfer, show
      // apart without hiding the one that can; a file not named for an ID isn't a transfer.
      const records = join(targetRoot, ".nido", "transactions", "transfers");
      const record: unknown = JSON.parse(await readFile(join(records, `${plan.id}.json`), "utf8"));
      const broken = createId();
      const escaping = createId();
      const renamed = createId();
      await writeFile(join(records, `${broken}.json`), "{", "utf8");
      await writeFile(
        join(records, `${escaping}.json`),
        JSON.stringify({ ...Object(record), id: escaping, targetPath: "../outside" }),
        "utf8",
      );
      await writeFile(join(records, `${renamed}.json`), JSON.stringify(record), "utf8");
      await writeFile(join(records, "notes.json"), "{", "utf8");
      expect(await listUnfinishedTransfers(targetRoot)).toEqual({
        transfers: [
          {
            id: plan.id,
            operation: "move",
            sourcePath: "tree",
            targetPath: "tree",
            startedAt: expect.any(String),
            recovery: "finish",
            running: false,
          },
        ],
        unreadable: expect.arrayContaining([
          expect.objectContaining({ id: broken, message: expect.stringContaining("Malformed") }),
          expect.objectContaining({ id: escaping, message: expect.stringContaining("escapes") }),
          expect.objectContaining({
            id: renamed,
            path: `.nido/transactions/transfers/${renamed}.json`,
            message: expect.stringContaining("names another transfer"),
            reason: "other-transfer",
          }),
        ]),
      });
      expect((await listUnfinishedTransfers(targetRoot)).unreadable).toHaveLength(3);
      // Recovery refuses the same records, and leaves the real one alone.
      for (const id of [renamed, escaping]) {
        await expect(recoverContentTransfer(targetRoot, id)).rejects.toThrow(
          `Unable to read transfer "${id}" (\`.nido/transactions/transfers/${id}.json\`)`,
        );
      }
      expect(await stat(join(records, `${plan.id}.json`))).toBeTruthy();
      await expect(recoverContentTransfer(targetRoot, broken)).rejects.toThrow(
        `Unable to read transfer "${broken}" (\`.nido/transactions/transfers/${broken}.json\`): Malformed`,
      );
      for (const name of [broken, escaping, renamed, "notes"]) {
        await rm(join(records, `${name}.json`));
      }

      const recovered = await recoverContentTransfer(targetRoot, plan.id);
      expect(recovered).toMatchObject({ status: "complete", recovered: true, operation: "move" });
      expect(await listUnfinishedTransfers(targetRoot)).toEqual({ transfers: [], unreadable: [] });
      await expect(stat(join(sourceRoot, "tree"))).rejects.toThrow();
      expect(await readFile(join(targetRoot, "tree", "a.txt"), "utf8")).toBe("a");
      await expect(
        stat(join(targetRoot, ".nido", "transactions", "transfers", `${plan.id}.json`)),
      ).rejects.toThrow();
    } finally {
      await rm(sourceRoot, { recursive: true, force: true });
      await rm(targetRoot, { recursive: true, force: true });
    }
  });

  test("recovers only an unfinished transfer's ID in this Nest", async () => {
    const nest = await tempNest("nido-transfer-recover-unknown-");
    try {
      await expect(recoverContentTransfer(nest, "../../home")).rejects.toThrow(
        `Unable to recover "../../home": it isn't a transfer ID.`,
      );
      const id = createId();
      await expect(recoverContentTransfer(nest, id)).rejects.toThrow(
        `Unable to recover "${id}": this Nest has no unfinished transfer with that ID.`,
      );
      expect(await listUnfinishedTransfers(nest)).toEqual({ transfers: [], unreadable: [] });
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });
});
