/** Puts the versions of both histories in one line, so an item can be followed from one to the other. */
import type { HistoryKind } from "../save-rules.js";
import { NO_CONTENT } from "./changed-files.js";
import type { SavedFile, SavedVersion } from "./saved-version.js";
import type { NestVersions } from "./version-lookup.js";

/** What a version did to a file, and which history has it. */
export type StepFile = { version: SavedVersion; history: HistoryKind; file: SavedFile };

/** What one save changed in the Nest. */
export type NestStep = {
  files: StepFile[];
  /** Nido's first version after an older history that was joined. It lists every file again. */
  isNewStart: boolean;
};

type Save = { main?: SavedVersion; deviceOnly?: SavedVersion; isNewStart: boolean };

export const isLive = ({ file }: StepFile) => file.what !== "deleted";

const otherHistory = (history: HistoryKind) => (history === "main" ? "device-only" : "main");

/**
 * The saves, the oldest first. An older history that was joined comes before Nido's own first
 * version, even when both were written at the same time for a while.
 */
function inOneLine({ main, "device-only": deviceOnly }: NestVersions): Save[] {
  const byId = new Map(main.map((version) => [version.id, version]));
  const own = new Set<SavedVersion>();
  for (let one = main.at(-1); one; one = byId.get(one.parents[0] ?? "")) own.add(one);
  const older = main.filter((version) => !own.has(version));
  const line: Save[] = older.map((version) => ({ main: version, isNewStart: false }));

  const mainSaves = new Set([...own].flatMap(({ save }) => save ?? []));
  const places = new Map(deviceOnly.map(({ save }, place) => [save, place]));
  let next = 0;
  const addDeviceOnly = (isBefore: (version: SavedVersion, place: number) => boolean) => {
    for (let one = deviceOnly[next]; one && isBefore(one, next); one = deviceOnly[(next += 1)]) {
      line.push({ deviceOnly: one, isNewStart: false });
    }
  };
  for (const version of [...own].reverse()) {
    const isNewStart = older.length > 0 && version.parents.length === 0;
    const place = version.save === undefined ? undefined : places.get(version.save);
    if (place === undefined || place < next) {
      addDeviceOnly(({ save, time }) => !mainSaves.has(save ?? "") && time <= version.time);
      line.push({ main: version, isNewStart });
      continue;
    }
    addDeviceOnly((_, at) => at < place);
    const same = deviceOnly[next];
    next += 1;
    line.push(
      same ? { main: version, deviceOnly: same, isNewStart } : { main: version, isNewStart },
    );
  }
  addDeviceOnly(() => true);
  return line;
}

/**
 * Connects a file that left one history with the one that the same save added to the other: by the
 * item's ID, or by exactly equal content that no other file here has.
 */
function joinMoves(files: StepFile[]): StepFile[] {
  const left = files.filter((one) => !isLive(one));
  const added = files.filter(({ file }) => file.what === "added");
  const byId = new Map(left.map((one) => [one.file.id, one]));
  const [byObject, counts] = [new Map<string, StepFile>(), new Map<string, number>()];
  for (const one of left) byObject.set(one.file.object, one);
  for (const { file } of [...left, ...added]) {
    counts.set(file.object, (counts.get(file.object) ?? 0) + 1);
  }
  const movedFrom = new Map<StepFile, StepFile>();
  for (const to of added) {
    const { id, object } = to.file;
    const same = id === undefined ? undefined : byId.get(id);
    const equal = byObject.get(object);
    // One that left and one that was added.
    const isOnlyPair = object !== NO_CONTENT && counts.get(object) === 2;
    const hasOtherId = id !== undefined && equal?.file.id !== undefined;
    const from = same ?? (isOnlyPair && !hasOtherId ? equal : undefined);
    if (from && from.history !== to.history) movedFrom.set(to, from);
  }
  const gone = new Set(movedFrom.values());
  return files.flatMap((one) => {
    const from = movedFrom.get(one)?.file.path;
    if (gone.has(one)) return [];
    if (from === undefined) return [one];
    return [{ ...one, file: { ...one.file, what: "changed" as const, from } }];
  });
}

