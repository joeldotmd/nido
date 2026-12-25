import { basename, dirname, join, resolve, sep } from "node:path";
import { fileErrorCode, plainFileErrorReason } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { isGitName, isInternalPath, isNidoName } from "../filesystem/nest-exclusions.js";
import { inspectPathChain } from "../filesystem/path-safety.js";
import { readRecordText, type RecordFileSystem } from "../filesystem/regular-file.js";
import { hasGitMarker } from "../content/git-repository.js";
import { findNidoNestRoot } from "../content/nido-roots.js";
import { NestMetadataSchema, type NestMetadata } from "../setup/execution/metadata.js";
import type { NestPurpose } from "../setup/types.js";
import { createId } from "../utils/id.js";
import {
  findNestTopFolders,
  NEST_TOP_FOLDER_NAMES,
  type NestTopFolderName,
} from "./nest-top-folders.js";

/**
 * Makes an existing folder a Nest without knowing about a Home: the checks, the writes and their
 * undo. Who may do it, and adding the Nest to a Home's list, are up to the caller.
 */

export type AdoptFolderFileSystem = RecordFileSystem &
  Pick<FileSystem, "readdir"> &
  Required<
    Pick<FileSystem, "mkdirExclusive" | "writeTextExclusive" | "removeFile" | "removeDirectory">
  >;

/** What the checks read. They write nothing, so a caller can run them with a read-only one. */
export type AdoptFolderCheckFileSystem = RecordFileSystem & Pick<FileSystem, "readdir">;

export type AdoptFolderRefusal =
  | "not-found"
  | "not-a-folder"
  | "symlink"
  | "home-top"
  | "inside-excluded"
  | "inside-nest"
  | "holds-nest"
  | "invalid-nest-json"
  | "top-folder-not-a-folder"
  | "top-folders-differ-in-capitals"
  | "unreadable";

/** A folder that can't become a Nest. Nothing was written. */
export class AdoptFolderError extends Error {
  constructor(
    readonly code: AdoptFolderRefusal,
    readonly folder: string,
    /** Why, as a clause that completes "Unable to adopt `folder`: …". */
    readonly reason: string,
  ) {
    super(`Unable to adopt \`${folder}\`: ${reason}`);
    this.name = "AdoptFolderError";
  }
}

/** One thing a run writes, as a path relative to the folder. */
export type AdoptFolderWrite = { kind: "folder" | "file"; path: string };

export type AdoptFolderPlan = {
  /** The folder, as an absolute path. */
  folder: string;
  /** What `.nido/nest.json` holds after the run. */
  nest: NestMetadata;
  /** A valid `nest.json` is already there, and stays as it is. */
  keptNestJson: boolean;
  /** What the run writes, in order. Empty when the folder is a Nest already. */
  writes: AdoptFolderWrite[];
  /** The Nest's inbox and archive: an existing folder in whatever capitals, or the one to create. */
  topFolders: Record<NestTopFolderName, { name: string; exists: boolean }>;
  /** The folder holds a `.git` of its own. */
  repository: boolean;
  /** Folders below it that hold a `.git`, relative to it. */
  nestedRepositories: string[];
  /** Syncthing syncs the folder: it holds `.stfolder`. */
  syncthing: boolean;
};

export type AdoptFolderInput = {
  folder: string;
  /** For a new `nest.json`. A valid one that's there keeps its own. */
  displayName: string;
  purpose: NestPurpose;
  /** For a new `nest.json`: the layout setup's preset chose. */
  layout?: NestMetadata["layout"];
  /** The command a refusal tells the person to run again. Defaults to `nido nest adopt`. */
  command?: string;
};

/**
 * Returns what a run would write, and writes nothing. Every refusal is an `AdoptFolderError`,
 * including anything it can't read. The symlink check covers the folder, its parent and its
 * parent's parent. The search for Nests below skips `.nido` and `.git`. An `inbox` or `archive`
 * that's already there, in any capitals, must be a folder with no twin that differs only in
 * capitals.
 */
