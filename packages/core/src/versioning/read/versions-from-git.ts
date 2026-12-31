/** Reads versions from Git itself, which is slow for many of them. The lookup file keeps the result. */
import { ItemIdentityRecordSchema, type ItemIdentityRecord } from "../../content/catalog-types.js";
import { headFrom } from "../../content/page-head-cache.js";
import type { GitRunner } from "../../git/git-runner.js";
import { isInside, pathAndFolders, RECORDS_FOLDER } from "../save-rules.js";
import { parseSaveMessage } from "../save-message.js";
import { changedFiles, type FileSide } from "./changed-files.js";
import { groupBySize, readObjects, readObjectSizes } from "./git-objects.js";
import { ItemRecords } from "./item-records.js";
import type { SavedFile, SavedVersion } from "./saved-version.js";

export type VersionId = { id: string; parents: string[] };

/** So many versions are read with the same few Git processes, and a cancel waits for no more. */
const GROUP_VERSIONS = 500;
const READ_TIMEOUT_MS = 10 * 60_000;
const HEAD_BYTES = 64 * 1024;

/** The end of the year 9999. */
const LAST_SECOND = 253_402_300_799;

const NO_FILE = "000000";
const LINK = "120000";
/** A repository inside an imported history. Git has no content for it. */
const REPOSITORY = "160000";

/** The versions that lead to `tip`, the oldest first, without `after` and what leads to it. */
export async function listVersionIds(
  git: GitRunner,
  gitDir: string,
  tip: string,
  { after, limit }: { after?: string | undefined; limit?: number | undefined } = {},
): Promise<VersionId[]> {
  const args = ["rev-list", "--date-order", "--reverse", "--parents"];
  if (limit !== undefined) args.push(`--max-count=${limit}`);
  args.push(tip);
  if (after !== undefined) args.push(`^${after}`);
  const { stdout } = await git.run([...args, "--"], { gitDir, timeoutMs: READ_TIMEOUT_MS });
  const lines = stdout.toString("utf8").split("\n").filter(Boolean);
  return lines.map((line) => {
    const [id = "", ...parents] = line.split(" ");
    return { id, parents };
  });
}

/** A file in a version, as Git lists it. */
export type RawSide = { path: string; object: string; link: boolean };
type RawChange = { before: RawSide | null; after: RawSide | null; isMove: boolean };

/** What each version changed, compared with the first version before it. */
async function readChanges(
  git: GitRunner,
  gitDir: string,
  versions: readonly VersionId[],
): Promise<Map<string, RawChange[]>> {
  const args = ["diff-tree", "--stdin", "--root", "--always", "-r", "--raw", "--no-abbrev", "-z"];
  const { stdout } = await git.run([...args, "-M50%", "-l1000"], {
    gitDir,
    input: versions
      .map(({ id, parents }) => `${[id, ...parents.slice(0, 1)].join(" ")}\n`)
      .join(""),
    timeoutMs: READ_TIMEOUT_MS,
  });
  const found = new Map<string, RawChange[]>();
  let changes: RawChange[] = [];
  const parts = stdout.toString("utf8").split("\0");
  const side = (mode: string, object: string, path: string): RawSide | null =>
    mode === NO_FILE || mode === REPOSITORY ? null : { path, object, link: mode === LINK };
  for (let at = 0; at < parts.length - 1; at += 1) {
    const part = parts[at] ?? "";
    if (!part.startsWith(":")) {
      changes = [];
      found.set(part, changes);
      continue;
    }
    const [oldMode = "", newMode = "", oldObject = "", newObject = "", status = ""] = part
      .slice(1)
      .split(" ");
    const from = parts[(at += 1)] ?? "";
    const path = status.startsWith("R") ? (parts[(at += 1)] ?? "") : from;
    const before = side(oldMode, oldObject, from);
    const after = side(newMode, newObject, path);
    // Nido's own files are often alike, and none of them ever becomes another.
    if (path !== from && [path, from].some((one) => isInside(one, ".nido"))) {
      changes.push({ before, after: null, isMove: false }, { before: null, after, isMove: false });
    } else {
      changes.push({ before, after, isMove: path !== from });
    }
  }
  return found;
}

/** What Nido needs from contents: the IDs in Pages, and ID records. */
class Contents {
  private readonly sizes = new Map<string, number>();
  private readonly pageIds = new Map<string, string | null>();
  private readonly records = new Map<string, ItemIdentityRecord | null>();