/** What each save changed, the oldest first. A file that's in both histories counts once. */
export function nestSteps(versions: NestVersions): NestStep[] {
  const paths = { main: new Set<string>(), "device-only": new Set<string>() };
  const recordPaths = new Map<string, string>();
  return inOneLine(versions).map(({ main, deviceOnly, isNewStart }) => {
    const all: StepFile[] = [];
    for (const file of main?.files ?? [])
      if (main) all.push({ version: main, history: "main", file });
    for (const file of deviceOnly?.files ?? []) {
      if (deviceOnly) all.push({ version: deviceOnly, history: "device-only", file });
    }
    if (isNewStart) paths.main.clear();
    const wasInOther = new Set(
      all.filter(({ history, file }) => paths[otherHistory(history)].has(file.path)),
    );
    for (const { history, file } of all) {
      if (file.from !== undefined) paths[history].delete(file.from);
      if (file.what === "deleted") paths[history].delete(file.path);
    }
    for (const one of all) if (isLive(one)) paths[one.history].add(one.file.path);

    const inMain = new Set(
      all.flatMap(({ history, file }) =>
        history === "main" ? [`${file.what === "deleted"} ${file.path}`] : [],
      ),
    );
    const files = all.flatMap((one): StepFile[] => {
      const { history, file } = one;
      if (history === "device-only" && inMain.has(`${file.what === "deleted"} ${file.path}`))
        return [];
      // The other history still has it, or has it by now.
      if (!isLive(one)) return paths[otherHistory(history)].has(file.path) ? [] : [one];
      const joined = { ...file };
      if (file.what === "added" && wasInOther.has(one)) joined.what = "changed";
      if (file.record) {
        const { id, path } = file.record;
        const from = file.record.from ?? recordPaths.get(id);
        joined.record = from === undefined || from === path ? { id, path } : { id, path, from };
        recordPaths.set(id, path);
      }
      return [{ ...one, file: joined }];
    });
    return { files: main && deviceOnly ? joinMoves(files) : files, isNewStart };
  });
}

/**
 * Whether a folder had files, going back step by step from the newest. It goes through the steps
 * only once, because a Nest can have tens of thousands.
 */
export class FoldersBack {
  /** How many files each folder has, with everything inside. */
  private readonly counts = new Map<string, number>();
  /** What each step added and removed, the oldest first. */
  private readonly changes: { added: string[]; removed: string[] }[] = [];

  constructor(steps: readonly NestStep[]) {
    const files = new Map<string, HistoryKind>();
    for (const { files: changed, isNewStart } of steps) {
      const before = new Set<string>();
      const remove = (path: string) => {
        if (files.delete(path)) before.add(path);
      };
      if (isNewStart) for (const [path, history] of files) if (history === "main") remove(path);
      for (const { file } of changed) {
        if (file.from !== undefined) remove(file.from);
        if (file.what === "deleted") remove(file.path);
      }
      const added: string[] = [];
      for (const { file, history } of changed.filter(isLive)) {
        // Removed and added again changes nothing.
        if (!before.delete(file.path) && !files.has(file.path)) added.push(file.path);
        files.set(file.path, history);
      }
      this.changes.push({ added, removed: [...before] });
    }
    for (const path of files.keys()) this.count(path, 1);
  }

  has(folder: string): boolean {
    return (this.counts.get(folder) ?? 0) > 0;
  }

  /** Goes back to before the newest step that's left. */
  back(): void {
    const { added = [], removed = [] } = this.changes.pop() ?? {};
    for (const path of added) this.count(path, -1);
    for (const path of removed) this.count(path, 1);
  }

  private count(path: string, by: number): void {
    for (let end = path.lastIndexOf("/"); end > 0; end = path.lastIndexOf("/", end - 1)) {
      const folder = path.slice(0, end);
      this.counts.set(folder, (this.counts.get(folder) ?? 0) + by);
    }
  }
}

/** The files that the Nest had after the first `count` steps, each as it was last changed. */
export function filesAfter(
  steps: readonly NestStep[],
  count = steps.length,
): Map<string, StepFile> {
  const files = new Map<string, StepFile>();
  for (const { files: changed, isNewStart } of steps.slice(0, count)) {
    if (isNewStart) {
      for (const [path, { history }] of files) if (history === "main") files.delete(path);
    }
    for (const { file } of changed) {
      if (file.from !== undefined) files.delete(file.from);
      if (file.what === "deleted") files.delete(file.path);
    }
    for (const one of changed) if (isLive(one)) files.set(one.file.path, one);
  }
  return files;
}
