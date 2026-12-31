import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { limiter } from "../utils/limiter.js";
import { RecordPathSchema, type SaveFileList } from "./save-file-list.js";
import { isInside, isInsideAny, RECORDS_FOLDER } from "./save-rules.js";
import type { RunningChange } from "./running-changes.js";

const RECORD_CONCURRENCY = 64;

/**
 * Which paths keep their last saved copy so that a version holds nothing of `changes`: the paths
 * they name, the ID records of items there, and the changes' own records.
 */
export async function heldBackPaths(
  nestRoot: string,
  changes: readonly RunningChange[],
  list: Pick<SaveFileList, "main" | "deviceOnly">,
): Promise<(path: string) => boolean> {
  const folders = new Set(changes.flatMap(({ paths }) => paths ?? []));
  const ids = new Set(changes.map(({ id }) => id));
  const run = limiter(RECORD_CONCURRENCY);
  const records = [...list.main.keys(), ...list.deviceOnly.keys()].filter(
    (path) => isInside(path, RECORDS_FOLDER) && path.endsWith(".json"),
  );
  const freeRecords = new Set<string>();
  await Promise.all(
    records.map(async (path) => {
      const item = await run(() => itemPath(join(nestRoot, ...path.split("/"))));
      if (item !== null && !isInsideAny(item, folders)) freeRecords.add(path);
    }),
  );
  return (path) => {
    if (isInsideAny(path, folders)) return true;
    if (!path.endsWith(".json")) return false;
    // A record that's gone or can't be read may belong to an item that one of them moves.
    if (isInside(path, RECORDS_FOLDER)) return folders.size > 0 && !freeRecords.has(path);
    return isInside(path, ".nido/audit") && ids.has(path.slice(path.lastIndexOf("/") + 1, -5));
  };
}

async function itemPath(file: string): Promise<string | null> {
  try {
    return RecordPathSchema.parse(JSON.parse(await nodeFileSystem.readText(file))).path;
  } catch {
    return null;
  }
}
