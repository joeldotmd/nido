import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { isInsideGit } from "../filesystem/nest-exclusions.js";
import { identityChangedText } from "./catalog-finding-text.js";
import { repairLostRecords } from "./catalog-repair.js";
import { placeOfUnseen, returnBorrowedIds } from "./catalog-unreadable.js";
import { createId } from "../utils/id.js";
import { scanNestForCatalog, type CatalogScanFileSystem } from "./catalog-scan.js";
import {
  acquireCatalogLock,
  commitCatalogState,
  loadCatalogIndex,
  recoverPendingCatalogState,
  type CatalogStateFileSystem,
} from "./catalog-state.js";
import {
  loadIdentityRecords,
  recordEntryKind,
  saveItemIdentityRecord,
} from "./item-identity-records.js";
import { migrateItemIdentityRecords } from "./item-identity-migration.js";
import type {
  CatalogEntry,
  CatalogEvent,
  CatalogFinding,
  CatalogIndex,
  CatalogRefreshResult,
  CatalogSource,
  ItemIdentityRecord,
} from "./catalog-types.js";

export type RefreshNestCatalogOptions = {
  fs?: CatalogScanFileSystem;
  source?: CatalogSource;
  now?: () => Date;
  idFactory?: () => string;
  intents?: CatalogIntent[];
  /** The running Nido app's version, for the audit file of a migration this refresh runs. */
  nidoVersion?: string;
};

/**
 * What Nido did itself, where the file system can't show it's the same item: a move made as a copy
 * and a delete, or a restore. A restored item takes the given ID only if it has none of its own.
 */
export type CatalogIntent =
  | { type: "move"; fromPath: string; toPath: string }
  | { type: "restore"; id: string; path: string };

function uniqueBy<T>(items: T[], key: (item: T) => string | undefined): Map<string, T> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const value = key(item);
    if (!value) continue;
    const list = groups.get(value) ?? [];
    list.push(item);
    groups.set(value, list);
  }
  return new Map(
    [...groups.entries()]
      .filter(([, values]) => values.length === 1)
      .map(([value, values]) => [value, values[0]!]),
  );
}

function eventFor(
  type: CatalogEvent["type"],
  entry: CatalogEntry,
  options: {
    timestamp: string;
    source: CatalogSource;
    idFactory: () => string;
    fromPath?: string;
    confidence?: CatalogEvent["confidence"];
    message?: string;
  },
): CatalogEvent {
  return {
    schema: "nido.content-event.v1",
    eventId: options.idFactory(),
    timestamp: options.timestamp,
    type,
    kind: entry.kind,
    id: entry.id,
    path: entry.path,
    fromPath: options.fromPath,
    confidence: options.confidence ?? "observed",
    source: options.source,
    message: options.message,
  };
}

function addIdentityChangeFinding(
  findings: CatalogFinding[],
  previous: CatalogEntry,
  current: CatalogEntry,
): void {
  if (!previous.id || !current.id || previous.id === current.id) return;
  findings.push({
    code: "identity-conflict",
    id: current.id,
    path: current.path,
    message: identityChangedText(current.path, previous.id, current.id),
  });
}

function isStrongFilesystemObjectKey(value: string | undefined): boolean {
  if (!value) return false;
  const parts = value.split(":");
  if (parts.length < 3) return false;
  const birthtime = parts.at(-1);
  return Boolean(birthtime && birthtime !== "0");
}

/**
 * Drop what older versions recorded inside `.git` before the diff, so those entries aren't written
 * as deletions.
 */
function withoutGitInternals(index: CatalogIndex | null): CatalogIndex | null {
  return index && { ...index, entries: index.entries.filter((entry) => !isInsideGit(entry.path)) };
}

