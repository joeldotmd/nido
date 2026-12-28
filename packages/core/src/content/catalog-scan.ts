import { basename, extname, join, relative, sep } from "node:path";
import {
  duplicatePageIdText,
  recordKindChangedText,
  severalRecordsText,
} from "./catalog-finding-text.js";
import { isPermissionError } from "../filesystem/file-errors.js";
import {
  nodeFileSystem,
  type FileSystem,
  type FileSystemDetails,
} from "../filesystem/filesystem.js";
import { isGitName, isNidoName, isNidoTempName } from "../filesystem/nest-exclusions.js";
import { invalidPageMetadataMessage, readNidoPageMetadata } from "./page-metadata.js";
import type { CatalogStateFileSystem } from "./catalog-state.js";
import { loadIdentityRecords, recordEntryKind } from "./item-identity-records.js";
import type {
  ItemIdentityRecord,
  CatalogEntry,
  CatalogEntryKind,
  CatalogFinding,
} from "./catalog-types.js";

export type CatalogScanFileSystem = CatalogStateFileSystem & Pick<Partial<FileSystem>, "describe">;

export type CatalogReadFileSystem = Pick<FileSystem, "stat" | "readdir" | "readText"> &
  Pick<Partial<FileSystem>, "describe">;

export type CatalogScanResult = {
  entries: CatalogEntry[];
  findings: CatalogFinding[];
  /**
   * Nest-relative paths in scan order for folders the scan couldn't list or whose `page.md`
   * it couldn't inspect. Such pages appear as plain folders, and items omitted from `entries`
   * may still be there.
   */
  unreadable: string[];
};

function relativePath(root: string, path: string): string {
  const value = relative(root, path).split(sep).join("/");
  return value.length === 0 ? "." : value;
}

async function describe(
  fs: CatalogReadFileSystem,
  path: string,
): Promise<FileSystemDetails | null> {
  if (fs.describe) return fs.describe(path);
  const stat = await fs.stat(path);
  return stat ? { ...stat } : null;
}

function revision(details: FileSystemDetails | null): string | undefined {
  if (!details || details.kind !== "file") return undefined;
  if (!details.size && !details.mtimeNs) return undefined;
  return `${details.size ?? ""}:${details.mtimeNs ?? ""}`;
}

/** The catalog kind of the file at `path`: a reference, a Page or a plain file. */
export function entryKindForFile(path: string): CatalogEntryKind {
  if (path.toLowerCase().endsWith(".nido-ref")) return "reference";
  if (extname(path).toLowerCase() === ".md") return "page";
  return "file";
}

/**
 * Report metadata issues against the Nest-relative path even though the read uses the file path.
 */
export type PageIdReader = (
  fs: CatalogReadFileSystem,
  pagePath: string,
  details: FileSystemDetails,
  nestPath: string,
  findings: CatalogFinding[],
) => Promise<string | undefined>;

/** The scan's way: reads the whole Page file and parses its frontmatter. */
export const readWholePageId: PageIdReader = async (fs, pagePath, _details, nestPath, findings) => {
  try {
    return readNidoPageMetadata(await fs.readText(pagePath))?.id;
  } catch (error) {
    findings.push({
      code: "invalid-page-metadata",
      path: nestPath,
      message: invalidPageMetadataMessage(error, nestPath),
    });
    return undefined;
  }
};

/**
 * Match active records by path and kind. Report mismatched kinds separately and skip kinds outside
 * the catalog.
 */
function associateRecordedIdentity(
  entries: CatalogEntry[],
  records: ItemIdentityRecord[],
  findings: CatalogFinding[],
  unreadable: readonly string[],
): void {
  const byPathAndKind = new Map<string, ItemIdentityRecord[]>();
  for (const record of records) {
    if (record.status !== "active") continue;
    const key = JSON.stringify([record.path, record.kind]);
    byPathAndKind.set(key, [...(byPathAndKind.get(key) ?? []), record]);
  }

  for (const pathRecords of byPathAndKind.values()) {
    const path = pathRecords[0]!.path;
    if (pathRecords.length > 1) {
      findings.push({
        code: "invalid-content-identity",
        path,
        message: severalRecordsText(
          path,
          pathRecords.map((record) => record.id),
        ),
      });
      continue;
    }
    const record = pathRecords[0]!;
    const expectedKind = recordEntryKind(record.kind);
    if (!expectedKind) continue;
    const entry = entries.find((candidate) => candidate.path === path);
    if (!entry) continue;
    if (entry.kind !== expectedKind) {
      // An unreadable page can look like a plain folder even when its record has the right
      // kind.
      if (unreadable.includes(path)) continue;
      findings.push({
        code: "invalid-content-identity",
        id: record.id,
        path,
        message: recordKindChangedText(path, record.kind, entry.kind),
      });
      continue;
    }
    entry.id = record.id;
  }
}

function findDuplicatePageIds(entries: CatalogEntry[], findings: CatalogFinding[]): void {
  const pathsById = new Map<string, string[]>();
  for (const entry of entries) {
    if (entry.kind !== "page" || !entry.id) continue;
    const paths = pathsById.get(entry.id) ?? [];
    paths.push(entry.path);
    pathsById.set(entry.id, paths);
  }
  for (const [id, paths] of pathsById) {
    if (paths.length < 2) continue;
    findings.push({
      code: "identity-conflict",
      id,
      message: duplicatePageIdText(paths, id),
    });
  }
}

/** An entry of the catalog, and whether a read of the Nest goes inside it. */
export type FoundCatalogEntry = { entry: CatalogEntry; readInside: boolean };

