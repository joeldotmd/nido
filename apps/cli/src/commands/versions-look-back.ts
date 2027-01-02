/** `nido versions list`, `show` and `diff`. They only read. */
import { posix } from "node:path";
import {
  decodeText,
  fileErrorCode,
  plainFileErrorReason,
  replaceControlCharacters,
} from "@nido/core";
import {
  compareFiles,
  type ComparedFile,
  currentFileToCompare,
  type DifferentFile,
  findFileAt,
  findItemVersions,
  findVersions,
  ownerName,
  type FoundVersion,
  listCurrentFiles,
  listDeletedItems,
  listDifferentFiles,
  listFolderFiles,
  lookBackText,
  type NestVersions,
  newestPath,
  openVersioningForReading,
  readNestVersions,
  readSavedContent,
  savedFileToCompare,
  type VersioningReader,
  VersioningError,
} from "@nido/core/versioning";
import { displayPagedOutput } from "../ui/pager.js";
import { resultsOutput } from "../ui/results-output.js";
import { danger, heading, path as pathStyle, secondary, warning } from "../ui/style.js";
import { relativeNestPath } from "./content-catalog.js";
import {
  deletedEntry,
  type FileDifference,
  differenceLines,
  distinctIds,
  fileEntry,
  folderEntry,
  isNidoFile,
  nestEntry,
  shortId,
  textLines,
  timeline,
  versionLines,
} from "./versions-view.js";
import {
  commandFor,
  type HistoryNest,
  Refusal,
  requireHistoryNest,
  shellWord,
} from "./versions.js";

export const LOOK_BACK_ACTIONS = ["list", "show", "diff"] as const;

/** Paths are as typed. */
export type LookBack =
  | { action: "list"; path: string | undefined; deleted: boolean; limit: number }
  | { action: "show"; version: string; path: string | undefined }
  /** `against` is `current`, `previous` or the beginning of a version's ID. */
  | { action: "diff"; version: string; path: string | undefined; against: string };

export type LookBackDeps = {
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  /** The Nest named with `--nest`, for the commands it says to run. */
  nest: string | null;
  /** Writes exactly this, for a file as it was. */
  write: (content: string | Uint8Array) => void;
  /** Prints the lines, or opens the pager in a terminal that they don't fit in. */
  page: (
    lines: string[],
    options: { headerLines?: string[]; startAt: "top" | "bottom" },
  ) => Promise<unknown>;
  printError: (line: string) => void;
  /** Whether the output is a terminal. */
  isTerminal: boolean;
  closed?: AbortSignal;
  timeZone?: string;
};

type Opened = HistoryNest & { reader: VersioningReader; versions: NestVersions };

/** Larger text takes too long to read in a terminal. */
const TERMINAL_MAX_BYTES = 10 * 1024 ** 2;
/** Each file starts a few Git processes. */
const MAX_COMPARED_FILES = 100;

export async function runLookBack(request: LookBack, deps: LookBackDeps): Promise<boolean> {
  try {
    const nest = await requireHistoryNest("read versions", `nido versions ${request.action}`, deps);
    const reader = await openVersioningForReading(nest.homePath);
    const versions = await readNestVersions(reader, nest.facts.nestId).catch((error: unknown) => {
      // Nothing was ever saved in this Home.
      if (error instanceof VersioningError && error.code === "versions-missing") {
        return { main: [], "device-only": [] };
      }
      throw error;
    });
    const opened = { ...nest, reader, versions };
    if (request.action === "list") await list(opened, request, deps);
    else if (request.action === "show") await show(opened, request, deps);
    else await diff(opened, request, deps);
    return true;
  } catch (error) {
    deps.printError(danger(await failureText(error)));
    return false;
  }
}

async function failureText(error: unknown): Promise<string> {
  if (!(error instanceof VersioningError)) {
    return error instanceof Error ? error.message : String(error);
  }
  if (error.code !== "versions-private") return lookBackText.unreadable(error.code);
  return lookBackText.private(error.path === undefined ? null : await ownerName(error.path));
}

/** The Nest path, or undefined for the Nest itself. */
function nestPath(
  { nestRoot }: HistoryNest,
  typed: string | undefined,
  what: string,
  { cwd }: LookBackDeps,
): string | undefined {
  if (typed === undefined) return undefined;
  try {
    const path = relativeNestPath(nestRoot, typed, cwd);
    return path === "." ? undefined : path;
  } catch {
    throw new Refusal(lookBackText.outsideNest(what));
  }
}

