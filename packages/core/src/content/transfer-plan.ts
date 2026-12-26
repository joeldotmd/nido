import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { isGitPath } from "../filesystem/nest-exclusions.js";
import { resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { createId } from "../utils/id.js";
import { planContentImport } from "./adoption.js";
import { assertWritable, hashFile, requireTransferFs } from "./transfer-filesystem.js";
import { resolveSafeContentMutationTarget } from "./mutation-safety.js";
import { planMoveLinks, type MoveLinkPlan } from "./move-links.js";
import { planCopiedPages, type TitleNumber } from "./copied-pages.js";
import type { CatalogStateFileSystem } from "./catalog-state.js";
import { loadIdentityRecords } from "./item-identity-records.js";
import { entryKindForFile } from "./catalog-scan.js";
import type { CatalogEntryKind, ItemIdentityRecord } from "./catalog-types.js";
import { findNestStateRoot, isPathInside } from "./transfer-path.js";
import { freeCopyName, UploadError } from "./upload-names.js";
import {
  MissingTransferSource,
  scanTransferSnapshot,
  snapshotsEqual,
} from "./transfer-snapshot.js";
import {
  TransferredRecordKindSchema,
  type ContentTransferConflict,
  type ContentTransferConflictCode,
  type ContentTransferOperation,
  type ContentTransferPlan,
  type ContentTransferPlanOptions,
  type ContentTransferSnapshot,
  type ContentIdentityMigration,
  type CopiedPage,
  type TransferFileSystem,
  type TransferredRecordKind,
} from "./transfer-types.js";

export type TransferredRecord = ItemIdentityRecord & { kind: TransferredRecordKind };

/** Whether a transfer carries `record`'s item, as it does files, folders, Pages and references. */
export function isTransferredRecord(record: ItemIdentityRecord): record is TransferredRecord {
  return TransferredRecordKindSchema.safeParse(record.kind).success;
}

/**
 * The records a transfer carries. A check of whether an ID is taken needs every record instead:
 * all kinds share `.nido/content/<id>.json`.
 */
export async function loadTransferredRecords(
  nestRoot: string,
  fs: CatalogStateFileSystem,
): Promise<TransferredRecord[]> {
  return (await loadIdentityRecords(nestRoot, fs)).filter(isTransferredRecord);
}

export function transferConflict(
  code: ContentTransferConflictCode,
  message: string,
  path: string,
  reason?: ContentTransferConflict["reason"],
): ContentTransferConflict {
  return reason ? { code, message, path, reason } : { code, message, path };
}

function domainRelative(root: string, absolute: string): string {
  const value = relative(resolve(root), resolve(absolute)).split(sep).join("/");
  return value === "" ? "." : value;
}

function isDomainPathWithin(rootPath: string, candidatePath: string): boolean {
  return rootPath === "."
    ? candidatePath !== ""
    : candidatePath === rootPath || candidatePath.startsWith(`${rootPath}/`);
}

function relativeDomainPath(rootPath: string, candidatePath: string): string {
  if (rootPath === ".") return candidatePath;
  if (candidatePath === rootPath) return ".";
  return candidatePath.slice(rootPath.length + 1);
}

function joinDomainPath(rootPath: string, childPath: string): string {
  if (childPath === ".") return rootPath;
  return rootPath === "." ? childPath : posix.join(rootPath, childPath);
}

/**
 * The catalog kind of the snapshot's entry at `path`, by the scan's rule: a folder holding a
 * `page.md` is a Page, and a file's name says what it is. `nestPath` is the entry's Nest path, which
 * names a file moved on its own, whose snapshot path is `.`.
 */
function snapshotKind(
  snapshot: NonNullable<ContentTransferPlan["snapshot"]>,
  path: string,
  nestPath: string,
): CatalogEntryKind | undefined {
  const entry = snapshot.entries.find((candidate) => candidate.path === path);
  if (entry?.kind === "file") return entryKindForFile(nestPath);
  if (entry?.kind !== "directory") return undefined;
  const pagePath = joinDomainPath(path, "page.md");
  const isPage = snapshot.entries.some(
    (candidate) => candidate.path === pagePath && candidate.kind === "file",
  );
  return isPage ? "page" : "container";
}

async function planIdentityMigrations(
  operation: ContentTransferOperation,
  fs: TransferFileSystem,
  idFactory: () => string,
  sourceNestRootPath: string | null,
  targetNestRootPath: string | null,
  sourceAbsolute: string,
  targetAbsolute: string,
  snapshot: NonNullable<ContentTransferPlan["snapshot"]>,
  conflicts: ContentTransferConflict[],
  replacesTarget: boolean,
): Promise<ContentIdentityMigration[]> {
  if (!sourceNestRootPath || !targetNestRootPath) return [];

  const stateFs: CatalogStateFileSystem = fs;
  const sourcePath = domainRelative(sourceNestRootPath, sourceAbsolute);
  const targetPath = domainRelative(targetNestRootPath, targetAbsolute);
  const sourceRecords = await loadTransferredRecords(sourceNestRootPath, stateFs);
  const movingRecords = sourceRecords.filter(
    (record) => record.status === "active" && isDomainPathWithin(sourcePath, record.path),
  );
  if (movingRecords.length === 0) return [];
  const seenIds = new Set<string>();
  const seenPaths = new Set<string>();
  const migrations: ContentIdentityMigration[] = [];
  for (const sourceRecord of movingRecords) {
    if (seenIds.has(sourceRecord.id) || seenPaths.has(sourceRecord.path)) {
      conflicts.push(
        transferConflict(
          "source-identity-conflict",
          `Duplicate ID record in moved subtree at "${sourceRecord.path}"`,
          sourceRecord.path,
        ),
      );
      continue;
    }
    seenIds.add(sourceRecord.id);
    seenPaths.add(sourceRecord.path);

    const snapshotPath = relativeDomainPath(sourcePath, sourceRecord.path);
    if (snapshotKind(snapshot, snapshotPath, sourceRecord.path) !== sourceRecord.kind) {
      conflicts.push(
        transferConflict(
          "source-identity-conflict",
          `ID record does not match moved filesystem content at "${sourceRecord.path}"`,
          sourceRecord.path,
        ),
      );
      continue;
    }

    migrations.push({
      id: sourceRecord.id,
      targetId: operation === "copy" ? idFactory() : sourceRecord.id,
      kind: sourceRecord.kind,
      sourceNestRootPath,
      sourcePath: sourceRecord.path,
      targetNestRootPath,
      targetPath: joinDomainPath(targetPath, snapshotPath),
    });
  }

  if (conflicts.length > 0) return [];
  // Every kind, for the ID: they all share `.nido/content/<id>.json`.
  const targetRecords = await loadIdentityRecords(targetNestRootPath, stateFs);
  const sameNest = resolve(sourceNestRootPath) === resolve(targetNestRootPath);
  const replaced = replacesTarget ? targetPath : null;
  const sourceById = new Map(migrations.map((migration) => [migration.id, migration]));
  for (const migration of migrations) {
    const targetId = migration.targetId ?? migration.id;
    const targetConflict = targetRecords.find((record) => {
      if (
        isTransferredRecord(record) &&
        record.status === "active" &&
        record.path === migration.targetPath &&
        record.id !== targetId
      ) {
        return !isReplaced(replaced, record.path);
      }
      if (record.id !== targetId) return false;
      if (operation === "copy") return true;
      if (!sameNest) return true;
      return record.path !== migration.sourcePath;
    });
    if (targetConflict) {
      conflicts.push(
        transferConflict(
          "target-identity-conflict",
          `Target Nest already has a conflicting ID record at "${targetConflict.path}"`,
          migration.targetPath,
        ),
      );
    }
  }
  if (conflicts.length > 0) return [];

  // Also reject source-store UUID collisions outside the moved subtree.
  for (const record of sourceRecords) {
    const migration = sourceById.get(record.id);
    if (migration && record.path !== migration.sourcePath) {
      conflicts.push(
        transferConflict(
          "source-identity-conflict",
          `UUID ${record.id} is bound to multiple source paths`,
          record.path,
        ),
      );
    }
  }
  return conflicts.length === 0 ? migrations : [];
}

const COPY_NUMBER = / \((\d+)\)$/u;

/** Whether the source and the target name the same place. A path Core can't resolve doesn't. */
function sameResolvedPath(
  sourceRoot: string,
  sourcePath: string,
  targetRoot: string,
  targetPath: string,
): boolean {
  try {
    return (
      resolvePathWithinRoot(sourceRoot, sourcePath).absolutePath ===
      resolvePathWithinRoot(targetRoot, targetPath).absolutePath
    );
  } catch {
    return false;
  }
}

/** Where a chat's transcript lives, from the Nest's top: its folder is named after the chat's ID. */
const CHAT_TRANSCRIPTS = "sources/conversations/nido-chats";

/** Whether a copy of the snapshot at `sourcePath`, from the Nest's top, would copy a chat's files. */
function copiesChats(sourcePath: string, snapshot: ContentTransferSnapshot): boolean {
  return snapshot.entries.some((entry) =>
    isDomainPathWithin(
      CHAT_TRANSCRIPTS,
      entry.path === "." ? sourcePath : posix.join(sourcePath, entry.path),
    ),
  );
}

/** Whether `path`, from the target Nest's top, is the item a Replace sends to trash, or in it. */
function isReplaced(replaced: string | null, path: string): boolean {
  return replaced !== null && isDomainPathWithin(replaced, path);
}

/**
 * The target for Keep both: `targetPath` when it's free, or the first free "name (2)" beside it,
 * named as upload names its copies. A path Core can't resolve, or a name with no free number left,
 * is left for the plan to refuse.
 */
async function keepBothTarget(
  fs: TransferFileSystem,
  sourceAbsolute: string,
  targetRoot: string,
  targetPath: string,
): Promise<string> {
  const target = await resolveSafeContentMutationTarget(fs, targetRoot, targetPath).catch(
    () => null,
  );
  if (!target || target.relativePath === "." || !(await fs.stat(target.absolutePath))) {
    return targetPath;
  }
  const source = await fs.stat(sourceAbsolute);
  if (!source) return targetPath;
  const folder = posix.dirname(target.relativePath);
  try {
    const name = await freeCopyName(
      posix.basename(target.relativePath),
      source.kind === "directory",
      async (candidate) => Boolean(await fs.stat(join(dirname(target.absolutePath), candidate))),
    );
    return folder === "." ? name : `${folder}/${name}`;
  } catch (error) {
    // Every numbered name is taken: the plan is blocked by the taken name, as without a choice.
    if (error instanceof UploadError) return targetPath;
    throw error;
  }
}

export async function planContentTransfer(
  operation: ContentTransferOperation,
  sourceRootPath: string,
  sourcePath: string,
  targetRootPath: string,
  targetPath: string,
  options: ContentTransferPlanOptions = {},
): Promise<ContentTransferPlan> {
  const fs = options.fs ?? nodeFileSystem;
  requireTransferFs(fs);
  const id = (options.idFactory ?? createId)();
  const sourceRoot = resolve(sourceRootPath);
  const targetRoot = resolve(targetRootPath);
  // A copy onto its own path always takes Keep both's name: Replace would replace the original
  // with its own copy, so there's nothing to ask.
  const ontoItself =
    operation === "copy" && sameResolvedPath(sourceRoot, sourcePath, targetRoot, targetPath);
  const ifTaken = ontoItself ? "keep-both" : options.ifTaken;
  // The number Keep both gave a copy's name, for a copied Page folder's title.
  let titleNumber: TitleNumber | null = null;
  if (ifTaken === "keep-both") {
    const sourceAbsolute = resolvePathWithinRoot(sourceRoot, sourcePath).absolutePath;
    const asked = targetPath;
    targetPath = await keepBothTarget(fs, sourceAbsolute, targetRoot, targetPath);
    const number = COPY_NUMBER.exec(posix.basename(targetPath));
    if (operation === "copy" && targetPath !== asked && number) {
      const before = COPY_NUMBER.exec(posix.basename(asked));
      titleNumber = { number: Number(number[1]), replaces: before ? Number(before[1]) : null };
    }
  }
  const base = await planContentImport(sourceRoot, sourcePath, targetRoot, targetPath, { fs });
  // Replace takes the target's place once the item there is in the trash, so its name being taken
  // is no conflict.
  const replacesTarget =
    ifTaken === "replace" && base.conflicts.some((item) => item.code === "target-exists");
  const conflicts: ContentTransferConflict[] = base.conflicts
    .filter((item) => !(replacesTarget && item.code === "target-exists"))
    .map((item) => ({ ...item }));
  const normalizedSourcePath = base.source?.path ?? sourcePath;
  const normalizedTargetPath = base.targetPath ?? targetPath;
  let nestRootPath: string | null = null;
  let sourceNestRootPath: string | null = null;
  let identityMigrations: ContentIdentityMigration[] = [];
  let copiedPages: CopiedPage[] = [];
  let snapshot = null;
  let links: MoveLinkPlan | null = null;

  if (conflicts.length === 0 && base.source) {
    const targetAbsolute = resolvePathWithinRoot(targetRoot, normalizedTargetPath).absolutePath;
    nestRootPath = await findNestStateRoot(fs, dirname(targetAbsolute));
    const sourceAbsolute = resolvePathWithinRoot(sourceRoot, normalizedSourcePath).absolutePath;
    sourceNestRootPath = await findNestStateRoot(fs, dirname(sourceAbsolute));
    if (!nestRootPath) {
      conflicts.push(
        transferConflict(
          "target-not-in-nest",
          "Transfer target must be inside a Nido Nest with a directory-backed .nido system namespace",
          normalizedTargetPath,
        ),
      );
    }
  }

  if (conflicts.length === 0 && base.source && nestRootPath) {
    const sourceResolved = resolvePathWithinRoot(sourceRoot, normalizedSourcePath);
    const targetResolved = resolvePathWithinRoot(targetRoot, normalizedTargetPath);
    const protectedRoot = join(nestRootPath, ".nido");
    const targetInNest = relative(nestRootPath, targetResolved.absolutePath).split(sep).join("/");
    // A source in a `.git` is refused by `planContentImport`, before the target.
    if (
      !isPathInside(nestRootPath, targetResolved.absolutePath) ||
      isPathInside(protectedRoot, targetResolved.absolutePath) ||
      isGitPath(targetInNest)
    ) {
      conflicts.push(
        transferConflict(
          "target-protected",
          "Transfer destination must stay inside ordinary Nest content, outside protected `.nido` state and `.git`",
          normalizedTargetPath,
        ),
      );
    } else {
      try {
        snapshot = await scanTransferSnapshot(fs, sourceResolved.absolutePath);
        if (
          replacesTarget &&
          (sourceResolved.absolutePath === targetResolved.absolutePath ||
            isPathInside(targetResolved.absolutePath, sourceResolved.absolutePath))
        ) {
          conflicts.push(
            transferConflict(
              "source-target-overlap",
              "Transfer source cannot be the item it replaces, or inside it",
              normalizedSourcePath,
            ),
          );
        }
        if (
          snapshot.kind === "directory" &&
          isPathInside(sourceResolved.absolutePath, targetResolved.absolutePath)
        ) {
          conflicts.push(
            transferConflict(
              "source-target-overlap",
              "Directory transfer destination cannot be inside the source tree",
              normalizedTargetPath,
            ),
          );
        }

        const sourceInNest =
          sourceNestRootPath && domainRelative(sourceNestRootPath, sourceResolved.absolutePath);
        if (operation === "copy" && sourceInNest && copiesChats(sourceInNest, snapshot)) {
          conflicts.push(
            transferConflict(
              "copy-would-duplicate-chat",
              "Unable to copy a chat's transcript: its folder is named after the chat, so a copy would be a second record of the same chat",
              normalizedSourcePath,
            ),
          );
        }
        if (conflicts.length === 0) {
          identityMigrations = await planIdentityMigrations(
            operation,
            fs,
            options.idFactory ?? createId,
            sourceNestRootPath,
            nestRootPath,
            sourceResolved.absolutePath,
            targetResolved.absolutePath,
            snapshot,
            conflicts,
            replacesTarget,
          );
        }
        if (conflicts.length === 0 && operation === "copy") {
          const pages = await planCopiedPages(
            fs,
            sourceResolved.absolutePath,
            sourceInNest,
            snapshot,
            identityMigrations,
            options.idFactory ?? createId,
            snapshot.kind === "directory" ? titleNumber : null,
            { nestRootPath, path: targetInNest },
          );
          if (pages.status === "ready") copiedPages = pages.pages;
          else {
            identityMigrations = [];
            conflicts.push(
              transferConflict(
                "copy-would-duplicate-identity",
                "Unable to give the copy of this page its own ID: its `nido:` block can't be read",
                posix.join(normalizedSourcePath, pages.path),
              ),
            );
          }
        }
      } catch (error) {
        conflicts.push(
          transferConflict(
            "source-tree-unsafe",
            error instanceof Error ? error.message : String(error),
            normalizedSourcePath,
          ),
        );
      }
    }
  }

  if (conflicts.length === 0 && snapshot && nestRootPath) {
    const targetAbsolute = resolvePathWithinRoot(targetRoot, normalizedTargetPath).absolutePath;
    links = await planMoveLinks(
      {
        sourceNestRootPath,
        sourceAbsolutePath: resolvePathWithinRoot(sourceRoot, normalizedSourcePath).absolutePath,
        targetNestRootPath: nestRootPath,
        targetPath: domainRelative(nestRootPath, targetAbsolute),
        sourceKind: snapshot.kind,
        copy: operation === "copy",
        copiedIds: new Map([
          ...identityMigrations.flatMap((item) =>
            item.targetId ? [[item.id, item.targetId] as const] : [],
          ),
          ...copiedPages.flatMap((page) => (page.id ? [[page.id.from, page.id.to] as const] : [])),
        ]),
      },
      { fs, leaveLinks: options.leaveLinks, leaveLinksIn: options.leaveLinksIn },
    );
    if (replacesTarget) links = withoutReplaced(links, nestRootPath, targetAbsolute);
  }

  return {
    schema: "nido.transfer-plan.v1",
    id,
    operation,
    status: conflicts.length === 0 ? "ready" : "conflict",
    source: base.source,
    sourceRootPath: sourceRoot,
    sourcePath: normalizedSourcePath,
    targetRootPath: targetRoot,
    targetPath: normalizedTargetPath,
    nestRootPath,
    sourceNestRootPath,
    identityMigrations,
    snapshot,
    conflicts,
    links,
    ...(copiedPages.length > 0 && { copiedPages }),
    ...(replacesTarget && { replacesTarget: true }),
    requiresConfirmation: true,
  };
}

/** The link plan without the files in the item a Replace sends to trash: they leave with it. */
function withoutReplaced(
  links: MoveLinkPlan,
  nestRootPath: string,
  replacedAbsolute: string,
): MoveLinkPlan {
  const replaced = domainRelative(nestRootPath, replacedAbsolute);
  const kept = (file: { nestRootPath: string; path: string }) =>
    resolve(file.nestRootPath) !== resolve(nestRootPath) || !isReplaced(replaced, file.path);
  return {
    files: links.files.filter(kept),
    breaking: links.breaking.filter(kept),
    skipped: links.skipped.filter(kept),
  };
}

/**
 * What stops the reviewed plan now. `replacing`: the check before a Replace moves the item at the
 * target to trash, so that item still being there, with its ID records, is no conflict.
 */
export async function currentPlanConflicts(
  plan: ContentTransferPlan,
  fs: TransferFileSystem,
  replacing = false,
): Promise<ContentTransferConflict[]> {
  const conflicts: ContentTransferConflict[] = [];
  if (!plan.snapshot || !plan.nestRootPath) {
    return [
      transferConflict(
        "stale-source",
        "Transfer plan is missing executable snapshot state",
        plan.sourcePath,
        "plan-incomplete",
      ),
    ];
  }

  const source = resolvePathWithinRoot(plan.sourceRootPath, plan.sourcePath).absolutePath;
  const target = await resolveSafeContentMutationTarget(fs, plan.targetRootPath, plan.targetPath);
  try {
    const currentSource = await scanTransferSnapshot(fs, source);
    if (!snapshotsEqual(currentSource, plan.snapshot)) {
      conflicts.push(
        transferConflict(
          "stale-source",
          "Transfer source changed after review",
          plan.sourcePath,
          "source-changed",
        ),
      );
    }
  } catch (error) {
    conflicts.push(
      transferConflict(
        "stale-source",
        error instanceof Error ? error.message : String(error),
        plan.sourcePath,
        error instanceof MissingTransferSource ? "source-missing" : "source-unreadable",
      ),
    );
  }

  if (plan.operation === "move") {
    try {
      await assertWritable(fs, dirname(source), "Move source parent");
    } catch (error) {
      conflicts.push(
        transferConflict(
          "stale-source",
          error instanceof Error ? error.message : String(error),
          plan.sourcePath,
          "source-read-only",
        ),
      );
    }
  }

  if (!replacing && (await fs.stat(target.absolutePath))) {
    conflicts.push(
      transferConflict(
        "stale-target",
        "Transfer destination now exists",
        plan.targetPath,
        "target-taken",
      ),
    );
  }
  const parentPath = dirname(target.absolutePath);
  const parent = await fs.stat(parentPath);
  if (parent?.kind !== "directory") {
    conflicts.push(
      transferConflict(
        "stale-target",
        "Transfer destination parent is no longer a directory",
        plan.targetPath,
        "target-parent-missing",
      ),
    );
  } else {
    try {
      await assertWritable(fs, parentPath, "Transfer destination parent");
    } catch (error) {
      conflicts.push(
        transferConflict(
          "stale-target",
          error instanceof Error ? error.message : String(error),
          plan.targetPath,
          "target-read-only",
        ),
      );
    }
  }

  const targetAbsolute = resolvePathWithinRoot(plan.targetRootPath, plan.targetPath).absolutePath;
  const nestRoot = await findNestStateRoot(fs, dirname(targetAbsolute));
  if (!nestRoot || resolve(nestRoot) !== resolve(plan.nestRootPath)) {
    conflicts.push(
      transferConflict(
        "stale-target",
        "Transfer Nest ownership changed after review",
        plan.targetPath,
        "target-nest",
      ),
    );
  }

  for (const file of plan.links?.files ?? []) {
    const absolute = resolve(file.nestRootPath, ...file.path.split("/"));
    const sha256 =
      (await fs.stat(absolute))?.kind === "file" ? (await hashFile(fs, absolute)).sha256 : null;
    if (sha256 !== file.sha256) {
      conflicts.push(
        transferConflict(
          "stale-links",
          `A file that has links pending updates changed after the preview. Run the ${plan.operation} again to see the new changes.`,
          file.path,
          sha256 === null ? "links-missing" : "links-changed",
        ),
      );
    }
  }

  if ((plan.identityMigrations?.length ?? 0) > 0) {
    const replaced = replacing ? domainRelative(plan.nestRootPath, target.absolutePath) : null;
    const stateFs: CatalogStateFileSystem = fs;
    const migrations = plan.identityMigrations ?? [];
    const sourceRecordsByNest = new Map<string, TransferredRecord[]>();
    // Every kind, for the ID: they all share `.nido/content/<id>.json`.
    const targetRecordsByNest = new Map<string, ItemIdentityRecord[]>();
    for (const migration of migrations) {
      let sourceRecords = sourceRecordsByNest.get(migration.sourceNestRootPath);
      if (!sourceRecords) {
        sourceRecords = await loadTransferredRecords(migration.sourceNestRootPath, stateFs);
        sourceRecordsByNest.set(migration.sourceNestRootPath, sourceRecords);
      }
      const sourceRecord = sourceRecords.find((record) => record.id === migration.id);
      if (
        !sourceRecord ||
        sourceRecord.path !== migration.sourcePath ||
        sourceRecord.kind !== migration.kind
      ) {
        conflicts.push(
          transferConflict(
            "source-identity-conflict",
            "Source ID record changed after review",
            migration.sourcePath,
          ),
        );
      }

      let targetRecords = targetRecordsByNest.get(migration.targetNestRootPath);
      if (!targetRecords) {
        targetRecords = await loadIdentityRecords(migration.targetNestRootPath, stateFs);
        targetRecordsByNest.set(migration.targetNestRootPath, targetRecords);
      }
      const sameNest =
        resolve(migration.sourceNestRootPath) === resolve(migration.targetNestRootPath);
      const targetId = migration.targetId ?? migration.id;
      const targetConflict = targetRecords.find((record) => {
        if (
          isTransferredRecord(record) &&
          record.status === "active" &&
          record.path === migration.targetPath &&
          record.id !== targetId
        ) {
          return !isReplaced(replaced, record.path);
        }
        if (record.id !== targetId) return false;
        if (plan.operation === "copy") return true;
        if (!sameNest) return true;
        return record.path !== migration.sourcePath;
      });
      if (targetConflict) {
        conflicts.push(
          transferConflict(
            "target-identity-conflict",
            "Target ID record changed after review",
            migration.targetPath,
          ),
        );
      }
    }
  }
  return conflicts;
}