/**
 * If permission is denied, record the path in `unreadable` and return `null`. A failed read of
 * the Nest root still throws.
 */
async function ifReadable<T>(
  path: string,
  unreadable: string[],
  read: () => Promise<T>,
): Promise<{ value: T } | null> {
  try {
    return { value: await read() };
  } catch (error) {
    if (path === "." || !isPermissionError(error)) throw error;
    unreadable.push(path);
    return null;
  }
}

/**
 * Returns null for missing or uncataloged entries. Alternate Page readers must match
 * `readWholePageId` on IDs and findings.
 */
export async function catalogEntryAt(
  nestRoot: string,
  path: string,
  fs: CatalogReadFileSystem,
  findings: CatalogFinding[],
  unreadable: string[],
  readPageId: PageIdReader = readWholePageId,
): Promise<FoundCatalogEntry | null> {
  const rel = relativePath(nestRoot, path);
  const details = (await ifReadable(rel, unreadable, () => describe(fs, path)))?.value;
  if (!details) return null;

  if (details.kind === "symlink") {
    return {
      entry: {
        path: rel,
        kind: "symlink",
        status: "present",
        objectKey: details.objectKey,
      },
      readInside: false,
    };
  }
  if (details.kind === "file") {
    const kind = entryKindForFile(path);
    const id = kind === "page" ? await readPageId(fs, path, details, rel, findings) : undefined;
    return {
      entry: {
        path: rel,
        kind,
        status: "present",
        id,
        objectKey: details.objectKey,
        revision: revision(details),
      },
      readInside: false,
    };
  }
  if (details.kind !== "directory") return null;
  // A repository's `.git` is recorded as the mark of a repository, and nothing inside it is.
  if (rel !== "." && isGitName(basename(path))) {
    return {
      entry: {
        path: rel,
        kind: "container",
        status: "present",
        objectKey: details.objectKey,
      },
      readInside: false,
    };
  }

  const pagePath = join(path, "page.md");
  const page = await ifReadable(rel, unreadable, () => describe(fs, pagePath));
  const pageDetails = page?.value ?? null;
  const isPage = pageDetails?.kind === "file";
  const entry: CatalogEntry = {
    path: rel,
    kind: isPage ? "page" : "container",
    status: "present",
    id:
      pageDetails && isPage
        ? await readPageId(fs, pagePath, pageDetails, relativePath(nestRoot, pagePath), findings)
        : undefined,
    objectKey: details.objectKey,
    revision: isPage ? revision(pageDetails) : undefined,
  };
  return { entry, readInside: page !== null };
}

/**
 * The names in `folder` a read of the Nest visits: not `.nido`, Nido's temp files, nor a Page
 * folder's own `page.md`.
 * If permissions block the listing, record the folder in `unreadable` and return no names.
 */
export async function namesToRead(
  nestRoot: string,
  folder: CatalogEntry,
  fs: CatalogReadFileSystem,
  unreadable: string[],
): Promise<string[]> {
  const names = await ifReadable(folder.path, unreadable, () =>
    fs.readdir(join(nestRoot, folder.path)),
  );
  return (names?.value ?? []).filter(
    (name) =>
      !isNidoName(name) && !isNidoTempName(name) && !(folder.kind === "page" && name === "page.md"),
  );
}

/** Refuses a Nest root that isn't a folder, or has no `.nido` folder. */
export async function checkCatalogRoot(nestRoot: string, fs: CatalogReadFileSystem): Promise<void> {
  const rootStat = await fs.stat(nestRoot);
  if (!rootStat || rootStat.kind !== "directory") {
    throw new Error(`Nest root must be an existing directory: "${nestRoot}"`);
  }
  const nidoStat = await fs.stat(join(nestRoot, ".nido"));
  if (!nidoStat || nidoStat.kind !== "directory") {
    throw new Error(`Cataloging requires a directory-backed Nest .nido: "${nestRoot}"`);
  }
}

/**
 * Pass entries and findings in the order a depth-first read over sorted names visits them. This
 * applies the ID records and reports duplicate Page IDs.
 */
export async function finishCatalogScan(
  nestRoot: string,
  entries: CatalogEntry[],
  findings: CatalogFinding[],
  unreadable: string[],
  fs: CatalogReadFileSystem,
): Promise<CatalogScanResult> {
  // A Page's record wins over its frontmatter ID, so the records are applied after the read.
  associateRecordedIdentity(entries, await loadIdentityRecords(nestRoot, fs), findings, unreadable);
  findDuplicatePageIds(entries, findings);

  for (const finding of findings) {
    if (finding.path?.startsWith(nestRoot)) {
      finding.path = relativePath(nestRoot, finding.path);
    }
  }

  return {
    entries: entries.sort((a, b) => a.path.localeCompare(b.path)),
    findings,
    unreadable,
  };
}

export async function scanNestForCatalog(
  nestRoot: string,
  fs: CatalogScanFileSystem = nodeFileSystem,
): Promise<CatalogScanResult> {
  const entries: CatalogEntry[] = [];
  const findings: CatalogFinding[] = [];
  const unreadable: string[] = [];

  async function visit(path: string): Promise<void> {
    const found = await catalogEntryAt(nestRoot, path, fs, findings, unreadable);
    if (!found) return;
    entries.push(found.entry);
    if (!found.readInside) return;
    const names = await namesToRead(nestRoot, found.entry, fs, unreadable);
    for (const name of names.sort()) {
      await visit(join(path, name));
    }
  }

  await checkCatalogRoot(nestRoot, fs);
  await visit(nestRoot);
  return finishCatalogScan(nestRoot, entries, findings, unreadable, fs);
}
