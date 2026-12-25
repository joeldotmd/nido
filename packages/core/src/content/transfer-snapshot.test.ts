import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { scanTransferSnapshot } from "./transfer-snapshot.js";
import type { TransferFileSystem } from "./transfer-types.js";

const ROOT = join("/", "nest", "big");

/** A folder of `count` files in memory, whose reads each take a moment and are counted. */
function folderOf(count: number, failing?: string) {
  const names = Array.from({ length: count }, (_, index) => `note-${index}.md`);
  const text = (name: string) => `# ${name}\n`;
  const reads = { open: 0, most: 0 };
  const unused = async (): Promise<never> => {
    throw new Error("not used by a scan");
  };
  const fs: TransferFileSystem = {
    async stat(path) {
      return { kind: path === ROOT ? "directory" : "file" };
    },
    async readdir() {
      return names;
    },
    async *readByteChunks(path) {
      reads.open += 1;
      reads.most = Math.max(reads.most, reads.open);
      try {
        await new Promise((resolve) => setTimeout(resolve, 1));
        if (path === join(ROOT, failing ?? "")) throw new Error("simulated read failure");
        yield new TextEncoder().encode(text(path.slice(ROOT.length + 1)));
      } finally {
        reads.open -= 1;
      }
    },
    readText: unused,
    writeText: unused,
    mkdir: unused,
    remove: unused,
    rename: unused,
    isWritable: unused,
  };
  return { fs, names, text, reads };
}

describe("a transfer's snapshot", () => {
  test("hashes a folder's files several at a time, and lists them in order", async () => {
    const { fs, names, text, reads } = folderOf(40);

    const snapshot = await scanTransferSnapshot(fs, ROOT);

    expect(reads.most).toBeGreaterThan(1);
    const sorted = names.toSorted((a, b) => a.localeCompare(b));
    expect(snapshot.entries).toEqual([
      { path: ".", kind: "directory" },
      ...sorted.map((name) => ({
        path: name,
        kind: "file" as const,
        sha256: createHash("sha256").update(text(name)).digest("hex"),
        bytes: Buffer.byteLength(text(name)),
      })),
    ]);
    expect(snapshot.totalBytes).toBe(
      names.reduce((sum, name) => sum + Buffer.byteLength(text(name)), 0),
    );
  });

  test("passes on a failed read only once no other read is open", async () => {
    const { fs, reads } = folderOf(40, "note-3.md");

    const scanned = scanTransferSnapshot(fs, ROOT);
    let openWhenFailed = -1;
    await scanned.catch(() => {
      openWhenFailed = reads.open;
    });

    await expect(scanned).rejects.toThrow("simulated read failure");
    expect(openWhenFailed).toBe(0);
  });
});
