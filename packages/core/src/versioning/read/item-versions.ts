/** Follows one item back through the versions of its Nest. */
import type { HistoryKind } from "../save-rules.js";
import { folderVersions, isBelow, type FolderVersion } from "./folder-versions.js";
import { filesAfter, isLive, nestSteps, type NestStep, type StepFile } from "./nest-steps.js";
import type { NestVersions } from "./version-lookup.js";

/** An item by its Nest path, its ID, or both. The path can be one from before it was deleted. */
export type ItemQuery = {
  path?: string | undefined;
  id?: string | undefined;
  /** With `path`: the item that this version deleted there, even when a newer one has the path. */
  deletedIn?: string | undefined;
};

export type FileVersion = StepFile & {
  /** False for a move alone, and when the file left the version. */
  hasNewContent: boolean;
};

/** The newest version comes first. */
export type ItemVersions =
  | {
      kind: "file";
      versions: FileVersion[];
      /** Another file had the same ID at the same time. Its versions are left out. */
      hasDuplicateId: boolean;
      /** Another item was at the same path before. Ask for it with this path and version. */
      earlier: { path: string; history: HistoryKind; deletedIn: string } | null;
    }
  | { kind: "folder"; versions: FolderVersion[] };

/** Where to start: a file that's there after the first `count` steps, or a folder. */
type Start = {
  kind: "file" | "folder";
  path: string;
  id?: string | undefined;
  count: number;
  /** The version that deleted the file. */
  deletion?: StepFile;
};

const isAfter = (a: StepFile, b: StepFile) => a.version.time > b.version.time;
function beforeDeletion(deletion: StepFile, count: number): Start {
  const { path, id } = deletion.file;
  return { kind: "file", path, id, count, deletion };
}

/** The item that a version deleted at a path, or that Git only guessed it moved from there. */
function findDeleted(steps: readonly NestStep[], path: string, version: string): Start | null {
  for (const [count, { files }] of steps.entries()) {
    const ofVersion = files.filter((one) => one.version.id === version);
    const deletion = ofVersion.find((one) => !isLive(one) && one.file.path === path);
    if (deletion) return beforeDeletion(deletion, count);
    if (ofVersion.some(({ file }) => file.from === path)) return { kind: "file", path, count };
  }
  return null;
}

function findById(
  steps: readonly NestStep[],
  now: ReadonlyMap<string, StepFile>,
  id: string,
  path: string | undefined,
): Start | null {
  const live = [...now.values()].filter(({ file }) => file.id === id);
  const file =
    live.find((one) => one.file.path === path) ??
    live.reduce<StepFile | null>((best, one) => (best && !isAfter(one, best) ? best : one), null);
  if (file) return { kind: "file", path: file.file.path, id, count: steps.length };
  for (let count = steps.length - 1; count >= 0; count -= 1) {
    const { files } = steps[count] ?? { files: [] };
    const deletion = files.find((one) => !isLive(one) && one.file.id === id);
    if (deletion) return beforeDeletion(deletion, count);
    const record = files.find((one) => one.file.record?.id === id)?.file.record;
    // The record can be newer than any version of the file itself.
    if (record) {
      const kind = now.has(record.path) ? "file" : "folder";
      return { kind, path: record.path, id, count: steps.length };
    }
  }
  return null;
}

/** Goes on from a path that a file moved to, until the newest version or until it's deleted. */
function goForward(steps: readonly NestStep[], from: number, moved: string): Start {
  let path = moved;
  for (let count = from; count < steps.length; count += 1) {
    const { files } = steps[count] ?? { files: [] };
    const next = files.find(({ file }) => file.from === path);
    const deletion = files.find((one) => !isLive(one) && one.file.path === path);
    if (next) path = next.file.path;
    else if (deletion) return beforeDeletion(deletion, count);
  }
  return { kind: "file", path, count: steps.length };
}

function findByPath(
  steps: readonly NestStep[],
  now: ReadonlyMap<string, StepFile>,
  path: string,
): Start | null {
  const atEnd = { path, count: steps.length };
  const file = now.get(path);
  if (file) return { kind: "file", ...atEnd, id: file.file.id };
  if ([...now.keys()].some((one) => isBelow(one, path))) return { kind: "folder", ...atEnd };
  for (let count = steps.length - 1; count >= 0; count -= 1) {
    const { files } = steps[count] ?? { files: [] };
    const deletion = files.find((one) => !isLive(one) && one.file.path === path);
    if (deletion) return beforeDeletion(deletion, count);
    const moved = files.find((one) => one.file.from === path);
    if (moved) return goForward(steps, count + 1, moved.file.path);
    const record = files.find((one) => one.file.record?.from === path)?.file.record;
    if (record) return findById(steps, now, record.id, undefined);
    if (files.some(({ file: one }) => isBelow(one.path, path) || isBelow(one.from ?? "", path))) {
      return { kind: "folder", ...atEnd };
    }
  }
  return null;
}