export async function checkAdoptFolder(
  input: AdoptFolderInput,
  options: { fs?: AdoptFolderCheckFileSystem; idFactory?: () => string } = {},
): Promise<AdoptFolderPlan> {
  try {
    return await runChecks(input, options);
  } catch (error) {
    const code = fileErrorCode(error);
    if (error instanceof AdoptFolderError || code === undefined) throw error;
    const path: unknown = Reflect.get(error as object, "path");
    const unread = typeof path === "string" ? path : resolve(input.folder);
    throw new AdoptFolderError(
      "unreadable",
      resolve(input.folder),
      `\`${unread}\` can't be read (${plainFileErrorReason(error)}).`,
    );
  }
}

async function runChecks(
  input: AdoptFolderInput,
  options: { fs?: AdoptFolderCheckFileSystem; idFactory?: () => string },
): Promise<AdoptFolderPlan> {
  const fs = options.fs ?? nodeFileSystem;
  const folder = resolve(input.folder);
  const refuse = (code: AdoptFolderRefusal, reason: string) =>
    new AdoptFolderError(code, folder, reason);

  const entry = await fs.stat(folder);
  if (!entry) throw refuse("not-found", "it doesn't exist.");
  const chain = await inspectPathChain(fs, dirname(folder), basename(folder));
  if (chain && chain.kind.includes("symlink")) {
    throw refuse("symlink", `\`${chain.path}\` is a symlink.`);
  }
  if (entry.kind !== "directory") throw refuse("not-a-folder", "it isn't a folder.");
  if (isInternalPath(folder.split(sep).join("/"))) {
    throw refuse("inside-excluded", "it's inside a `.nido` or `.git` folder.");
  }
  // Before anything is read inside it: a file named `.nido` would fail those reads.
  const dotNido = await fs.stat(join(folder, ".nido"));
  if (dotNido && dotNido.kind !== "directory") {
    throw refuse("invalid-nest-json", "its `.nido` isn't a folder.");
  }
  if ((await fs.stat(join(folder, ".nido", "home.json")))?.kind === "file") {
    throw refuse("home-top", "it's the top folder of a Home.");
  }
  const nestAbove = await findNidoNestRoot(dirname(folder), fs);
  if (nestAbove && nestAbove !== folder) {
    throw refuse("inside-nest", `it's inside the Nest at \`${nestAbove}\`.`);
  }
  const below = await scanBelow(folder, fs);
  if (below.nests.length > 0) {
    throw refuse("holds-nest", `it holds the Nest at \`${below.nests[0]}\`.`);
  }

  const existing = await readExistingNest(folder, fs, refuse);

  const { folders, problems } = await findNestTopFolders(folder, fs);
  const problem = problems[0];
  if (problem?.kind === "not-a-folder") {
    throw refuse(
      "top-folder-not-a-folder",
      `\`${problem.name}\` isn't a folder. A Nest's ${problem.name.toLowerCase()} must be one.`,
    );
  }
  if (problem?.kind === "names-differ-in-capitals") {
    const names = problem.names.map((name) => `\`${name}/\``);
    const two = names.length === 2;
    throw refuse(
      "top-folders-differ-in-capitals",
      `${names.slice(0, -1).join(", ")}${two ? "" : ","} and ${names.at(-1)} differ only in capitals, so the Nest would break on Windows and macOS. Move what's in ${two ? "one into the other" : "the others into one of them"}, remove the empty ${two ? "one" : "ones"}, then run \`${input.command ?? "nido nest adopt"}\` again.`,
    );
  }

  const writes: AdoptFolderWrite[] = [];
  if (!dotNido) writes.push({ kind: "folder", path: ".nido" });
  const topFolders = {} as AdoptFolderPlan["topFolders"];
  for (const name of NEST_TOP_FOLDER_NAMES) {
    const found = folders[name];
    topFolders[name] = { name: found ?? name, exists: found !== null };
    if (!found) writes.push({ kind: "folder", path: name });
  }
  const nest = existing ?? {
    version: 1 as const,
    id: (options.idFactory ?? createId)(),
    displayName: input.displayName,
    purpose: input.purpose,
    ...(input.layout && { layout: input.layout }),
  };
  if (!existing) writes.push({ kind: "file", path: ".nido/nest.json" });

  return {
    folder,
    nest,
    keptNestJson: existing !== null,
    writes,
    topFolders,
    repository: await hasGitMarker(folder, fs),
    nestedRepositories: below.repositories,
    syncthing: (await fs.stat(join(folder, ".stfolder"))) !== null,
  };
}