const allVersions = ({ main, "device-only": deviceOnly }: NestVersions): FoundVersion[] =>
  [
    ...main.map((version): FoundVersion => ({ version, history: "main" })),
    ...deviceOnly.map((version): FoundVersion => ({ version, history: "device-only" })),
  ].sort((a, b) =>
    a.version.time < b.version.time ? 1 : a.version.time > b.version.time ? -1 : 0,
  );

async function list(
  nest: Opened,
  request: Extract<LookBack, { action: "list" }>,
  deps: LookBackDeps,
): Promise<void> {
  const { versions, facts } = nest;
  const path = nestPath(nest, request.path, `list versions of \`${request.path}\``, deps);
  const turnOn = facts.settings.enabled
    ? null
    : lookBackText.turnOn(commandFor("nido versions on", deps));
  const show = async <One>(
    all: readonly One[],
    entry: (one: One) => Parameters<typeof timeline>[0][number],
    count: (shown: number, total: number) => string,
    notes: string[] = [],
  ) => {
    const shown = all.slice(0, request.limit);
    const open = lookBackText.openVersion(commandFor("nido versions show <version>", deps));
    const last = request.deleted ? notes : [...notes, secondary(open)];
    const title = heading(request.deleted ? "Deleted items" : "Versions");
    await deps.page(
      [...timeline(shown.map(entry), deps.timeZone), ...last.flatMap((note) => ["", note])],
      {
        headerLines: [
          path === undefined ? title : `${title}  ${pathStyle(replaceControlCharacters(path))}`,
          secondary(count(shown.length, all.length)),
          "",
        ],
        startAt: "bottom",
      },
    );
  };
  const say = (line: string) => deps.page([secondary(line)], { startAt: "top" });

  const all = allVersions(versions);
  if (all.length === 0) {
    const next = turnOn ?? lookBackText.seeProgress(commandFor("nido versions status", deps));
    return void (await say(lookBackText.noVersions(facts.nestName, next)));
  }
  if (request.deleted) {
    const isWanted = (one: string) =>
      path === undefined || one === path || one.startsWith(`${path}/`);
    const deleted = listDeletedItems(versions).filter((item) => isWanted(item.path));
    if (deleted.length > 0) await show(deleted, deletedEntry, lookBackText.deletedItems);
    else await say(lookBackText.noDeletedItems(request.path ?? facts.nestName));
    return;
  }
  if (path === undefined) return show(all, nestEntry, lookBackText.versions);

  const item = findItemVersions(versions, { path });
  if (!item) await say(lookBackText.noVersions(request.path ?? path, turnOn));
  else if (item.kind === "folder") await show(item.versions, folderEntry, lookBackText.versions);
  else {
    const notes = item.hasDuplicateId ? [warning(lookBackText.sameId)] : [];
    if (item.earlier) {
      const { path: before, history, deletedIn } = item.earlier;
      const deletion = versions[history].find(({ id }) => id === deletedIn);
      const last = deletion?.parents[0];
      if (last !== undefined) {
        notes.push(secondary(lookBackText.earlierItem(before, shortId(last))));
      }
    }
    await show(item.versions, fileEntry, lookBackText.versions, notes);
  }
}

function requireVersion({ versions }: Opened, typed: string, deps: LookBackDeps): FoundVersion {
  if (/^[0-9a-f]{1,3}$/iu.test(typed)) throw new Refusal(lookBackText.shortVersion(typed));
  const [found, ...others] = findVersions(versions, typed);
  if (!found) {
    throw new Refusal(lookBackText.unknownVersion(typed, commandFor("nido versions list", deps)));
  }
  if (others.length === 0) return found;
  const choices = distinctIds([found, ...others].map(({ version }) => version.id));
  throw new Refusal(
    [lookBackText.severalVersions(typed), ...choices.map((id) => `  ${id}`)].join("\n"),
  );
}