  constructor(
    private readonly git: GitRunner,
    private readonly gitDir: string,
  ) {}

  async load(sides: readonly RawSide[]): Promise<void> {
    const unknown = sides.map(({ object }) => object).filter((object) => !this.sizes.has(object));
    for (const [object, size] of await readObjectSizes(this.git, this.gitDir, unknown)) {
      this.sizes.set(object, size);
    }
    const pages = sides.filter((side) => isPage(side) && !this.pageIds.has(side.object));
    await this.read(pages, (object, content) => this.pageIds.set(object, pageId(content)));
    const records = sides.filter((side) => isRecord(side) && !this.records.has(side.object));
    await this.read(records, (object, content) => this.records.set(object, parseRecord(content)));
  }

  /** Never reads a record through a symbolic link. */
  record(side: RawSide): ItemIdentityRecord | null {
    return isRecord(side) ? (this.records.get(side.object) ?? null) : null;
  }

  side(side: RawSide | null, records: ItemRecords): FileSide | null {
    if (side === null) return null;
    const file: FileSide = { ...side, size: this.sizes.get(side.object) ?? 0 };
    if (isInside(side.path, ".nido")) return file;
    const id = records.idOf(side.path) ?? (isPage(side) ? this.pageIds.get(side.object) : null);
    if (id) file.id = id;
    return file;
  }

  private async read(
    sides: readonly RawSide[],
    use: (object: string, content: Buffer) => void,
  ): Promise<void> {
    const sizes = new Map(sides.map(({ object }) => [object, this.sizes.get(object) ?? 0]));
    for (const group of groupBySize(sizes)) {
      for (const [object, content] of await readObjects(this.git, this.gitDir, group)) {
        use(object, content);
      }
    }
  }
}

const isPage = ({ path, link }: RawSide) =>
  !link && /\.md$/iu.test(path) && !isInside(path, ".nido");
const isRecord = ({ path, link }: RawSide) => !link && isInside(path, RECORDS_FOLDER);

function pageId(content: Buffer): string | null {
  const text = content.toString("utf8", 0, HEAD_BYTES);
  // Reading the fields takes much longer than looking for the word.
  return text.includes("nido:") ? headFrom(text, content.length <= HEAD_BYTES).id : null;
}

function parseRecord(content: Buffer): ItemIdentityRecord | null {
  try {
    return ItemIdentityRecordSchema.safeParse(JSON.parse(content.toString("utf8"))).data ?? null;
  } catch {
    return null;
  }
}

/** The files in a version, or only those in one folder of it. */
export async function listFiles(
  git: GitRunner,
  gitDir: string,
  version: string,
  folder?: string,
): Promise<RawSide[]> {
  const args = ["ls-tree", "-r", "-z", version];
  if (folder !== undefined) args.push(`${folder}/`);
  const { stdout } = await git.run(args, { gitDir, timeoutMs: READ_TIMEOUT_MS });
  const entries = stdout.toString("utf8").split("\0").filter(Boolean);
  return entries.flatMap((entry) => {
    const [mode, , object = ""] = entry.split(/[ \t]/, 3);
    if (mode === REPOSITORY) return [];
    return [{ path: entry.slice(entry.indexOf("\t") + 1), object, link: mode === LINK }];
  });
}

/** The ID records as they were in a version that isn't read itself. */
async function recordsIn(
  git: GitRunner,
  gitDir: string,
  contents: Contents,
  version: string,
): Promise<ItemRecords> {
  const sides = await listFiles(git, gitDir, version, RECORDS_FOLDER);
  await contents.load(sides);
  const records = new ItemRecords();
  for (const side of sides) records.set(side.path, contents.record(side));
  return records;
}

/** Adds the sizes, and the IDs that the items had in this version. */
export async function withItemIds(
  git: GitRunner,
  gitDir: string,
  version: string,
  files: readonly RawSide[],
): Promise<FileSide[]> {
  const contents = new Contents(git, gitDir);
  const records = await recordsIn(git, gitDir, contents, version);
  await contents.load(files);
  return files.flatMap((file) => contents.side(file, records) ?? []);
}