type FileHistory = Omit<Extract<ItemVersions, { kind: "file" }>, "kind">;

function followFile(steps: readonly NestStep[], start: Start): FileHistory {
  const found: StepFile[] = [];
  let { id } = start;
  let hasDuplicateId = false;
  let earlier: FileHistory["earlier"] = null;
  /** Null when the path belonged to another item before. Only the ID can lead further back then. */
  let path: string | null = start.path;
  /** How many steps there were when the file was added, while going through what's older. */
  let addedAt: number | null = null;
  /** Where files with the same ID were deleted later. */
  const deletedCopies = new Set<string>();

  const isOther = ({ file }: StepFile) =>
    id !== undefined && file.id !== undefined && file.id !== id;
  const endPath = ({ version, history, file }: StepFile) => {
    if (file.what === "deleted") {
      earlier ??= { path: file.path, history, deletedIn: version.id };
    }
    path = null;
  };
  const take = (one: StepFile, step: NestStep, count: number) => {
    const { file } = one;
    found.push(one);
    id ??= file.id;
    addedAt = file.what === "added" ? count + 1 : null;
    path = file.from ?? file.path;
    if (addedAt === null) return;
    const before = step.files.find(
      (other) =>
        other !== one && (other.file.from === path || (!isLive(other) && other.file.path === path)),
    );
    if (before) endPath(before);
  };

  if (start.deletion) found.push(start.deletion);
  for (let count = start.count - 1; count >= 0; count -= 1) {
    const step = steps[count];
    if (!step) continue;
    const here = step.files.filter(({ file }) => file.path === path);
    const live = here.find(isLive);
    const withId = step.files.filter(({ file }) => id !== undefined && file.id === id);

    if (addedAt === null) {
      for (const copy of withId.filter((one) => one !== live)) {
        if (isLive(copy)) hasDuplicateId = true;
        else deletedCopies.add(copy.file.path);
      }
      if (live && !isOther(live)) take(live, step, count);
      else if (live) {
        // The path got another ID without being deleted.
        path = null;
        addedAt = count + 1;
      }
      continue;
    }

    // Not there yet, but it can have been there before: deleted and restored, or left out by a rule.
    const deletion = withId.find((one) => !isLive(one));
    const sameId = withId.find(isLive);
    if (deletion) take(deletion, step, count);
    else if (sameId) {
      const original = sameId.file.path;
      if (original !== path && filesAfter(steps, addedAt).has(original)) {
        hasDuplicateId = true;
        // The other one goes on by itself, unless this copy replaced it.
        if (!deletedCopies.has(original)) break;
      }
      take(sameId, step, count);
    } else {
      const before = here[0] ?? step.files.find(({ file }) => path !== null && file.from === path);
      if (!before) continue;
      const isSame = before === here[0] && (isLive(before) || before.file.left !== undefined);
      if (isSame && !isOther(before)) take(before, step, count);
      else endPath(before);
    }
    if (path === null && id === undefined) break;
  }
  return { versions: withNewContent(found), hasDuplicateId, earlier };
}

/** Sorts by time, because two joined histories can overlap, and tells moves from new content. */
function withNewContent(found: StepFile[]): FileVersion[] {
  const sorted = found.toSorted((a, b) => (isAfter(a, b) ? -1 : isAfter(b, a) ? 1 : 0));
  let last: string | null = null;
  const versions = sorted.reverse().map((one): FileVersion => {
    const hasNewContent = isLive(one) && one.file.object !== last;
    if (isLive(one)) last = one.file.object;
    return { ...one, hasNewContent };
  });
  return versions.reverse();
}

/** Null when no version ever had such an item. */
export function findItemVersions(
  versions: NestVersions,
  { path, id, deletedIn }: ItemQuery,
): ItemVersions | null {
  const steps = nestSteps(versions);
  const now = filesAfter(steps);
  let start: Start | null = null;
  if (path !== undefined && deletedIn !== undefined) start = findDeleted(steps, path, deletedIn);
  else {
    if (id !== undefined) start = findById(steps, now, id, path);
    if (path !== undefined) start ??= findByPath(steps, now, path);
  }
  if (!start) return null;
  if (start.kind === "folder") {
    return { kind: "folder", versions: folderVersions(steps, start.path) };
  }
  return { kind: "file", ...followFile(steps, start) };
}
