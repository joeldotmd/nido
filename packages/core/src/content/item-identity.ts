import { join, resolve } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { createId } from "../utils/id.js";
import { isInternal } from "./catalog-items.js";
import { acquireCatalogLock, acquireItemIdLock, CatalogBusyError } from "./catalog-state.js";
import type { ItemIdentityKind, ItemIdentityRecord } from "./catalog-types.js";
import type { EnsuredItemId } from "./content-contract.js";
import { identifyNonPageContent } from "./content-identity.js";
import { hasGitMarker, repositoryRootBelowNest } from "./git-repository.js";
import type { IdMap } from "./id-map.js";
import { inspectContent, resolveContentPath } from "./inspect.js";
import {
  activeRecordsFor,
  isIdTaken,
  loadIdentityRecords,
  removeItemIdentityRecord,
  saveItemIdentityRecord,
} from "./item-identity-records.js";
import { writeMarkdownId } from "./markdown-id-write.js";
import { readPageHead } from "./page-head-cache.js";
import { ItemIdentityError, type PageNode } from "./types.js";

export type EnsureItemIdFileSystem = FileSystem &
  Required<
    Pick<
      FileSystem,
      "describe" | "readBytes" | "chmod" | "chown" | "syncFile" | "writeTextExclusive"
    >
  >;

export type EnsureItemIdOptions = {
  fs?: EnsureItemIdFileSystem;
  /** The Nest's ID owners. With it, a copy whose ID another path owns gets a new ID. */
  idMap?: IdMap;
  /** Makes each new ID; the demo answers use it so their IDs stay the same between runs. */
  idFactory?: () => string;
  /** Move the recorded ID into the page's frontmatter if it has no ID and is safe to edit. */
  moveIntoFile?: boolean;
};

type Context = {
  root: string;
  fs: EnsureItemIdFileSystem;
  createId: () => string;
  /** Whether another path owns `id`. */
  isCopy: (id: string, path: string) => boolean;
  moveIntoFile: boolean;
};

/**
 * Saves `record` under the catalog lock, replacing the record for `replaces`. If another call gave
 * the path an ID first, that ID wins. An ID another path's record already has is swapped for a new
 * one. Returns the path's ID.
 */
async function saveRecord(
  { root, fs, createId }: Context,
  record: ItemIdentityRecord,
  replaces?: string,
): Promise<string> {
  const release = await acquireCatalogLock(root, fs);
  try {
    const records = await loadIdentityRecords(root, fs);
    const existing = activeRecordsFor(records, record.path, record.kind).find(
      (other) => other.id !== replaces,
    );
    if (existing) return existing.id;
    const taken = isIdTaken(records, record.id, record.path);
    const saved = taken ? { ...record, id: createId() } : record;
    await saveItemIdentityRecord(root, saved, fs);
    if (replaces) await removeItemIdentityRecord(root, replaces, fs);
    return saved.id;
  } finally {
    await release();
  }
}

async function activeRecord(
  { root, fs }: Context,
  path: string,
  kind: ItemIdentityKind,
): Promise<ItemIdentityRecord | undefined> {
  return activeRecordsFor(await loadIdentityRecords(root, fs), path, kind)[0];
}

/** A record-kept ID for anything but Markdown, files and folders. */
async function recordedId(
  context: Context,
  path: string,
  kind: ItemIdentityKind,
): Promise<EnsuredItemId> {
  const current = await activeRecord(context, path, kind);
  if (current && !context.isCopy(current.id, path)) {
    return { id: current.id, created: false, store: "records" };
  }
  const record: ItemIdentityRecord = {
    schema: "nido.item-identity.v1",
    id: context.createId(),
    kind,
    path,
    status: "active",
  };
  const id = await saveRecord(context, record, current?.id);
  return { id, created: true, store: "records" };
}

/**
 * Prefer the recorded ID, then the ID in frontmatter. Assign a new ID if
 * neither is available. Keep IDs in records for pages in Git repositories
 * below the Nest root and for pages we can't safely edit.
 * With `moveIntoFile`, reuse the recorded ID when the page becomes editable
 * outside a repository and still has no ID in its frontmatter.
 */
