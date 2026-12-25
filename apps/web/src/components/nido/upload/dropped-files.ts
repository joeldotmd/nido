import type { UploadEntry } from "@/api/upload-queries";
import { uploadOf, type PickedUpload } from "./picked-files";

/** Whether a drag carries files from the system. A drag of text or a link from the page doesn't. */
export const carriesFiles = (transfer: Pick<DataTransfer, "types"> | null) =>
  transfer?.types.includes("Files") === true;

/** The part of a dropped item's `FileSystemEntry` this reads; tests pass their own. */
export type DroppedEntry = { isFile: boolean; isDirectory: boolean; name: string };

/** A dropped file's entry. */
export type DroppedFileEntry = DroppedEntry & {
  file(done: (file: File) => void, failed: (error: unknown) => void): void;
};

/** A dropped folder's entry, whose reader gives what it holds. */
export type DroppedFolderEntry = DroppedEntry & {
  createReader(): {
    readEntries(done: (entries: DroppedEntry[]) => void, failed: (error: unknown) => void): void;
  };
};

const isFileEntry = (entry: DroppedEntry): entry is DroppedFileEntry => entry.isFile;
const isFolderEntry = (entry: DroppedEntry): entry is DroppedFolderEntry => entry.isDirectory;

/** The part of a `DataTransferItem` this reads; tests pass their own. */
type DroppedItem = {
  kind: string;
  getAsFile(): File | null;
  webkitGetAsEntry?(): DroppedEntry | null;
};

/**
 * Takes what a drop holds while the drop event lasts: the browser empties its `DataTransfer`
 * afterwards. Each item's entry when the browser gives one, so a folder can be read whole, else
 * its file.
 */
export function takeDrop(transfer: { items: Iterable<DroppedItem> }): Array<DroppedEntry | File> {
  const taken: Array<DroppedEntry | File> = [];
  for (const item of transfer.items) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry?.();
    const file = entry ? null : item.getAsFile();
    if (entry) taken.push(entry);
    else if (file) taken.push(file);
  }
  return taken;
}

const fileOf = (entry: DroppedFileEntry) =>
  new Promise<File>((resolve, reject) => entry.file(resolve, reject));

/** Every entry in a folder: a reader gives them in batches, until one comes back empty. */
async function entriesOf(folder: DroppedFolderEntry) {
  const reader = folder.createReader();
  const all: DroppedEntry[] = [];
  for (;;) {
    const batch = await new Promise<DroppedEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

/**
 * The upload a drop makes: each dropped file is an item, and each dropped folder is one, its files
 * with their paths from its name. Nothing of an empty folder is uploaded, as with a picker.
 */
export async function droppedUpload(taken: Array<DroppedEntry | File>): Promise<PickedUpload> {
  const entries: UploadEntry[] = [];
  // Each dropped item whole before the next, so the items keep the order they were dropped in.
  for (const dropped of taken) {
    const pending: Array<{ entry: DroppedEntry | File; path: string }> = [
      { entry: dropped, path: dropped.name },
    ];
    for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
      const { entry, path } = next;
      if (entry instanceof File) entries.push({ path, file: entry });
      else if (isFileEntry(entry)) entries.push({ path, file: await fileOf(entry) });
      else if (isFolderEntry(entry)) {
        for (const inside of await entriesOf(entry)) {
          pending.push({ entry: inside, path: `${path}/${inside.name}` });
        }
      }
    }
  }
  return uploadOf(entries);
}
