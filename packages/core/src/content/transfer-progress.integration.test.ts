import { afterEach, describe, expect, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { createId } from "../utils/id.js";
import type { TransferProgressReport } from "./move-review.js";
import { executeContentTransfer, planContentTransfer, readTransferProgress } from "./transfer.js";
import { progressRelativePath, transactionRelativePath } from "./transfer-state.js";

let nest = "";

afterEach(async () => {
  if (nest) await rm(nest, { recursive: true, force: true });
});

/** A Nest with `tree` (a folder and three files) and a Page outside it that links into it. */
async function nestWithTree(): Promise<string> {
  nest = await mkdtemp(join(tmpdir(), "nido-transfer-progress-"));
  await mkdir(join(nest, ".nido"));
  await mkdir(join(nest, "tree"));
  for (const name of ["a.md", "b.md", "c.md"]) {
    await writeFile(join(nest, "tree", name), `# ${name}\n`, "utf8");
  }
  await writeFile(join(nest, "index.md"), "[a](tree/a.md)\n", "utf8");
  return nest;
}

const report = (
  stage: TransferProgressReport["stage"],
  copied: number,
  removed: number,
  linksDone: number,
): TransferProgressReport => ({
  stage,
  entries: { total: 4, copied, removed },
  linkFiles: { total: 1, done: linksDone },
});

describe("readTransferProgress", () => {
  test("reads each step of a running move, and its counts never go back", async () => {
    await nestWithTree();
    const plan = await planContentTransfer("move", nest, "tree", nest, "moved");
    const seen: TransferProgressReport[] = [];
    // Each look at a file during the move reads its progress, as another process would.
    const fs = {
      ...nodeFileSystem,
      async stat(path: string) {
        const progress = await readTransferProgress(nest, plan.id);
        if (progress && JSON.stringify(progress) !== JSON.stringify(seen.at(-1))) {
          seen.push(progress);
        }
        return nodeFileSystem.stat(path);
      },
    };
    const result = await executeContentTransfer(
      plan,
      { confirmed: true, planId: plan.id, authority: "local-scripted" },
      { fs },
    );
    expect(result.status).toBe("complete");

    const stages = seen.map((progress) => progress.stage).filter((s, i, all) => s !== all[i - 1]);
    expect(stages).toEqual([
      "copying",
      "verifying",
      "removing-source",
      "updating-links",
      "finalizing",
    ]);
    expect(seen).toContainEqual(report("copying", 2, 0, 0));
    expect(seen).toContainEqual(report("verifying", 4, 0, 0));
    expect(seen).toContainEqual(report("removing-source", 4, 2, 0));
    expect(seen).toContainEqual(report("updating-links", 4, 4, 0));
    expect(seen).toContainEqual(report("finalizing", 4, 4, 1));
    for (const [index, progress] of seen.entries()) {
      const before = seen[index - 1];
      if (!before) continue;
      expect(progress.entries.copied).toBeGreaterThanOrEqual(before.entries.copied);
      expect(progress.entries.removed).toBeGreaterThanOrEqual(before.entries.removed);
      expect(progress.linkFiles.done).toBeGreaterThanOrEqual(before.linkFiles.done);
    }
    // Finished: no record left to read.
    expect(await readTransferProgress(nest, plan.id)).toBeNull();
  });

  test("reads a move that stopped, and changes nothing", async () => {
    await nestWithTree();
    const plan = await planContentTransfer("move", nest, "tree", nest, "moved");
    const fs = {
      ...nodeFileSystem,
      async removeFile(path: string) {
        if (path.endsWith("b.md")) throw new Error("simulated stop");
        await nodeFileSystem.removeFile!(path);
      },
    };
    const result = await executeContentTransfer(
      plan,
      { confirmed: true, planId: plan.id, authority: "local-scripted" },
      { fs },
    );
    expect(result).toMatchObject({ status: "interrupted", recovery: "required" });
    const folder = join(nest, ".nido", "transactions", "transfers");
    const files = async () =>
      Promise.all(
        (await readdir(folder))
          .sort()
          .map(async (name) => [name, await readFile(join(folder, name), "utf8")]),
      );
    const before = await files();

    // Removed from last to first: `c.md` went, `b.md` is where it stopped.
    expect(await readTransferProgress(nest, plan.id)).toEqual(report("removing-source", 4, 1, 0));
    expect(await files()).toEqual(before);
  });

  test("leaves out a step the log cut short", async () => {
    await nestWithTree();
    const plan = await planContentTransfer("move", nest, "tree", nest, "moved");
    const fs = {
      ...nodeFileSystem,
      async copyFileExclusive(source: string, target: string) {
        if (source.endsWith("b.md")) throw new Error("simulated stop");
        await nodeFileSystem.copyFileExclusive!(source, target);
      },
    };
    // Stops while copying and rolls back, so the record is written again here by hand.
    const recorded: string[] = [];
    const recordFs = {
      ...fs,
      async removeFile(path: string) {
        if (path.endsWith(".json") || path.endsWith(".jsonl")) {
          recorded.push(await readFile(path, "utf8"));
        }
        await nodeFileSystem.removeFile!(path);
      },
    };
    await executeContentTransfer(
      plan,
      { confirmed: true, planId: plan.id, authority: "local-scripted" },
      { fs: recordFs },
    );
    const [log, record] = recorded as [string, string];
    await writeFile(join(nest, transactionRelativePath(plan.id)), record, "utf8");
    // The log as the stop left it, then a step cut short mid-line.
    await writeFile(join(nest, progressRelativePath(plan.id)), log, "utf8");
    await appendFile(join(nest, progressRelativePath(plan.id)), '{"at":"2026-', "utf8");

    expect(await readTransferProgress(nest, plan.id)).toEqual(report("copying", 2, 0, 0));
  });

  test("answers null for a transfer with no record, and refuses what isn't an ID", async () => {
    await nestWithTree();
    expect(await readTransferProgress(nest, createId())).toBeNull();
    await expect(readTransferProgress(nest, "../settings")).rejects.toThrow("transfer ID");
  });
});
