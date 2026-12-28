// Lists and the monitor use different readers. Both must produce identical catalogs for the same
// files.
import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { UNREADABLE_MODES, withUnreadable } from "../testing/unreadable-folder.js";
import { createId } from "../utils/id.js";
import { scanNestForCatalog, type CatalogReadFileSystem } from "./catalog-scan.js";
import { readNestInParallel } from "./catalog-parallel-read.js";
import { saveItemIdentityRecord } from "./item-identity-records.js";
import { createPageHeadCache } from "./page-head-cache.js";
import { createNidoPageDocument } from "./page-metadata.js";

async function withNest(work: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "nido-catalog-parallel-read-"));
  try {
    await mkdir(join(root, ".nido"));
    await work(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function write(root: string, path: string, text: string): Promise<void> {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), text, "utf8");
}

/** One of each thing the scan treats differently, and a folder wider than the read's limit. */
async function writeParityNest(root: string): Promise<void> {
  const duplicate = createId();
  await write(root, "Plans/page.md", createNidoPageDocument(createId(), "# Plans\n"));
  await write(root, "Plans/notes.txt", "notes");
  await write(root, "Broken/page.md", "---\nnido: [\n---\n# Broken\n");
  await write(root, "notes/kept.md", createNidoPageDocument(createId(), "# Kept\n"));
  await write(root, "notes/bad.md", "---\nnido:\n  schema: nido.page.v1\n  id: not-a-uuid\n---\n");
  // `dup/one.md` comes before `dup-two.md` in the scan's order, but after it in plain text order.
  await write(root, "dup/one.md", createNidoPageDocument(duplicate, "# One\n"));
  await write(root, "dup-two.md", createNidoPageDocument(duplicate, "# Two\n"));
  await write(root, "asset.bin", "bytes");
  await saveItemIdentityRecord(root, {
    schema: "nido.item-identity.v1",
    id: createId(),
    kind: "file",
    path: "asset.bin",
    status: "active",
  });
  await symlink("asset.bin", join(root, "shortcut"));
  await write(root, ".nido/inside.md", "# Not cataloged\n");
  await write(root, "deep/.nido/inside.txt", "not cataloged");
  await writeGitRepository(join(root, "repo"));
  await write(root, "repo/readme.md", "# Repo\n");
  await write(root, "worktree/.git", "gitdir: ../repo/.git/worktrees/worktree\n");
  await Promise.all(
    Array.from({ length: 70 }, (_, i) => write(root, `wide/f${i}/file.txt`, String(i))),
  );
}

/** `nodeFileSystem` that counts the most calls it had open at once, and the files it read. */
function countingFileSystem(): CatalogReadFileSystem & {
  mostOpen: () => number;
  reads: string[];
} {
  let open = 0;
  let most = 0;
  const reads: string[] = [];
  const counted =
    <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      most = Math.max(most, ++open);
      try {
        return await call(...args);
      } finally {
        open--;
      }
    };
  return {
    stat: counted((path: string) => nodeFileSystem.stat(path)),
    describe: counted((path: string) => nodeFileSystem.describe(path)),
    readdir: counted((path: string) => nodeFileSystem.readdir(path)),
    readText: counted((path: string) => {
      reads.push(path);
      return nodeFileSystem.readText(path);
    }),
    mostOpen: () => most,
    reads,
  };
}

/** Sets a file's modified time a minute back, so its stamp is old enough to trust. */
async function age(path: string): Promise<void> {
  const minuteAgo = new Date(Date.now() - 60_000);
  await utimes(path, minuteAgo, minuteAgo);
}

