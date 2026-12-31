/** Works out what happened to each file of a version from what Git says changed. */
import type { SavedFile } from "./saved-version.js";

/** A file on one side of a change. */
export type FileSide = { path: string; object: string; size: number; link: boolean; id?: string };

export type FileChange = {
  before: FileSide | null;
  after: FileSide | null;
  /** Git took `before` for the earlier place of `after`. */
  isMove: boolean;
};

/** What Git calls an empty file. */
export const NO_CONTENT = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391";

function savedFile(side: FileSide, what: SavedFile["what"]): SavedFile {
  const { path, object, size, link, id } = side;
  const file: SavedFile = { path, what, object, size };
  if (link) file.link = true;
  if (id !== undefined) file.id = id;
  return file;
}

const hasOtherId = (before: FileSide, after: FileSide) =>
  before.id !== undefined && after.id !== undefined && before.id !== after.id;

export function countObjects(sides: Iterable<FileSide>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { object } of sides) counts.set(object, (counts.get(object) ?? 0) + 1);
  return counts;
}

/**
 * The item's ID decides what moved. Without one, exactly equal content does, if no other file has
 * the same. Anything else stays Git's guess.
 */
export function changedFiles(changes: readonly FileChange[]): SavedFile[] {
  const files: SavedFile[] = [];
  const added: { after: FileSide; guess: string | null }[] = [];
  const removed = new Map<string, FileSide>();
  for (const { before, after, isMove } of changes) {
    if (before && after && !isMove && !hasOtherId(before, after)) {
      files.push(savedFile(after, "changed"));
      continue;
    }
    if (before) removed.set(before.path, before);
    if (after) added.push({ after, guess: isMove && before ? before.path : null });
  }

  const objectsBefore = countObjects(removed.values());
  const objectsAfter = countObjects(added.map(({ after }) => after));
  const removedById = new Map<string, FileSide[]>();
  for (const side of removed.values()) {
    if (side.id === undefined) continue;
    removedById.set(side.id, [...(removedById.get(side.id) ?? []), side]);
  }
  const move = (before: FileSide, after: FileSide, guessed: boolean) => {
    removed.delete(before.path);
    const file = savedFile(after, "changed");
    file.from = before.path;
    if (guessed) file.guessed = true;
    files.push(file);
  };
  const withoutId = added.filter(({ after, guess }) => {
    const same = (removedById.get(after.id ?? "") ?? []).filter(({ path }) => removed.has(path));
    const before = same.find(({ path }) => path === guess) ?? same[0];
    if (before) move(before, after, false);
    return !before;
  });
  for (const { after, guess } of withoutId) {
    const before = guess === null ? undefined : removed.get(guess);
    if (!before || hasOtherId(before, after)) {
      files.push(savedFile(after, "added"));
      continue;
    }
    const { object } = before;
    const isCertain =
      object === after.object &&
      object !== NO_CONTENT &&
      objectsBefore.get(object) === 1 &&
      objectsAfter.get(object) === 1;
    move(before, after, !isCertain);
  }
  for (const side of removed.values()) files.push(savedFile(side, "deleted"));
  const order = (file: SavedFile) => `${file.path}\0${file.what}`;
  return files.sort((a, b) => (order(a) < order(b) ? -1 : 1));
}
