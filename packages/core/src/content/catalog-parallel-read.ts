import { join } from "node:path";
import { isPermissionError } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import {
  catalogEntryAt,
  checkCatalogRoot,
  finishCatalogScan,
  namesToRead,
  readWholePageId,
  type CatalogReadFileSystem,
  type CatalogScanResult,
  type PageIdReader,
} from "./catalog-scan.js";
import type { CatalogEntry, CatalogFinding } from "./catalog-types.js";
import { readPageHead, type PageHeadCache } from "./page-head-cache.js";

/** The most file system calls the parallel read has open at once, so a wide folder can't open thousands. */
const READ_CONCURRENCY = 64;

/** Runs each call it's given, at most `size` at a time, in the order they were given. */
export function limiter(size: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(call: () => Promise<T>): Promise<T> => {
    // A finished call hands its place straight to the next one waiting.
    if (active < size) active++;
    else await new Promise<void>((start) => waiting.push(start));
    try {
      return await call();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

/** `fs` with one shared limit on the calls the parallel read makes. */
function limitedFileSystem(fs: CatalogReadFileSystem, size: number): CatalogReadFileSystem {
  const run = limiter(size);
  const describe = fs.describe?.bind(fs);
  return {
    stat: (path) => run(() => fs.stat(path)),
    readdir: (path) => run(() => fs.readdir(path)),
    readText: (path) => run(() => fs.readText(path)),
    ...(describe && { describe: (path: string) => run(() => describe(path)) }),
  };
}

/**
 * Reuse only trusted, unchanged heads. Reading small Pages whole is about twice as fast as
 * streaming. For malformed metadata or frontmatter beyond 64 KiB, defer to the scan for consistent
 * IDs and findings.
 * Unreadable pages also go to the scan's reader so both readers report the same finding.
 */
function headPageId(cache: PageHeadCache | undefined): PageIdReader {
  return async (fs, pagePath, details, nestPath, findings) => {
    const head = await readPageHead(
      pagePath,
      details,
      { readText: (path) => fs.readText(path) },
      cache,
    ).catch((error: unknown) => {
      if (isPermissionError(error)) return null;
      throw error;
    });
    if (!head || head.issue) return readWholePageId(fs, pagePath, details, nestPath, findings);
    return head.id ?? undefined;
  };
}

/**
 * Compare path segments in code unit order to match the depth-first scan. This puts `a/b` before
 * `a-b`.
 */
function scanOrder(a: string, b: string): number {
  if (a === b) return 0;
  if (a === ".") return -1;
  if (b === ".") return 1;
  const left = a.split("/");
  const right = b.split("/");
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i]! < right[i]! ? -1 : 1;
  }
  return left.length - right.length;
}

type Visited = { entry: CatalogEntry; findings: CatalogFinding[] };

/**
 * The same entries and findings as `scanNestForCatalog`, read faster: many folders at a time, with
 * one limit for every file system call. Never writes.
 */
export async function readNestInParallel(
  nestRoot: string,
  fs: CatalogReadFileSystem = nodeFileSystem,
  headCache?: PageHeadCache,
): Promise<CatalogScanResult> {
  await checkCatalogRoot(nestRoot, fs);
  const limited = limitedFileSystem(fs, READ_CONCURRENCY);
  const readPageId = headPageId(headCache);
  const visited: Visited[] = [];
  const unreadable: string[] = [];
  const visit = async (path: string) => {
    const findings: CatalogFinding[] = [];
    const found = await catalogEntryAt(nestRoot, path, limited, findings, unreadable, readPageId);
    if (found) visited.push({ entry: found.entry, findings });
    return found;
  };

  const top = await visit(nestRoot);
  let folders = top?.readInside ? [{ path: nestRoot, entry: top.entry }] : [];
  while (folders.length > 0) {
    const next: typeof folders = [];
    await Promise.all(
      folders.map(async (folder) => {
        const names = await namesToRead(nestRoot, folder.entry, limited, unreadable);
        await Promise.all(
          names.map(async (name) => {
            const path = join(folder.path, name);
            const found = await visit(path);
            if (found?.readInside) next.push({ path, entry: found.entry });
          }),
        );
      }),
    );
    folders = next;
  }

  // In the scan's order, so the findings and the paths they list come out the same.
  visited.sort((a, b) => scanOrder(a.entry.path, b.entry.path));
  return finishCatalogScan(
    nestRoot,
    visited.map(({ entry }) => entry),
    visited.flatMap(({ findings }) => findings),
    unreadable.sort(scanOrder),
    fs,
  );
}