/** The time and the message of a commit, as Git stores it. */
function parseCommit(commit: string): { time: string; message: string } {
  const headEnd = commit.indexOf("\n\n");
  const seconds = /^committer .*> (-?\d+) [+-]\d{4}$/mu.exec(commit.slice(0, headEnd))?.[1];
  // An imported commit can have any number here, also one that's no date.
  const time = Math.min(Math.max(Number(seconds ?? 0), 0), LAST_SECOND);
  return {
    time: new Date(time * 1000).toISOString(),
    message: commit.slice(headEnd + 2),
  };
}

function savedVersion(
  { id, parents }: VersionId,
  commit: string,
  changed: SavedFile[],
): SavedVersion {
  const { time, message } = parseCommit(commit);
  const { changes, left, movedToDeviceOnly, name, ...text } = parseSaveMessage(message);
  const version: SavedVersion = { v: 1, id, parents, time, name, ...text, files: changed };
  if (changes.length > 0) version.changes = changes;
  if (movedToDeviceOnly > 0) version.movedToDeviceOnly = movedToDeviceOnly;
  if (text.reason === undefined) version.imported = true;
  // There can be thousands of both.
  const rules = new Map(left.map(({ path, rule }) => [path, rule]));
  for (const file of changed) {
    if (file.what !== "deleted" || rules.size === 0) continue;
    const from = pathAndFolders(file.path).findLast((path) => rules.has(path));
    const rule = from === undefined ? undefined : rules.get(from);
    if (rule !== undefined) file.left = rule;
  }
  return version;
}

/**
 * Reads `versions`, the oldest first, and gives them in groups. A version is compared with the
 * first one before it. That's all a version that joins two histories changed.
 */
export async function* readVersionsFromGit(
  git: GitRunner,
  gitDir: string,
  versions: readonly VersionId[],
): AsyncGenerator<SavedVersion[]> {
  const contents = new Contents(git, gitDir);
  // The ID records after each version that others here still need.
  const recordsAfter = new Map<string, ItemRecords>();
  const waiting = new Map<string, number>();
  for (const { parents } of versions) {
    const [parent] = parents;
    if (parent) waiting.set(parent, (waiting.get(parent) ?? 0) + 1);
  }
  const takeRecords = async (parent: string | undefined): Promise<ItemRecords> => {
    if (parent === undefined) return new ItemRecords();
    const records = recordsAfter.get(parent) ?? (await recordsIn(git, gitDir, contents, parent));
    const left = (waiting.get(parent) ?? 1) - 1;
    waiting.set(parent, left);
    if (left === 0) recordsAfter.delete(parent);
    else recordsAfter.set(parent, records);
    return left === 0 ? records : records.copy();
  };

  for (let start = 0; start < versions.length; start += GROUP_VERSIONS) {
    const group = versions.slice(start, start + GROUP_VERSIONS);
    const commits = await readObjects(
      git,
      gitDir,
      group.map(({ id }) => id),
    );
    const changes = await readChanges(git, gitDir, group);
    const sides = [...changes.values()].flat().flatMap(({ before, after }) => [before, after]);
    await contents.load(sides.filter((side) => side !== null));

    const read: SavedVersion[] = [];
    for (const version of group) {
      const raw = changes.get(version.id) ?? [];
      const records = await takeRecords(version.parents[0]);
      const before = raw.map((change) => contents.side(change.before, records));
      const named = new Map<string, NonNullable<SavedFile["record"]>>();
      const recordChanges = raw.flatMap(({ before, after }) => {
        const side = after ?? before;
        return side && isInside(side.path, RECORDS_FOLDER) ? [{ path: side.path, after }] : [];
      });
      for (const { path, after } of recordChanges) {
        const from = records.get(path)?.path;
        records.set(path, after && contents.record(after));
        const now = records.get(path);
        if (!now) continue;
        const record: NonNullable<SavedFile["record"]> = { id: now.id, path: now.path };
        if (from !== undefined && from !== now.path) record.from = from;
        named.set(path, record);
      }
      const files = changedFiles(
        raw.map(({ after, isMove }, index) => ({
          before: before[index] ?? null,
          after: contents.side(after, records),
          isMove,
        })),
      );
      for (const file of files) {
        const record = named.get(file.path);
        if (record) file.record = record;
      }
      if (waiting.has(version.id)) recordsAfter.set(version.id, records);
      read.push(savedVersion(version, commits.get(version.id)?.toString("utf8") ?? "", files));
    }
    yield read;
  }
}