async function readExistingNest(
  folder: string,
  fs: AdoptFolderCheckFileSystem,
  refuse: (code: AdoptFolderRefusal, reason: string) => AdoptFolderError,
): Promise<NestMetadata | null> {
  let text: string | null;
  try {
    text = await readRecordText(fs, join(folder, ".nido", "nest.json"));
  } catch {
    throw refuse("invalid-nest-json", "its `.nido/nest.json` isn't a regular file.");
  }
  if (text === null) return null;
  try {
    const parsed = NestMetadataSchema.safeParse(JSON.parse(text));
    if (parsed.success) return parsed.data;
  } catch {
    // Not JSON: refused below, as invalid.
  }
  throw refuse("invalid-nest-json", "its `.nido/nest.json` isn't valid. Fix it or move it away.");
}

/** The Nests and repositories below `folder`, relative to it, never looking in `.nido` or `.git`. */
async function scanBelow(
  folder: string,
  fs: AdoptFolderCheckFileSystem,
): Promise<{ nests: string[]; repositories: string[] }> {
  const nests: string[] = [];
  const repositories: string[] = [];
  async function walk(dir: string, relative: string): Promise<void> {
    for (const name of (await fs.readdir(dir)).sort()) {
      if (isNidoName(name) || isGitName(name)) continue;
      const path = join(dir, name);
      if ((await fs.stat(path))?.kind !== "directory") continue;
      const childRelative = relative ? `${relative}/${name}` : name;
      if ((await fs.stat(join(path, ".nido", "nest.json")))?.kind === "file") {
        nests.push(childRelative);
      }
      if (await hasGitMarker(path, fs)) repositories.push(childRelative);
      await walk(path, childRelative);
    }
  }
  await walk(folder, "");
  return { nests, repositories };
}

/** What a run wrote, as absolute paths in the order written, so the caller can undo it. */
export type AdoptFolderWritten = { folder: string; paths: AdoptFolderWrite[] };

/**
 * Makes the missing folders, then `nest.json` last, each only if nothing is there yet. If a write
 * fails, it undoes what this call made and throws.
 */
export async function writeAdoptFolder(
  plan: AdoptFolderPlan,
  fs: AdoptFolderFileSystem = nodeFileSystem,
): Promise<AdoptFolderWritten> {
  const written: AdoptFolderWritten = { folder: plan.folder, paths: [] };
  try {
    for (const write of plan.writes) {
      const path = join(plan.folder, write.path);
      if (write.kind === "folder") await fs.mkdirExclusive(path);
      else await fs.writeTextExclusive(path, JSON.stringify(plan.nest, null, 2));
      written.paths.push(write);
    }
    return written;
  } catch (error) {
    await undoAdoptFolder(written, fs);
    throw error;
  }
}

/**
 * Undoes only what this run made, newest first. A folder that isn't empty any more stays. Returns
 * what it couldn't remove.
 */
export async function undoAdoptFolder(
  written: AdoptFolderWritten,
  fs: AdoptFolderFileSystem = nodeFileSystem,
): Promise<string[]> {
  const left: string[] = [];
  for (const write of [...written.paths].reverse()) {
    const path = join(written.folder, write.path);
    try {
      if (write.kind === "file") await fs.removeFile(path);
      else await fs.removeDirectory(path);
    } catch {
      left.push(write.path);
    }
  }
  return left;
}
