import { extname, join } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { createId } from "../utils/id.js";
import { resolveSafeContentPath } from "./mutation-safety.js";
import { acquireCatalogLock, type CatalogStateFileSystem } from "./catalog-state.js";
import type { ItemIdentityRecord } from "./catalog-types.js";
import {
  activeRecordsFor,
  isIdTaken,
  loadIdentityRecords,
  saveItemIdentityRecord,
} from "./item-identity-records.js";

export type ContentIdentityOptions = {
  fs?: CatalogStateFileSystem & Pick<Partial<FileSystem>, "describe">;
  idFactory?: () => string;
};

export async function identifyNonPageContent(
  nestRoot: string,
  inputPath: string,
  options: ContentIdentityOptions = {},
): Promise<{ record: ItemIdentityRecord; reused: boolean }> {
  const fs = options.fs ?? nodeFileSystem;
  const resolved = await resolveSafeContentPath(fs, nestRoot, inputPath);
  const stat = await fs.stat(resolved.absolutePath);
  if (!stat || (stat.kind !== "file" && stat.kind !== "directory")) {
    throw new Error(
      `Only regular files and Containers can receive non-Page identity: "${inputPath}"`,
    );
  }

  if (stat.kind === "file" && extname(resolved.absolutePath).toLowerCase() === ".md") {
    throw new Error(`Markdown is a Page and keeps its ID in its frontmatter: "${inputPath}"`);
  }
  if (stat.kind === "directory") {
    const pageStat = await fs.stat(join(resolved.absolutePath, "page.md"));
    if (pageStat) {
      throw new Error(`Page containers carry identity in page.md: "${inputPath}"`);
    }
  }

  // Lock to prevent duplicate records. Lookups see the record immediately, but the catalog waits
  // for refresh.
  const release = await acquireCatalogLock(nestRoot, fs);
  try {
    const records = await loadIdentityRecords(nestRoot, fs);
    const kind = stat.kind === "file" ? "file" : "container";
    const samePath = activeRecordsFor(records, resolved.relativePath, kind);
    if (samePath.length > 1) {
      throw new Error(`Multiple non-Page identity records target "${resolved.relativePath}"`);
    }
    if (samePath[0]) return { record: samePath[0], reused: true };

    const newId = options.idFactory ?? createId;
    const id = newId();
    const record: ItemIdentityRecord = {
      schema: "nido.item-identity.v1",
      // An ID another path's record has is swapped for a new one.
      id: isIdTaken(records, id, resolved.relativePath) ? newId() : id,
      kind,
      path: resolved.relativePath,
      status: "active",
    };
    await saveItemIdentityRecord(nestRoot, record, fs);
    return { record, reused: false };
  } finally {
    await release();
  }
}

export async function readNonPageContentIdentity(
  nestRoot: string,
  inputPath: string,
  options: ContentIdentityOptions = {},
): Promise<ItemIdentityRecord | null> {
  const fs = options.fs ?? nodeFileSystem;
  const resolved = resolvePathWithinRoot(nestRoot, inputPath);
  const records = await loadIdentityRecords(nestRoot, fs);
  return (
    records.find(
      (record) =>
        record.status === "active" &&
        record.path === resolved.relativePath &&
        (record.kind === "file" || record.kind === "container"),
    ) ?? null
  );
}
