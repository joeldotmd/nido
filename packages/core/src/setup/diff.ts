import { diffLines } from "diff";
import { join } from "node:path";
import type { FileSystem } from "../filesystem/filesystem.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import type { SetupBlueprint } from "./types.js";
import { assertSafeHomePath } from "./filesystem/path-safety.js";

export type DiffChunk = {
  value: string;
  added: boolean;
  removed: boolean;
};

export function computeLineDiff(existingText: string, expectedText: string): DiffChunk[] {
  const parts = diffLines(existingText, expectedText);
  return parts.map((part) => ({
    value: part.value,
    added: Boolean(part.added),
    removed: Boolean(part.removed),
  }));
}

export async function getSetupFileDiff(
  fs: FileSystem,
  blueprint: SetupBlueprint,
  findingId: string,
): Promise<DiffChunk[] | null> {
  const prefix = "file-content-mismatch:";
  if (!findingId.startsWith(prefix)) {
    return null;
  }

  const entryPath = findingId.slice(prefix.length);
  const entry = blueprint.entries.find((e) => e.path === entryPath);
  if (!entry || entry.kind !== "file") {
    return null;
  }

  await assertSafeHomePath(fs, blueprint.home.path, entry.path);

  const fullPath = join(blueprint.home.path, entry.path);
  const st = await fs.stat(fullPath);
  if (!st || st.kind !== "file") {
    return null;
  }

  const actual = await fs.readText(fullPath);
  return computeLineDiff(actual, entry.content);
}

export async function getSetupBlueprintFileDiff(
  blueprint: SetupBlueprint,
  findingId: string,
  fs: FileSystem = nodeFileSystem,
): Promise<DiffChunk[] | null> {
  return getSetupFileDiff(fs, blueprint, findingId);
}