async function markdownId(context: Context, page: PageNode): Promise<EnsuredItemId> {
  const { root, fs, isCopy, createId } = context;
  const current = await activeRecord(context, page.path, "page");
  const recorded = current && !isCopy(current.id, page.path) ? current.id : null;
  if (recorded !== null && !context.moveIntoFile) {
    return { id: recorded, created: false, store: "records" };
  }

  const filePath = join(root, page.pagePath);
  const details = await fs.describe(filePath);
  if (details?.kind !== "file") {
    throw new ItemIdentityError("item-changed", `The page file is gone: "${page.pagePath}"`);
  }
  const { id: frontmatterId } = await readPageHead(filePath, details, fs);
  const ownId = frontmatterId && !isCopy(frontmatterId, page.path) ? frontmatterId : null;
  // A Page folder that is itself a repository holds its `page.md` too.
  const leaveFile =
    page.repository !== undefined || (await repositoryRootBelowNest(root, page.path, fs)) !== null;

  if (recorded !== null) {
    const moved =
      !leaveFile &&
      !frontmatterId &&
      (await moveRecordedId(context, page.path, filePath, recorded));
    return { id: recorded, created: false, store: moved ? "frontmatter" : "records" };
  }
  if (!current && ownId && !leaveFile) {
    return { id: ownId, created: false, store: "frontmatter" };
  }
  if (!current && !ownId && !leaveFile) {
    const written = await writeNewMarkdownId(context, page.path, filePath);
    if (written) return written;
  }
  // A record wins over the frontmatter. A repository's own frontmatter ID is recorded as it is.
  const record: ItemIdentityRecord = {
    schema: "nido.item-identity.v1",
    id: (!current && ownId) || createId(),
    kind: "page",
    path: page.path,
    status: "active",
  };
  const id = await saveRecord(context, record, current?.id);
  return { id, created: id !== ownId, store: "records" };
}

/**
 * Read the frontmatter again under the lock. Another caller may have written this Page’s ID
 * while we waited. Return null if the ID needs to go in a separate record.
 */
async function writeNewMarkdownId(
  { root, fs, isCopy, createId }: Context,
  path: string,
  filePath: string,
): Promise<EnsuredItemId | null> {
  const release = await acquireItemIdLock(root, path, fs);
  try {
    const details = await fs.describe(filePath);
    if (details?.kind !== "file") {
      throw new ItemIdentityError("item-changed", `The page file is gone: "${path}"`);
    }
    const { id: written } = await readPageHead(filePath, details, fs);
    if (written && !isCopy(written, path)) {
      return { id: written, created: false, store: "frontmatter" };
    }
    const id = createId();
    return (await writeMarkdownId(fs, filePath, id))
      ? { id, created: true, store: "frontmatter" }
      : null;
  } finally {
    await release();
  }
}

/**
 * Write the recorded ID into the file before removing the record. Otherwise
 * the old path could still claim the ID after a move outside Nido.
 * If the file already has an ID or the write fails, keep the record.
 */
async function moveRecordedId(
  { root, fs }: Context,
  path: string,
  filePath: string,
  id: string,
): Promise<boolean> {
  const releaseItem = await acquireItemIdLock(root, path, fs);
  try {
    const details = await fs.describe(filePath);
    if (details?.kind !== "file") {
      throw new ItemIdentityError("item-changed", `The page file is gone: "${path}"`);
    }
    if ((await readPageHead(filePath, details, fs)).id) return false;
    if (!(await writeMarkdownId(fs, filePath, id))) return false;
  } finally {
    await releaseItem();
  }
  const releaseCatalog = await acquireCatalogLock(root, fs);
  try {
    await removeItemIdentityRecord(root, id, fs);
  } finally {
    await releaseCatalog();
  }
  return true;
}

/**
 * Use on open only. Listing must never assign IDs. Keep IDs in editable Markdown frontmatter when
 * safe, otherwise in records. Protected paths raise `not-identifiable` and paths outside the Nest
 * raise `outside-root`.
 */
export async function ensureItemId(
  nestRoot: string,
  path: string,
  options: EnsureItemIdOptions = {},
): Promise<EnsuredItemId> {
  const fs = options.fs ?? nodeFileSystem;
  const root = resolve(nestRoot);
  const { relativePath } = resolveContentPath(root, path);
  if (relativePath === "." || isInternal(relativePath)) {
    throw new ItemIdentityError("not-identifiable", `Unable to give this item an ID: "${path}"`);
  }
  const context: Context = {
    root,
    fs,
    createId: options.idFactory ?? createId,
    isCopy: (id, itemPath) => {
      const owner = options.idMap?.get(id);
      return owner !== undefined && owner !== itemPath;
    },
    moveIntoFile: options.moveIntoFile ?? false,
  };

  try {
    const isRepositoryRoot = (absolutePath: string) => hasGitMarker(absolutePath, fs);
    const entry = await inspectContent(root, relativePath, { fs, isRepositoryRoot });
    if ("kind" in entry && entry.kind === "page") return await markdownId(context, entry);
    if ("kind" in entry && (entry.kind === "file" || entry.kind === "container")) {
      const { record, reused } = await identifyNonPageContent(root, entry.path, {
        fs,
        idFactory: context.createId,
      });
      return { id: record.id, created: !reused, store: "records" };
    }
    const kind = "kind" in entry ? entry.kind : entry.entryKind;
    // A broken reference keeps the kind it has when it's fixed.
    return await recordedId(context, entry.path, kind === "invalid-reference" ? "reference" : kind);
  } catch (error) {
    if (error instanceof CatalogBusyError) {
      // Core's busy message names the Nest's absolute path, which callers may pass on.
      throw new ItemIdentityError("catalog-busy", "The catalog is busy; try again.");
    }
    throw error;
  }
}