async function show(
  nest: Opened,
  request: Extract<LookBack, { action: "show" }>,
  deps: LookBackDeps,
): Promise<void> {
  const found = requireVersion(nest, request.version, deps);
  const typed = request.path;
  const what = `show \`${typed}\``;
  const path = nestPath(nest, typed, what, deps);
  if (typed === undefined || path === undefined) {
    return void (await deps.page(versionLines(found, deps.timeZone), { startAt: "top" }));
  }
  const at = findFileAt(nest.versions, found, path);
  const { nestId } = nest.facts;
  if (at.kind !== "file") {
    const files = await listFolderFiles(nest.reader, nestId, nest.versions, found, path);
    if (files.size > 0) {
      const paths = [...files.keys()].sort();
      // Another program gets the exact paths.
      const shown = deps.isTerminal ? paths.map(replaceControlCharacters) : paths;
      return void (await deps.page(shown, { startAt: "top" }));
    }
  }
  if (at.kind === "folder") throw notInVersion(what, found, null);
  if (at.kind === "none") {
    const last =
      at.lastVersion && `nido versions show ${shortId(at.lastVersion)} ${shellWord(typed)}`;
    throw notInVersion(what, found, last && commandFor(last, deps));
  }
  const { file, history } = at;
  if (file.path !== path && file.path !== `${path}/page.md`) {
    deps.printError(secondary(lookBackText.wasAt(typed, replaceControlCharacters(file.path))));
  }
  const maxBytes = deps.isTerminal ? TERMINAL_MAX_BYTES : Infinity;
  const content = await readSavedContent(nest.reader, nestId, history, file, maxBytes);
  const copy = `> ${shellWord(`old-${posix.basename(file.path)}`)}`;
  const open = `nido versions show ${shortId(found.version.id)} ${shellWord(typed)}`;
  const saveCopy = `${commandFor(open, deps)} ${copy}`;
  if (content.kind === "too-large") {
    throw new Refusal(lookBackText.tooLarge(what, content.size, saveCopy));
  } else if (!deps.isTerminal) deps.write(content.bytes);
  else {
    const text = decodeText(content.bytes);
    if (text === null) throw new Refusal(lookBackText.notText(what, saveCopy));
    await deps.page(textLines(text), { startAt: "top" });
  }
}

const notInVersion = (what: string, { version }: FoundVersion, showLast: string | null) =>
  new Refusal(lookBackText.notInVersion(what, shortId(version.id), showLast));

type SideFile = { path: string; id?: string | undefined; content: ComparedFile };
type SideLookup = SideFile | "folder" | null;

/** The older side first. */
function sidesOf(
  nest: Opened,
  target: FoundVersion,
  against: string,
  deps: LookBackDeps,
): { before: FoundVersion; after: FoundVersion | "current"; title: string } {
  const id = shortId(target.version.id);
  if (against === "current") {
    return { before: target, after: "current", title: lookBackText.changesBetween(id, null) };
  }
  if (against === "previous") {
    const { history } = target;
    const [parent] = target.version.parents;
    const version = nest.versions[history].find((one) => one.id === parent);
    if (!version) {
      const show = commandFor(`nido versions show ${id}`, deps);
      throw new Refusal(lookBackText.noVersionBefore(id, show));
    }
    const title = lookBackText.changesBetween(shortId(version.id), id);
    return { before: { version, history }, after: target, title };
  }
  const other = requireVersion(nest, against, deps);
  const isOlder = other.version.time < target.version.time;
  const [before, after] = isOlder ? [other, target] : [target, other];
  const title = lookBackText.changesBetween(shortId(before.version.id), shortId(after.version.id));
  return { before, after, title };
}

function savedSide(nest: Opened, side: FoundVersion, path: string): SideLookup {
  const at = findFileAt(nest.versions, side, path);
  if (at.kind !== "file") return at.kind === "folder" ? "folder" : null;
  const { file, history } = at;
  const content = savedFileToCompare(nest.reader, nest.facts.nestId, history, file);
  return { path: file.path, id: file.id, content };
}

