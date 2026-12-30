import { describe, expect, test } from "bun:test";
import { appendFile, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { requireTransferFs } from "./transfer-filesystem.js";
import {
  loadTransferTransaction,
  peekTransferTransaction,
  progressRelativePath,
  recordTransferProgress,
  removeTransferTransaction,
  saveTransferTransaction,
  transactionRelativePath,
} from "./transfer-state.js";
import { TransferTransactionSchema, type TransferTransaction } from "./transfer-types.js";

const now = () => "2026-09-30T00:00:01.000Z";

function transaction(nestRootPath: string): TransferTransaction {
  return {
    schema: "nido.transfer-transaction.v1",
    id: "transfer-test-id",
    operation: "copy",
    stage: "copying",
    authority: "local-scripted",
    sender: null,
    startedAt: "2026-09-30T00:00:00.000Z",
    updatedAt: "2026-09-30T00:00:00.000Z",
    runner: null,
    sourceRootPath: join(nestRootPath, "source-root"),
    sourcePath: "file.txt",
    targetRootPath: nestRootPath,
    targetPath: "inbox/file.txt",
    nestRootPath,
    sourceNestRootPath: null,
    sourceNestId: null,
    sourceNestName: null,
    targetNestId: null,
    targetNestName: null,
    identityMigrations: [],
    copiedPages: [],
    snapshot: {
      kind: "file",
      entries: [{ path: ".", kind: "file", sha256: "abc", bytes: 3 }],
      digest: "digest",
      totalBytes: 3,
    },
    createdTargetPaths: [],
    removedSourcePaths: [],
    pendingTargetPath: null,
    pendingSourcePath: null,
    linkFiles: [],
    linkOutcomes: [],
    pendingLinkFile: null,
    retitleId: null,
  };
}

describe("transfer managed state", () => {
  test("atomic checkpoint failure preserves the previous valid transaction", async () => {
    const nest = await mkdtemp(join(tmpdir(), "nido-transfer-state-atomic-"));
    try {
      const tx = transaction(nest);
      const fs = nodeFileSystem;
      requireTransferFs(fs);
      await saveTransferTransaction(fs, tx, true);
      tx.stage = "verifying";

      const failingFs = {
        ...nodeFileSystem,
        async rename(from: string, to: string) {
          if (to.endsWith(`${tx.id}.json`)) throw new Error("simulated atomic replace failure");
          await nodeFileSystem.rename(from, to);
        },
      };
      requireTransferFs(failingFs);

      await expect(saveTransferTransaction(failingFs, tx)).rejects.toThrow(
        "simulated atomic replace failure",
      );

      const transactionPath = join(nest, ...transactionRelativePath(tx.id).split("/"));
      const persisted = TransferTransactionSchema.parse(
        JSON.parse(await readFile(transactionPath, "utf8")),
      );
      expect(persisted.stage).toBe("copying");

      await saveTransferTransaction(fs, tx);
      expect((await loadTransferTransaction(fs, nest, tx.id)).stage).toBe("verifying");
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  test("on Windows, saves the record when a reader holds it open for a moment", async () => {
    const nest = await mkdtemp(join(tmpdir(), "nido-transfer-state-in-use-"));
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    try {
      const tx = transaction(nest);
      let refusals = 2;
      const fs = {
        ...nodeFileSystem,
        // Windows refuses to replace a file another process has open.
        async rename(from: string, to: string) {
          if (to.endsWith(".json") && refusals-- > 0) {
            throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
          }
          await nodeFileSystem.rename(from, to);
        },
      };
      requireTransferFs(fs);
      Object.defineProperty(process, "platform", { value: "win32" });
      await saveTransferTransaction(fs, tx, true);
      tx.stage = "verifying";
      refusals = 2;
      await saveTransferTransaction(fs, tx);
      expect((await loadTransferTransaction(fs, nest, tx.id)).stage).toBe("verifying");
    } finally {
      if (platform) Object.defineProperty(process, "platform", platform);
      await rm(nest, { recursive: true, force: true });
    }
  });

  test("logs each step without rewriting the record, and replays the log on load", async () => {
    const nest = await mkdtemp(join(tmpdir(), "nido-transfer-state-progress-"));
    try {
      const tx = transaction(nest);
      const fs = nodeFileSystem;
      requireTransferFs(fs);
      await saveTransferTransaction(fs, tx, true);
      const recordPath = join(nest, ...transactionRelativePath(tx.id).split("/"));
      const progressPath = join(nest, ...progressRelativePath(tx.id).split("/"));
      const record = await readFile(recordPath, "utf8");

      await recordTransferProgress(fs, tx, { pendingTargetPath: "a" }, now);
      await recordTransferProgress(
        fs,
        tx,
        { createdTargetPath: "a", pendingTargetPath: null },
        now,
      );
      await recordTransferProgress(fs, tx, { pendingTargetPath: "b" }, now);
      // A crash in the middle of the next append.
      await appendFile(progressPath, '{"at":"2026-09-30T00:00:02.000Z","createdTa', "utf8");

      expect(await readFile(recordPath, "utf8")).toBe(record);
      expect(await loadTransferTransaction(fs, nest, tx.id)).toMatchObject({
        createdTargetPaths: ["a"],
        pendingTargetPath: "b",
        updatedAt: now(),
      });

      await saveTransferTransaction(fs, tx);
      await expect(stat(progressPath)).rejects.toThrow();
      expect(await loadTransferTransaction(fs, nest, tx.id)).toMatchObject({
        createdTargetPaths: ["a"],
        pendingTargetPath: "b",
      });
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  test("applies a step once when a crash left it in both the record and the log", async () => {
    const nest = await mkdtemp(join(tmpdir(), "nido-transfer-state-progress-twice-"));
    try {
      const tx = transaction(nest);
      const fs = nodeFileSystem;
      requireTransferFs(fs);
      await saveTransferTransaction(fs, tx, true);
      await recordTransferProgress(
        fs,
        tx,
        { createdTargetPath: "a", pendingTargetPath: null },
        now,
      );

      const crashingFs = {
        ...nodeFileSystem,
        async removeFile(path: string) {
          if (path.endsWith(".progress.jsonl")) throw new Error("simulated crash");
          await nodeFileSystem.removeFile!(path);
        },
      };
      requireTransferFs(crashingFs);
      tx.stage = "verifying";
      await expect(saveTransferTransaction(crashingFs, tx)).rejects.toThrow("simulated crash");

      expect(await loadTransferTransaction(fs, nest, tx.id)).toMatchObject({
        stage: "verifying",
        createdTargetPaths: ["a"],
      });
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  test("peeks at a transfer whose log is cleared while it's being read", async () => {
    const nest = await mkdtemp(join(tmpdir(), "nido-transfer-state-peek-cleared-"));
    try {
      const tx = transaction(nest);
      requireTransferFs(nodeFileSystem);
      await saveTransferTransaction(nodeFileSystem, tx, true);
      await recordTransferProgress(nodeFileSystem, tx, { pendingTargetPath: "a" }, now);
      const progressPath = join(nest, ...progressRelativePath(tx.id).split("/"));
      let refused = false;
      const fs = {
        ...nodeFileSystem,
        // A save clears the log, and Windows refuses to open a file that's being deleted.
        async readText(path: string) {
          if (path === progressPath && !refused) {
            refused = true;
            await saveTransferTransaction(nodeFileSystem, tx);
            throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
          }
          return nodeFileSystem.readText(path);
        },
      };
      requireTransferFs(fs);

      const waits: number[] = [];
      const wait = async (ms: number) => void waits.push(ms);
      expect(
        await peekTransferTransaction(fs, nest, tx.id, { wait, platform: "win32" }),
      ).toMatchObject({
        pendingTargetPath: "a",
      });
      expect(refused).toBe(true);
      expect(waits).toEqual([10]);
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  test("peeking fails when the log can't be read for lack of permission", async () => {
    const nest = await mkdtemp(join(tmpdir(), "nido-transfer-state-peek-denied-"));
    try {
      const tx = transaction(nest);
      requireTransferFs(nodeFileSystem);
      await saveTransferTransaction(nodeFileSystem, tx, true);
      await recordTransferProgress(nodeFileSystem, tx, { pendingTargetPath: "a" }, now);
      const progressPath = join(nest, ...progressRelativePath(tx.id).split("/"));
      let reads = 0;
      const fs = {
        ...nodeFileSystem,
        async readText(path: string) {
          if (path === progressPath) {
            reads += 1;
            throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
          }
          return nodeFileSystem.readText(path);
        },
      };
      requireTransferFs(fs);

      const waits: number[] = [];
      const wait = async (ms: number) => void waits.push(ms);
      await expect(
        peekTransferTransaction(fs, nest, tx.id, { wait, platform: "win32" }),
      ).rejects.toMatchObject({ code: "EPERM" });
      expect(reads).toBe(5);
      expect(waits).toEqual([10, 20, 40, 80]);
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  test.each(["linux", "darwin"] as const)(
    "peeking on %s fails at once when the log can't be read for lack of permission",
    async (platform) => {
      const nest = await mkdtemp(join(tmpdir(), "nido-transfer-state-peek-denied-at-once-"));
      try {
        const tx = transaction(nest);
        requireTransferFs(nodeFileSystem);
        await saveTransferTransaction(nodeFileSystem, tx, true);
        await recordTransferProgress(nodeFileSystem, tx, { pendingTargetPath: "a" }, now);
        const progressPath = join(nest, ...progressRelativePath(tx.id).split("/"));
        let reads = 0;
        const fs = {
          ...nodeFileSystem,
          async readText(path: string) {
            if (path === progressPath) {
              reads += 1;
              throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
            }
            return nodeFileSystem.readText(path);
          },
        };
        requireTransferFs(fs);

        const waits: number[] = [];
        const wait = async (ms: number) => void waits.push(ms);
        await expect(
          peekTransferTransaction(fs, nest, tx.id, { wait, platform }),
        ).rejects.toMatchObject({ code: "EPERM" });
        expect(reads).toBe(1);
        expect(waits).toEqual([]);
      } finally {
        await rm(nest, { recursive: true, force: true });
      }
    },
  );

  test("refuses to load or remove transaction state replaced by a symlink", async () => {
    const nest = await mkdtemp(join(tmpdir(), "nido-transfer-state-symlink-"));
    const outside = await mkdtemp(join(tmpdir(), "nido-transfer-state-outside-"));
    try {
      const tx = transaction(nest);
      const fs = nodeFileSystem;
      requireTransferFs(fs);
      await saveTransferTransaction(fs, tx, true);
      const transactionPath = join(nest, ...transactionRelativePath(tx.id).split("/"));
      await rm(transactionPath, { force: true });
      const outsidePath = join(outside, "outside.json");
      await writeFile(outsidePath, JSON.stringify(tx), "utf8");
      await symlink(outsidePath, transactionPath, "file");

      await expect(loadTransferTransaction(fs, nest, tx.id)).rejects.toThrow(
        "Unsafe Nido-managed transfer state path",
      );
      await expect(removeTransferTransaction(fs, nest, tx.id)).rejects.toThrow(
        "Unsafe Nido-managed transfer state path",
      );
      expect(await readFile(outsidePath, "utf8")).toBe(JSON.stringify(tx));
    } finally {
      await rm(nest, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});
