import { open } from "node:fs/promises";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { HISTORY_RELATIVE_PATH } from "./catalog-state.js";
import { CatalogEventSchema, type CatalogEvent } from "./catalog-types.js";

/** How far a history was read. `objectKey` tells whether it's still the same file. */
export type HistoryPlace = { offset: number; objectKey: string | null };

export type HistoryTail = {
  /** Events appended since the last read, or `reset` when the history shrank or was replaced. */
  read(): Promise<CatalogEvent[] | "reset">;
  /** Where the next read starts. Store it to go on from there later. */
  place(): HistoryPlace;
};

const NEWLINE = 0x0a;

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

async function readFrom(path: string, start: number, end: number): Promise<Uint8Array> {
  const handle = await open(path, "r");
  try {
    const bytes = new Uint8Array(end - start);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, start);
    return bytes.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Starts at `from`, or at the current end, and returns only complete new lines. Partial lines wait
 * for the next read.
 */
export async function openHistoryTail(nestRoot: string, from?: HistoryPlace): Promise<HistoryTail> {
  const path = join(nestRoot, HISTORY_RELATIVE_PATH);
  let { offset, objectKey } = from ?? (await currentEnd(path));

  async function read(): Promise<CatalogEvent[] | "reset"> {
    const details = await nodeFileSystem.describe(path);
    const size = Number(details?.size ?? 0);
    const replaced = objectKey !== null && details?.objectKey !== objectKey;
    if (replaced || size < offset) {
      offset = size;
      objectKey = details?.objectKey ?? null;
      return "reset";
    }
    objectKey = details?.objectKey ?? null;
    if (size === offset) return [];

    const bytes = await readFrom(path, offset, size);
    const end = bytes.lastIndexOf(NEWLINE) + 1;
    offset += end;
    const events: CatalogEvent[] = [];
    for (const line of new TextDecoder().decode(bytes.subarray(0, end)).split(/\r?\n/u)) {
      if (!line) continue;
      // A line that isn't a valid event is skipped; the history stays readable after it.
      const parsed = CatalogEventSchema.safeParse(parseJson(line));
      if (parsed.success) events.push(parsed.data);
    }
    return events;
  }

  return { read, place: () => ({ offset, objectKey }) };
}

async function currentEnd(path: string): Promise<HistoryPlace> {
  const details = await nodeFileSystem.describe(path);
  return { offset: Number(details?.size ?? 0), objectKey: details?.objectKey ?? null };
}