describe("readNestInParallel", () => {
  test("gives the scan's entries and findings, in the same order", async () => {
    await withNest(async (root) => {
      await writeParityNest(root);
      const scanned = await scanNestForCatalog(root);
      const parallel = await readNestInParallel(root);

      expect(parallel).toEqual(scanned);
      const paths = parallel.entries.map((entry) => entry.path);
      expect(paths).toContain("repo/.git");
      expect(paths).toContain("worktree/.git");
      expect(paths.some((path) => path.includes(".nido") || path.startsWith("repo/.git/"))).toBe(
        false,
      );
      expect(parallel.findings.map((finding) => finding.code)).toEqual([
        "invalid-page-metadata",
        "invalid-page-metadata",
        "identity-conflict",
      ]);
    });
  });

  test("gives the scan's entries and findings when it reads Page heads through a cache", async () => {
    await withNest(async (root) => {
      await writeParityNest(root);
      const scanned = await scanNestForCatalog(root);
      const headCache = createPageHeadCache();

      expect(await readNestInParallel(root, nodeFileSystem, headCache)).toEqual(scanned);
      expect(await readNestInParallel(root, nodeFileSystem, headCache)).toEqual(scanned);
    });
  });

  test("reads a Page whose frontmatter runs past 64 KiB whole, as the scan does", async () => {
    await withNest(async (root) => {
      const id = createId();
      const long = createNidoPageDocument(id, "# Long\n").replace(
        "---\n",
        `---\nnotes: ${"x".repeat(70 * 1024)}\n`,
      );
      await write(root, "long.md", long);

      const parallel = await readNestInParallel(root, nodeFileSystem, createPageHeadCache());
      expect(parallel).toEqual(await scanNestForCatalog(root));
      expect(parallel.entries.find((entry) => entry.path === "long.md")?.id).toBe(id);
      expect(parallel.findings).toEqual([]);
    });
  });

  test("reads again only the Pages whose stamp changed or isn't old enough to trust", async () => {
    await withNest(async (root) => {
      await write(root, "Plans/page.md", createNidoPageDocument(createId(), "# Plans\n"));
      await write(root, "old.md", createNidoPageDocument(createId(), "# Old\n"));
      await write(root, "young.md", createNidoPageDocument(createId(), "# Young\n"));
      await age(join(root, "Plans/page.md"));
      await age(join(root, "old.md"));
      const headCache = createPageHeadCache();
      await readNestInParallel(root, nodeFileSystem, headCache);

      const fs = countingFileSystem();
      const parallel = await readNestInParallel(root, fs, headCache);
      expect(fs.reads.filter((path) => path.endsWith(".md"))).toEqual([join(root, "young.md")]);
      expect(parallel).toEqual(await scanNestForCatalog(root));
    });
  });

  test("keeps every file system call under one limit", async () => {
    await withNest(async (root) => {
      await writeParityNest(root);
      const fs = countingFileSystem();
      await readNestInParallel(root, fs);
      expect(fs.mostOpen()).toBeGreaterThan(1);
      expect(fs.mostOpen()).toBeLessThanOrEqual(64);
    });
  });

  test("agrees with the scan on folders and a page that can't be read", async () => {
    await withNest(async (root) => {
      await writeParityNest(root);
      const file = join(root, "notes/kept.md");
      for (const folder of ["Plans", "wide", "repo"]) {
        for (const mode of UNREADABLE_MODES) {
          const fs = withUnreadable({ folder: join(root, folder), mode, file });
          const scanned = await scanNestForCatalog(root, fs);
          expect(await readNestInParallel(root, fs)).toEqual(scanned);
          expect(await readNestInParallel(root, fs, createPageHeadCache())).toEqual(scanned);
          expect(scanned.unreadable).toEqual([folder]);
          expect(
            scanned.findings.filter((finding) => finding.path === "notes/kept.md"),
          ).toMatchObject([{ code: "invalid-page-metadata" }]);
        }
      }
    });
  });

  test("refuses a folder with no .nido, as the scan does", async () => {
    await withNest(async (root) => {
      await rm(join(root, ".nido"), { recursive: true });
      const refusal = "Cataloging requires a directory-backed Nest .nido";
      await expect(scanNestForCatalog(root)).rejects.toThrow(refusal);
      await expect(readNestInParallel(root)).rejects.toThrow(refusal);
    });
  });
});