/** The file as it is now. An item with an ID is followed, also when another one has its path. */
async function currentSide(
  { nestRoot, versions }: Opened,
  path: string,
  before: SideFile | null,
  what: string,
): Promise<SideFile | null> {
  const open = async (place: string | null): Promise<SideFile | null> => {
    if (place === null) return null;
    try {
      const content = await currentFileToCompare(nestRoot, place);
      return content && { path: place, content };
    } catch (error) {
      const isSystem = fileErrorCode(error) !== undefined;
      const reason = isSystem ? plainFileErrorReason(error) : "it can't be opened";
      throw new Refusal(lookBackText.cannotOpenCurrent(what, reason));
    }
  };
  // Another item can have the older path by now, so this starts at the one that was typed.
  const openMoved = () => open(newestPath(versions, path, before?.id));
  const hasId = before?.id !== undefined;
  return (
    (hasId ? await openMoved() : null) ??
    (await open(path)) ??
    (await open(`${path}/page.md`)) ??
    (hasId ? null : await openMoved())
  );
}

type Sides = ReturnType<typeof sidesOf>;
type Pair = { before: SideFile | null; after: SideFile | null };

/** The item at one path. `from` is where the older side has it, if that's known. */
async function pairAt(
  nest: Opened,
  sides: Sides,
  { path, from = path }: { path: string; from?: string | undefined },
  what: string,
): Promise<Pair | "folder" | null> {
  const old = savedSide(nest, sides.before, from);
  const before = old === "folder" ? null : old;
  let now: SideLookup = null;
  if (sides.after === "current") now = await currentSide(nest, path, before, what);
  else now = savedSide(nest, sides.after, path);
  const after = now === "folder" ? null : now;
  if (before || after) return { before, after };
  return old === "folder" || now === "folder" ? "folder" : null;
}

type ChangedFiles = { files: (() => Promise<Pair | null>)[]; hasNidoFiles: boolean };

const isIn = (folder: string | null, path: string | undefined) =>
  folder === null || path?.startsWith(`${folder}/`) === true;

/** Every file that differs between two versions, in the whole Nest or in one folder. */
async function differentFiles(
  { reader, facts, versions }: Opened,
  before: FoundVersion,
  after: FoundVersion,
  folder: string | null,
): Promise<ChangedFiles> {
  const differing = await listDifferentFiles(reader, facts.nestId, versions, before, after);
  const all = differing.filter(
    (one) => isIn(folder, one.before?.path) || isIn(folder, one.after?.path),
  );
  const side = (file: DifferentFile["before"]): SideFile | null =>
    file && {
      path: file.path,
      content: savedFileToCompare(reader, facts.nestId, file.history, file),
    };
  const files = all.filter(
    (one) => ![one.before, one.after].some((file) => file && isNidoFile(file)),
  );
  return {
    files: files.map((one) => async () => ({ before: side(one.before), after: side(one.after) })),
    hasNidoFiles: files.length < all.length,
  };
}

/** The files that one version changed, in the whole Nest or in one folder. */
function filesOfVersion(
  nest: Opened,
  { version }: FoundVersion,
  sides: Sides,
  folder: string | null,
): ChangedFiles {
  const isBefore = sides.after !== "current";
  const changed = version.files.filter(
    ({ path, from }) => isIn(folder, path) || isIn(folder, from),
  );
  const files = new Map(
    changed
      .filter((file) => !isNidoFile(file))
      // One that another item replaced is there twice.
      .map(({ path, from }) => [path, isBefore ? from : undefined]),
  );
  return {
    files: [...files].map(([path, from]) => async () => {
      const pair = await pairAt(nest, sides, { path, from }, `compare \`${path}\``);
      return pair === "folder" ? null : pair;
    }),
    hasNidoFiles: changed.some(isNidoFile),
  };
}

/** Every file of a folder that isn't the same now, also the ones that are new since. */
async function filesSince(
  nest: Opened,
  sides: Sides,
  before: FoundVersion,
  folder: string,
): Promise<ChangedFiles> {
  const { nestRoot, reader, facts, versions } = nest;
  const saved = await listFolderFiles(reader, facts.nestId, versions, before, folder);
  const current = (await listCurrentFiles(nestRoot, facts.settings)).filter((path) =>
    isIn(folder, path),
  );
  const isSame = async (path: string) => {
    const object = saved.get(path);
    if (object === undefined) return false;
    // One that can't be opened is reported once it's compared.
    const now = await currentFileToCompare(nestRoot, path).catch(() => null);
    return now?.object === object;
  };
  const files: ChangedFiles["files"] = [];
  for (const path of [...new Set([...saved.keys(), ...current])].sort()) {
    if (await isSame(path)) continue;
    files.push(async () => {
      const pair = await pairAt(nest, sides, { path }, `compare \`${path}\``);
      return pair === "folder" ? null : pair;
    });
  }
  return { files, hasNidoFiles: false };
}