export async function refreshNestCatalog(
  nestRoot: string,
  options: RefreshNestCatalogOptions = {},
): Promise<CatalogRefreshResult> {
  const fs = options.fs ?? nodeFileSystem;
  const source = options.source ?? "on-demand";
  const now = options.now ?? (() => new Date());
  const idFactory = options.idFactory ?? createId;
  const releaseLock = await acquireCatalogLock(nestRoot, fs);

  try {
    await recoverPendingCatalogState(nestRoot, fs);
    // Before the first-run return below, so a Nest with no catalog yet migrates too.
    const migrated = await migrateItemIdentityRecords(nestRoot, {
      fs,
      now,
      idFactory,
      nidoVersion: options.nidoVersion,
    });
    const migration = migrated.status === "migrated" ? migrated.summary : undefined;
    const migrationFindings = migrated.status === "clash" ? migrated.findings : [];
    const previous = withoutGitInternals(await loadCatalogIndex(nestRoot, fs));
    const scan = await scanNestForCatalog(nestRoot, fs);
    const timestamp = now().toISOString();
    const index: CatalogIndex = {
      schema: "nido.reconciliation-index.v1",
      generatedAt: timestamp,
      entries: scan.entries,
    };

    if (!previous) {
      await commitCatalogState(nestRoot, index, [], fs);
      return {
        initialized: true,
        events: [],
        findings: [...migrationFindings, ...scan.findings],
        index,
        ...(migration && { migration }),
      };
    }

    const events: CatalogEvent[] = [];
    const findings = [...migrationFindings, ...scan.findings];
    // Every record of a kind the catalog lists follows deletes and moves.
    const identities = (await loadIdentityRecords(nestRoot, fs)).filter(
      (record) => recordEntryKind(record.kind) !== null,
    );
    const identityById = new Map(identities.map((record) => [record.id, record]));
    // Include IDs assigned since the last refresh so record-only IDs survive moves.
    const activeByPath = new Map(
      identities
        .filter((record) => record.status === "active")
        .map((record) => [record.path, record]),
    );
    const previousByObject = uniqueBy(previous.entries, (entry) => entry.objectKey);
    const currentByPath = new Map(scan.entries.map((entry) => [entry.path, entry]));
    const previousByPath = new Map(
      previous.entries
        .filter((entry) => entry.status !== "missing")
        .map((entry) => [entry.path, entry]),
    );
    const placeOf = placeOfUnseen(scan.unreadable, currentByPath, previousByObject);
    const newlyGiven = returnBorrowedIds(
      [...activeByPath.values()],
      placeOf,
      scan.unreadable,
      currentByPath,
      previousByPath,
    );
    for (const entry of previous.entries) {
      const record =
        entry.id || entry.status === "missing" ? undefined : activeByPath.get(entry.path);
      // Don't give the old entry an ID its replacement received since the last index.
      if (!record || newlyGiven.has(record.id)) continue;
      if (recordEntryKind(record.kind) === entry.kind) entry.id = record.id;
    }
    const retainedMissing: CatalogEntry[] = [];
    /** Entries kept from the previous index because the scan couldn't read their folder. */
    const retainedUnseen: CatalogEntry[] = [];

    // The oldest records have no status. If an earlier refresh already found the item missing,
    // mark the record missing so another item now at its path can't take the ID.
    for (const current of scan.entries) {
      if (!current.id) continue;
      const old = previous.entries.find((entry) => entry.id === current.id);
      const record = identityById.get(current.id);
      if (!record || record.status !== "active" || old?.status !== "missing") continue;
      const provenSameMissingObject =
        old.objectKey === current.objectKey &&
        isStrongFilesystemObjectKey(old.objectKey) &&
        isStrongFilesystemObjectKey(current.objectKey);
      if (provenSameMissingObject) continue;
      delete current.id;
      record.status = "missing";
      await saveItemIdentityRecord(nestRoot, record, fs);
    }

    const currentById = uniqueBy(scan.entries, (entry) => entry.id);
    const currentByObject = uniqueBy(scan.entries, (entry) => entry.objectKey);
    const matchedCurrent = new Set<CatalogEntry>();
    const moveIntentBySource = new Map<string, { toPath: string }>();
    const restoreIntentById = new Map<string, { path: string }>();
    for (const intent of options.intents ?? []) {
      if (intent.type === "move") moveIntentBySource.set(intent.fromPath, intent);
      else restoreIntentById.set(intent.id, intent);
    }

    /**
     * If the last index listed `current` separately from `oldEntry`, it's a copy with the
     * same ID. A copy can move too, so match the file system object when possible.
     * Otherwise, check the ID at the current path.
     */
    const wasThereBefore = (current: CatalogEntry, oldEntry: CatalogEntry): boolean => {
      const sameObject = current.objectKey ? previousByObject.get(current.objectKey) : undefined;
      if (sameObject && sameObject.status !== "missing") return sameObject !== oldEntry;
      const atPath = previousByPath.get(current.path);
      return (
        atPath !== undefined &&
        atPath !== oldEntry &&
        atPath.id !== undefined &&
        atPath.id === current.id
      );
    };

    for (const oldEntry of previous.entries) {
      let current: CatalogEntry | undefined;
      let continuity: "id" | "intent" | "object" | "path" | undefined;

      if (oldEntry.id) {
        current = currentById.get(oldEntry.id);
        if (current) continuity = "id";
      }
      if (!current && oldEntry.id) {
        // After a restore, the item at its place takes the old ID only when the kind matches and
        // it has no ID of its own.
        const intent = restoreIntentById.get(oldEntry.id);
        const restored = intent ? currentByPath.get(intent.path) : undefined;
        if (restored && restored.kind === oldEntry.kind && !restored.id) {
          current = restored;
          continuity = "intent";
        }
      }
      if (!current && oldEntry.status !== "missing") {
        const intent = moveIntentBySource.get(oldEntry.path);
        const intendedTarget = intent ? currentByPath.get(intent.toPath) : undefined;
        if (intendedTarget && intendedTarget.kind === oldEntry.kind) {
          current = intendedTarget;
          continuity = "intent";
        }
      }
      if (!current && oldEntry.objectKey && previousByObject.get(oldEntry.objectKey) === oldEntry) {
        const objectMatch = currentByObject.get(oldEntry.objectKey);
        const missingContinuityIsStrong =
          oldEntry.status !== "missing" ||
          (isStrongFilesystemObjectKey(oldEntry.objectKey) &&
            isStrongFilesystemObjectKey(objectMatch?.objectKey));
        if (
          objectMatch &&
          missingContinuityIsStrong &&
          (!oldEntry.id || !objectMatch.id || objectMatch.id === oldEntry.id)
        ) {
          current = objectMatch;
          continuity = "object";
        }
      }
      const place = oldEntry.status === "missing" ? undefined : placeOf(oldEntry.path);
      const folderNow = place === undefined ? undefined : currentByPath.get(place);
      if (
        place !== undefined &&
        // The scan saw a folder here, so discard any old entry of another kind, such as a file.
        (!folderNow || oldEntry.kind === "container" || oldEntry.kind === "page") &&
        // A match elsewhere means the item moved out unless it was already there in the last
        // index. In that case it's a copy.
        (!current ||
          current === folderNow ||
          // The same file system object proves the folder is still here even if a copy has its ID.
          (folderNow?.objectKey !== undefined && folderNow.objectKey === oldEntry.objectKey) ||
          matchedCurrent.has(current) ||
          wasThereBefore(current, oldEntry))
      ) {
        // An item with no ID in the last index may have received one at its new path.
        const given = activeByPath.get(place);
        const givenId =
          given && newlyGiven.has(given.id) && recordEntryKind(given.kind) === oldEntry.kind
            ? given.id
            : undefined;
        const unseen = { ...oldEntry, id: oldEntry.id ?? givenId, path: place };
        retainedUnseen.push(unseen);
        // The scan may have found only a plain folder without an ID. Use the previous entry to
        // preserve its ID and kind.
        if (folderNow) {
          matchedCurrent.add(folderNow);
          scan.entries.splice(scan.entries.indexOf(folderNow), 1);
        }
        if (place !== oldEntry.path) {
          events.push(
            eventFor("moved", unseen, {
              timestamp,
              source,
              idFactory,
              fromPath: oldEntry.path,
              confidence: "confirmed",
            }),
          );
        }
        continue;
      }
      if (!current && oldEntry.status !== "missing") {
        const samePath = currentByPath.get(oldEntry.path);
        if (oldEntry.id && samePath) {
          addIdentityChangeFinding(findings, oldEntry, samePath);
        }
        if (!oldEntry.id && samePath) {
          current = samePath;
          continuity = "path";
        }
      }

      if (!current || matchedCurrent.has(current)) {
        if (oldEntry.status !== "missing") {
          events.push(
            eventFor("deleted", oldEntry, { timestamp, source, idFactory, confidence: "observed" }),
          );
          if (oldEntry.id) {
            const record = identityById.get(oldEntry.id);
            if (record?.status === "active") {
              record.status = "missing";
              await saveItemIdentityRecord(nestRoot, record, fs);
            }
          }
        }
        retainedMissing.push({ ...oldEntry, status: "missing" });
        continue;
      }

      matchedCurrent.add(current);
      addIdentityChangeFinding(findings, oldEntry, current);
      const restoredId =
        continuity === "intent" && oldEntry.id && restoreIntentById.has(oldEntry.id)
          ? oldEntry.id
          : undefined;
      if (restoredId && !current.id) {
        const record = identityById.get(restoredId);
        if (record) {
          current.id = restoredId;
          record.path = current.path;
          record.status = "active";
          await saveItemIdentityRecord(nestRoot, record, fs);
        }
      }

      if (oldEntry.status === "missing") {
        if (continuity === "object" && oldEntry.id && !current.id) {
          const record = identityById.get(oldEntry.id);
          if (record?.status === "missing") {
            current.id = oldEntry.id;
            record.path = current.path;
            record.status = "active";
            await saveItemIdentityRecord(nestRoot, record, fs);
          }
        }
        events.push(
          eventFor("reappeared", current, {
            timestamp,
            source,
            idFactory,
            fromPath: oldEntry.path !== current.path ? oldEntry.path : undefined,
            confidence:
              continuity === "id" || continuity === "object" || continuity === "intent"
                ? "confirmed"
                : "observed",
          }),
        );
        continue;
      }

      if (oldEntry.path !== current.path) {
        if ((continuity === "object" || continuity === "intent") && oldEntry.id && !current.id) {
          const record = identityById.get(oldEntry.id);
          if (record) {
            current.id = oldEntry.id;
            record.path = current.path;
            record.status = "active";
            await saveItemIdentityRecord(nestRoot, record, fs);
          }
        }
        events.push(
          eventFor("moved", current, {
            timestamp,
            source,
            idFactory,
            fromPath: oldEntry.path,
            confidence:
              continuity === "id" || continuity === "intent" || continuity === "object"
                ? "confirmed"
                : "observed",
          }),
        );
        continue;
      }

      if (oldEntry.revision !== current.revision && (oldEntry.revision || current.revision)) {
        events.push(eventFor("updated", current, { timestamp, source, idFactory }));
      }
    }

    for (const entry of scan.entries) {
      if (matchedCurrent.has(entry)) continue;
      events.push(eventFor("created", entry, { timestamp, source, idFactory }));
    }

    // Unless the scan found the ID elsewhere, keep the record with the unreadable folder even
    // if it moved. Repairing the record as lost could mark the item missing.
    const seenIds = new Set(scan.entries.map((entry) => entry.id));
    const unseenIds = new Set(retainedUnseen.map((entry) => entry.id));
    const unseenIdByPath = new Map(retainedUnseen.map((entry) => [entry.path, entry.id]));
    const lost: ItemIdentityRecord[] = [];
    for (const record of identities) {
      // Keep a record assigned here since the last index even if the scan can't see the item,
      // unless the item already has a different ID.
      const unseenId = unseenIdByPath.get(record.path);
      if (newlyGiven.has(record.id) && (!unseenId || unseenId === record.id)) continue;
      const place =
        record.status === "active" && !seenIds.has(record.id) ? placeOf(record.path) : undefined;
      if (place === undefined) {
        if (!unseenIds.has(record.id)) lost.push(record);
        continue;
      }
      if (place === record.path) continue;
      record.path = place;
      await saveItemIdentityRecord(nestRoot, record, fs);
    }

    // Records that lost their item before every kind followed moves and deletes.
    const repair = await repairLostRecords(nestRoot, lost, scan.entries, fs);

    index.entries = [...scan.entries, ...retainedUnseen, ...retainedMissing].sort((a, b) => {
      const pathOrder = a.path.localeCompare(b.path);
      if (pathOrder !== 0) return pathOrder;
      return a.status.localeCompare(b.status);
    });
    await commitCatalogState(nestRoot, index, events, fs);
    return {
      initialized: false,
      events,
      findings,
      index,
      ...(migration && { migration }),
      ...((repair.reconnected > 0 || repair.markedMissing > 0) && { repair }),
    };
  } finally {
    await releaseLock();
  }
}
