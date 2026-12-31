import type { ItemIdentityRecord } from "../../content/catalog-types.js";

/** The ID records in one version, by the item's path. They're for items that can't hold an ID. */
export class ItemRecords {
  private readonly records = new Map<string, ItemIdentityRecord>();
  private readonly idsAt = new Map<string, Set<string>>();

  /** `file` is the record's own path in the version. A null record can't be used. */
  set(file: string, record: ItemIdentityRecord | null): void {
    const before = this.records.get(file);
    if (before) {
      this.records.delete(file);
      this.idsAt.get(before.path)?.delete(before.id);
    }
    if (record?.status !== "active") return;
    this.records.set(file, record);
    const ids = this.idsAt.get(record.path) ?? new Set();
    this.idsAt.set(record.path, ids.add(record.id));
  }

  get(file: string): ItemIdentityRecord | undefined {
    return this.records.get(file);
  }

  /** The ID of the item in this file. A Page folder's record names the folder. */
  idOf(path: string): string | undefined {
    const page = path.endsWith("/page.md") ? this.idsAt.get(path.slice(0, -"/page.md".length)) : [];
    // Several records for one path are a mistake. Any fixed order gives the same answer each time.
    return [...(this.idsAt.get(path) ?? []), ...(page ?? [])].sort()[0];
  }

  copy(): ItemRecords {
    const copy = new ItemRecords();
    for (const [file, record] of this.records) copy.set(file, record);
    return copy;
  }
}