async function linesOf({ before, after }: Pair): Promise<string[] | null> {
  const difference: FileDifference = {
    before: before?.path ?? null,
    after: after?.path ?? null,
    comparison: await compareFiles(before?.content ?? null, after?.content ?? null),
  };
  const isSame = difference.comparison.kind === "same" && before?.path === after?.path;
  return isSame ? null : differenceLines(difference);
}

async function diff(
  nest: Opened,
  request: Extract<LookBack, { action: "diff" }>,
  deps: LookBackDeps,
): Promise<void> {
  const target = requireVersion(nest, request.version, deps);
  const sides = sidesOf(nest, target, request.against, deps);
  const what = `compare \`${request.path}\``;
  const path = nestPath(nest, request.path, what, deps);
  const show = (title: string[], blocks: string[][]) =>
    deps.page(
      blocks.flatMap((block, at) => (at === 0 ? block : ["", ...block])),
      { headerLines: [...title.map((line) => secondary(line)), ""], startAt: "top" },
    );

  let folder: string | null = null;
  let isKnown = true;
  if (path !== undefined) {
    if (sides.after === "current" && isNidoFile({ path: `${path}/` })) {
      const id = shortId(target.version.id);
      const previous = `nido versions diff ${id} ${shellWord(request.path ?? "")} --against previous`;
      throw new Refusal(lookBackText.cannotCompareNidoFile(what, commandFor(previous, deps)));
    }
    // What this version moved here was somewhere else in the one before.
    const moved = target.version.files.find((file) =>
      [path, `${path}/page.md`].includes(file.path),
    );
    const from = request.against === "previous" ? moved?.from : undefined;
    const pair = await pairAt(nest, sides, { path, from }, what);
    if (pair !== null && pair !== "folder") {
      const lines = (await linesOf(pair)) ?? [lookBackText.noDifferences];
      return void (await show([sides.title], [lines]));
    }
    folder = path;
    isKnown = pair === "folder";
  }

  const { before, after } = sides;
  const isOther = request.against !== "previous" && after !== "current";
  const { files, hasNidoFiles } = isOther
    ? await differentFiles(nest, before, after, folder)
    : folder !== null && after === "current"
      ? await filesSince(nest, sides, target, folder)
      : filesOfVersion(nest, target, sides, folder);
  if (folder !== null && !isKnown && files.length === 0) {
    // A private folder is only in the other history.
    const { reader, facts, versions } = nest;
    const saved = await listFolderFiles(reader, facts.nestId, versions, target, folder);
    if (saved.size === 0) throw notInVersion(what, target, null);
  }
  const compared = files.slice(0, MAX_COMPARED_FILES);
  const blocks: string[][] = [];
  const shown = new Set<string>();
  for (const read of compared) {
    if (deps.closed?.aborted) return;
    const pair = await read();
    // A file that moved within a folder is found at both of its paths.
    const key = JSON.stringify([pair?.before?.path, pair?.after?.path]);
    if (shown.has(key)) continue;
    shown.add(key);
    const lines = pair && (await linesOf(pair));
    if (lines) blocks.push(lines);
  }
  if (compared.length < files.length) {
    blocks.push([warning(lookBackText.firstFiles(compared.length, files.length))]);
  } else if (blocks.length === 0) {
    const { noDifferences, onlyNidoFilesDiffer } = lookBackText;
    blocks.push([hasNidoFiles && after !== "current" ? onlyNidoFilesDiffer : noDifferences]);
  }
  const note = after === "current" && folder === null ? [lookBackText.onlyFilesOfVersion] : [];
  await show([sides.title, ...note], blocks);
}

/** Runs it in this process's folder, setting the exit code when it fails. */
export async function lookBack(request: LookBack, nest: string | null): Promise<void> {
  const { write, closed } = resultsOutput();
  const ok = await runLookBack(request, {
    cwd: process.cwd(),
    env: process.env,
    nest,
    write,
    closed,
    page: displayPagedOutput,
    printError: (line) => console.error(line),
    isTerminal: Boolean(process.stdout.isTTY),
  });
  if (!ok) process.exitCode = 1;
}
