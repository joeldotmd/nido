import { isInside, type HistoryKind } from "../save-rules.js";
import { filesAfter, isLive, nestSteps, type StepFile } from "./nest-steps.js";
import type { SavedFile } from "./saved-version.js";
import type { NestVersions } from "./version-lookup.js";

export type DeletedItem = {
  path: string;
  id?: string;
  history: HistoryKind;
  /** The version that no longer has it. */
  deletedIn: string;
  time: string;
  /** The newest version that has it. */
  lastVersion: string;
  /** What it held there. */
  file: SavedFile;
  /** Git took it for the earlier place of this file, because their contents are alike. */
  probablyMovedTo?: string;
};

/**
 * The files that were deleted and didn't come back, the last one first. Files that a rule left out
 * aren't deleted. Without an ID, a file counts as back once its path has a file again.
 */
export function listDeletedItems(versions: NestVersions): DeletedItem[] {
  const deleted = new Map<string, DeletedItem>();
  const files = new Map<string, SavedFile>();
  const add = ({ version, history }: StepFile, file: SavedFile, movedTo?: string) => {
    const { path, id } = file;
    const [lastVersion] = version.parents;
    if (lastVersion === undefined || isInside(path, ".nido")) return;
    const item: DeletedItem = {
      path,
      history,
      deletedIn: version.id,
      time: version.time,
      lastVersion,
      file,
    };
    if (id !== undefined) item.id = id;
    if (movedTo !== undefined) item.probablyMovedTo = movedTo;
    // The last one deleted goes to the end.
    deleted.delete(id ?? `/${path}`);
    deleted.set(id ?? `/${path}`, item);
  };

  const steps = nestSteps(versions);
  for (const { files: changed } of steps) {
    for (const one of changed) {
      const { file } = one;
      const before = file.guessed && file.from !== undefined && files.get(file.from);
      if (before) add(one, before, file.path);
      if (file.what === "deleted" && !file.left) add(one, file);
    }
    for (const { file } of changed.filter(isLive)) {
      files.set(file.path, file);
      deleted.delete(`/${file.path}`);
      if (file.id !== undefined) deleted.delete(file.id);
    }
  }
  // A copy with the same ID can be deleted while the other file is still there.
  for (const { file } of filesAfter(steps).values()) {
    if (file.id !== undefined) deleted.delete(file.id);
  }
  return [...deleted.values()].reverse();
}
