/** One line of a lookup file: what one version says about itself, and which files it changed. */
import { isPlainObject } from "../../settings/settings-evaluate.js";
import type { VersionChange } from "../save-message.js";

export type SavedFile = {
  /** The Nest path. */
  path: string;
  what: "added" | "changed" | "deleted";
  /** Where Git keeps the content. For a deleted file, the content it had. */
  object: string;
  /** In bytes. */
  size: number;
  /** A symbolic link. Its content is the path it points to. */
  link?: true;
  /** The item's ID, if it has one. For a deleted file, the ID it had. */
  id?: string;
  /** Where the file was before. It's certain by the item's ID or by exactly equal content. */
  from?: string;
  /** Git only guessed `from`, because the contents are alike. */
  guessed?: true;
  /** The rule that left the file out. It wasn't deleted from the Nest. */
  left?: string;
  /** What an ID record under `.nido/content/` says, and which path it gave before. */
  record?: { id: string; path: string; from?: string };
};

export type SavedVersion = {
  v: 1;
  /** The version's Git ID. */
  id: string;
  /** The versions before it. A version that joins two histories has two. */
  parents: string[];
  time: string;
  name: string;
  reason?: string;
  /** The same for the main and the device-only version of one save. */
  save?: string;
  device?: string;
  deviceName?: string;
  client?: string;
  note?: string;
  changes?: VersionChange[];
  /** How many files moved to the device-only history. The main history doesn't name them. */
  movedToDeviceOnly?: number;
  /** Nido didn't write this version. */
  imported?: true;
  files: SavedFile[];
};

export const lookupLine = (version: SavedVersion) => `${JSON.stringify(version)}\n`;

const WHATS: ReadonlySet<unknown> = new Set(["added", "changed", "deleted"]);
const isText = (value: unknown) => typeof value === "string";
const isGitId = (value: unknown) => typeof value === "string" && /^[0-9a-f]{40}$/u.test(value);
const isTime = (value: unknown) =>
  typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value);

function isSavedFile(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const { path, what, object, size } = value;
  const isNamed = isText(path) && path !== "" && WHATS.has(what);
  return isNamed && isGitId(object) && Number.isInteger(size) && Number(size) >= 0;
}

/**
 * Only Nido writes these lines, so this looks for damage and for another format. It checks what a
 * version needs, and not the optional fields: a full schema check would take much longer.
 */
function isSavedVersion(value: unknown): value is SavedVersion {
  if (!isPlainObject(value) || value.v !== 1) return false;
  const { id, parents, time, name, files } = value;
  if (!isGitId(id) || !isTime(time) || !isText(name)) return false;
  return (
    Array.isArray(parents) &&
    parents.every(isGitId) &&
    Array.isArray(files) &&
    files.every(isSavedFile)
  );
}

function parseLine(line: string): SavedVersion | null {
  try {
    const value: unknown = JSON.parse(line);
    return isSavedVersion(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * The versions of a lookup file, the oldest first. Null when a line can't be used. What follows the
 * last line break is left out: it's still being written, or a crash cut it short.
 */
export function parseLookup(text: string): SavedVersion[] | null {
  const lines = text.split("\n").slice(0, -1);
  const known = new Set<string>();
  const versions: SavedVersion[] = [];
  for (const line of lines) {
    const version = parseLine(line);
    // Each version comes after the ones before it, so a missing line shows.
    if (!version || !version.parents.every((parent) => known.has(parent))) return null;
    known.add(version.id);
    versions.push(version);
  }
  return versions;
}
