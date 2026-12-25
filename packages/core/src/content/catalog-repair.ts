/**
 * Repairs active records whose ID no item carries any more. It follows the item's old moves when
 * they're unambiguous, and otherwise marks the record missing, which keeps its ID. A record that
 * shares its path with another, or whose item is another kind now, is left for a person. It writes
 * no event, since the move or delete happened earlier.
 */

import { readAllContentHistory, type CatalogStateFileSystem } from "./catalog-state.js";
import { recordEntryKind, saveItemIdentityRecord } from "./item-identity-records.js";
import type {
  CatalogEntry,
  CatalogEntryKind,
  CatalogEvent,
  CatalogRefreshResult,
  ItemIdentityRecord,
} from "./catalog-types.js";

export type LostRecordRepair = NonNullable<CatalogRefreshResult["repair"]>;

/**
 * The record doesn't say when its item reached `path`, so every departure from there counts. After
 * each move, only later departures count, so another item that took the path can't lend its moves.
 * Returns the last path, or null for no move, a delete, more than one way out, or a path passed
 * twice.
 */
function followMoves(
  leavingFrom: Map<string, { index: number; event: CatalogEvent }[]>,
  path: string,
  kind: CatalogEntryKind,
): string | null {
  const seen = new Set([path]);
  let current = path;
  let after = -1;
  for (;;) {
    const leaving = (leavingFrom.get(current) ?? []).filter(
      ({ index, event }) => index > after && event.kind === kind,
    );
    if (leaving.length === 0) return current === path ? null : current;
    const { index, event } = leaving[0]!;
    if (leaving.length > 1 || event.type !== "moved") return null;
    current = event.path!;
    after = index;
    // Not a loop guard, since `after` only moves forward. A trail that comes back to a path is
    // turned down to be safe.
    if (seen.has(current)) return null;
    seen.add(current);
  }
}

/** Saves repairs and updates both arrays in place. Reconnected entries take the record's ID. */
export async function repairLostRecords(
  nestRoot: string,
  records: ItemIdentityRecord[],
  entries: CatalogEntry[],
  fs: CatalogStateFileSystem,
): Promise<LostRecordRepair> {
  const carried = new Set(entries.map((entry) => entry.id));
  const activeKey = (record: ItemIdentityRecord) => JSON.stringify([record.path, record.kind]);
  const activeCount = new Map<string, number>();
  for (const record of records) {
    if (record.status !== "active") continue;
    activeCount.set(activeKey(record), (activeCount.get(activeKey(record)) ?? 0) + 1);
  }
  const entryByPath = new Map(entries.map((entry) => [entry.path, entry]));
  let leavingFrom: Map<string, { index: number; event: CatalogEvent }[]> | undefined;

  const toMarkMissing: ItemIdentityRecord[] = [];
  const reconnections = new Map<CatalogEntry, ItemIdentityRecord[]>();
  for (const record of records) {
    const kind = recordEntryKind(record.kind);
    if (!kind || record.status !== "active" || carried.has(record.id)) continue;
    // Several records for one path need a person, as the scan reports.
    if (activeCount.get(activeKey(record))! > 1) continue;
    const atPath = entryByPath.get(record.path);
    if (atPath) {
      // A same-kind replacement already has an ID. Leave kind mismatches for review.
      if (atPath.kind === kind) toMarkMissing.push(record);
      continue;
    }
    if (!leavingFrom) {
      leavingFrom = new Map();
      for (const [index, event] of (await readAllContentHistory(nestRoot, fs)).entries()) {
        const from =
          event.type === "moved" && event.path
            ? event.fromPath
            : event.type === "deleted"
              ? event.path
              : undefined;
        if (!from) continue;
        leavingFrom.set(from, [...(leavingFrom.get(from) ?? []), { index, event }]);
      }
    }
    const end = followMoves(leavingFrom, record.path, kind);
    const target = end === null ? undefined : entryByPath.get(end);
    if (target && target.kind === kind && !target.id) {
      reconnections.set(target, [...(reconnections.get(target) ?? []), record]);
    } else {
      toMarkMissing.push(record);
    }
  }

  let reconnected = 0;
  for (const [target, claimants] of reconnections) {
    // Two records led to one item: neither is clearly its own.
    if (claimants.length > 1) {
      toMarkMissing.push(...claimants);
      continue;
    }
    const record = claimants[0]!;
    record.path = target.path;
    target.id = record.id;
    await saveItemIdentityRecord(nestRoot, record, fs);
    reconnected += 1;
  }
  for (const record of toMarkMissing) {
    record.status = "missing";
    await saveItemIdentityRecord(nestRoot, record, fs);
  }
  return { reconnected, markedMissing: toMarkMissing.length };
}
