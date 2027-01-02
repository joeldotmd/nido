import type { HistoryKind } from "../save-rules.js";
import { FoldersBack, type NestStep, type StepFile } from "./nest-steps.js";
import type { SavedVersion } from "./saved-version.js";

export type FolderVersion = {
  version: SavedVersion;
  history: HistoryKind;
  /** The folder's path in this version. */
  path: string;
  /** What changed inside. One save can have files in both histories. */
  files: StepFile[];
  /** Where the folder was before. `guessed` means that Git only guessed the moves of its files. */
  from?: string;
  guessed?: true;
};

/** A file with the folder's own path isn't in the folder. */
export const isBelow = (path: string, folder: string) => path.startsWith(`${folder}/`);

/** Where the folder can have been before a step: by its ID record, or by the files that moved. */
function folderBefore(
  files: readonly StepFile[],
  path: string,
): { from: string; guessed: boolean; byRecord: boolean } | null {
  const record = files.find(({ file }) => file.record?.path === path && file.record.from);
  if (record?.file.record?.from) {
    return { from: record.file.record.from, guessed: false, byRecord: true };
  }

  const moved = files.flatMap(({ file: { path: to, from, guessed } }) =>
    from !== undefined && isBelow(to, path) && !isBelow(from, path)
      ? [{ inside: to.slice(path.length), from, guessed: guessed === true }]
      : [],
  );
  const [first] = moved;
  if (!first?.from.endsWith(first.inside)) return null;
  const from = first.from.slice(0, -first.inside.length);
  if (from === "" || moved.some((one) => one.from !== from + one.inside)) return null;
  return { from, guessed: moved.some(({ guessed }) => guessed), byRecord: false };
}

/** Every save that changed something in the folder, the newest first. */
export function folderVersions(steps: readonly NestStep[], newestPath: string): FolderVersion[] {
  const found: FolderVersion[] = [];
  const folders = new FoldersBack(steps);
  let path = newestPath;
  for (let count = steps.length - 1; count >= 0; count -= 1) {
    const all = steps[count]?.files ?? [];
    const isIn = (one: string | undefined) => one !== undefined && isBelow(one, path);
    const files = all.filter(({ file }) => isIn(file.path) || isIn(file.from));
    const moved = folderBefore(all, path);
    const stays = moved !== null && folders.has(moved.from);
    folders.back();
    // A folder that stays, or that was there before, only gave or took some files.
    const isMove = moved?.byRecord || (!stays && !folders.has(path));
    const before = isMove ? moved : null;
    const shown = files.find(({ history }) => history === "main") ?? files[0] ?? all[0];
    if (!shown || (files.length === 0 && !before)) continue;
    const { version, history } = shown;
    const one: FolderVersion = { version, history, path, files };
    if (before) one.from = before.from;
    if (before?.guessed) one.guessed = true;
    found.push(one);
    path = before?.from ?? path;
  }
  return found.sort((a, b) =>
    a.version.time < b.version.time ? 1 : a.version.time > b.version.time ? -1 : 0,
  );
}
