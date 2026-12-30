import { createHash } from "node:crypto";
import { posix, resolve, sep } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { isGitPath } from "../filesystem/nest-exclusions.js";
import { isReadOnlyMode } from "../filesystem/replace-file.js";
import { readNestCatalog } from "./catalog-items.js";
import type { LinkTarget } from "./content-contract.js";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import { buildIdMap } from "./id-map.js";
import {
  nidoTitleId,
  resolveLink,
  type LinkReference,
  type ResolveLinkOptions,
} from "./link-resolution.js";
import {
  isWithin,
  joinWikiTarget,
  markdownDestinationPath,
  markdownTargetParts,
  movedPath,
  movedWrittenPath,
  relativeLinkPath,
  unescapeDestination,
  wikiFullPath,
  wikiTargetParts,
  type PathMove,
} from "./link-rewrite.js";
import type { MarkdownSourceParser } from "./markdown/markdown-parser.js";
import { mdastParser } from "./markdown/mdast-parser.js";
import type { BreakingLinkReason, LinkEditNote, SkippedLinkFileReason } from "./move-review.js";
import { parsedLinks, type ParsedLink } from "./page-blocks.js";
import { decodeText } from "./read.js";

export type { BreakingLinkReason, LinkEditNote, SkippedLinkFileReason };

export type LinkEdit = {
  /** The link's target in the file's text, read without a BOM, as UTF-16 offsets. */
  start: number;
  end: number;
  /** The line the link starts on, from 1. */
  line: number;
  /** The whole link as written now, and as the edit leaves it. */
  before: string;
  after: string;
  /** What replaces the text from `start` to `end`. */
  replacement: string;
  note: LinkEditNote | null;
};

export type LinkEditFile = {
  nestRootPath: string;
  /** From the Nest's top, before the move. */
  path: string;
  /** Where the file is edited: its place after the move, in another Nest when it moves there. */
  editNestRootPath: string;
  editPath: string;
  /** The file is part of what moves. */
  movesWithSource: boolean;
  /** The file's sha256 when planned. The edits are for these bytes only. */
  sha256: string;
  edits: LinkEdit[];
};

export type BreakingLink = {
  nestRootPath: string;
  path: string;
  line: number;
  link: string;
  reason: BreakingLinkReason;
  /** For a copy: the copied file's place in the copy, where the review shows the link. */
  copyPath?: string;
};

export type SkippedLinkFile = {
  nestRootPath: string;
  path: string;
  reason: SkippedLinkFileReason;
  /** True when the path names a folder we couldn't read. */
  folder?: boolean;
  /** The edits it would need, or null when it couldn't be read for links. */
  links: number | null;
  /** For a copy: the copied file's place in the copy, where the review shows it. */
  copyPath?: string;
};

/** The link edits a move needs, and what they can't fix. */
export type MoveLinkPlan = {
  files: LinkEditFile[];
  breaking: BreakingLink[];
  skipped: SkippedLinkFile[];
};

export type PlanMoveLinksInput = {
  /** The source's Nest, or null when it's outside every Nest: then nothing links to it yet. */
  sourceNestRootPath: string | null;
  /** The source's absolute path. */
  sourceAbsolutePath: string;
  targetNestRootPath: string;
  /** From the target Nest's top. */
  targetPath: string;
  /** One file links to its neighbors from outside what moves; a folder's files mostly don't. */
  sourceKind: "file" | "directory";
  /**
   * Links between copied items point to their copies. Links in the original and elsewhere
   * may also need edits to keep pointing to the same items.
   */
  copy?: boolean;
  /**
   * For a copy: each copied item's new ID, by its original's. A copied link whose `nido:<id>` title
   * names one of them gets the new ID, since the ID finds its item whatever the path says.
   */
  copiedIds?: ReadonlyMap<string, string>;
};

export type PlanMoveLinksOptions = {
  /**
   * What reads the Nest's files, looks up their links' items and checks they can be written: a
   * transfer's own file system. The walk that lists the Nest's files uses the disk.
   */
  fs?: Pick<FileSystem, "stat" | "readText" | "isWritable"> &
    Required<Pick<FileSystem, "describe">> &
    Pick<Partial<FileSystem>, "readBytes" | "readByteChunks">;
  /** What reads each file's links. Nido's own Markdown parser unless a test swaps it. */
  parser?: MarkdownSourceParser;
  /** Leave every link as written. The links the move would have updated are listed as breaking. */
  leaveLinks?: boolean;
  /** Files and folders, as absolute paths before the move, whose links are left as written. */
  leaveLinksIn?: string[];
  /**
   * The move already happened: the disk shows what moved at the target. Plans only these files,
   * named by their place before the move, from their text now. For a file that changed while the
   * move ran, whose planned edits no longer fit it.
   */
  moved?: { files: { nestRootPath: string; path: string }[] };
};

/** The Markdown file of each Page in a Nest's catalog: a Page folder's is its `page.md`. */
export function catalogMarkdownFiles(entries: { kind: string; path: string }[]): string[] {
  return entries
    .filter((entry) => entry.kind === "page")
    .map((entry) => (MARKDOWN_EXTENSION.test(entry.path) ? entry.path : `${entry.path}/page.md`));
}

/**
 * The links in a Markdown file's text, or null when the parser fails on it. One file Nido can't
 * read mustn't stop a whole check or move, so the caller lists it instead. Only the parser's
 * failure is caught: a bug in reading the parsed links still ends the command with its message.
 */
export function linksIn(
  text: string,
  parser: MarkdownSourceParser = mdastParser,
  read = parsedLinks,
): ParsedLink[] | null {
  const bodyStart = frontmatterBounds(text)?.bodyStart ?? 0;
  let blocks: ReturnType<MarkdownSourceParser["parse"]>;
  try {
    blocks = parser.parse(text, bodyStart);
  } catch {
    return null;
  }
  return read(blocks, text);
}

/**
 * Whether Nido may rewrite the file at `path`: the account can write it, and it isn't marked
 * read-only. Root can write any file, so the mode decides.
 */
export async function canWrite(fs: NonNullable<PlanMoveLinksOptions["fs"]>, path: string) {
  return !isReadOnlyMode((await fs.describe(path))?.mode) && (await fs.isWritable(path));
}

/** A file's bytes, read whole or in chunks, whichever `fs` can. */
export async function readFileBytes(
  fs: NonNullable<PlanMoveLinksOptions["fs"]>,
  path: string,
): Promise<Uint8Array> {
  if (fs.readBytes) return fs.readBytes(path);
  if (!fs.readByteChunks) throw new Error("The file system can't read bytes");
  const chunks: Uint8Array[] = [];
  for await (const chunk of fs.readByteChunks(path)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

type Place = { nest: string; path: string };
type World = "before" | "after";
type Stat = Pick<FileSystem, "stat" | "readText">;

const MARKDOWN_EXTENSION = /\.md$/iu;
/** Files read at once while looking for links. */
const READ_LIMIT = 32;

function isUnder(root: string, path: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
}

/** Each answer kept, since many links ask about the same folders. */
export function remembering(fs: Stat): Stat {
  const stats = new Map<string, ReturnType<Stat["stat"]>>();
  const texts = new Map<string, ReturnType<Stat["readText"]>>();
  return {
    stat(path) {
      let found = stats.get(path);
      if (!found) stats.set(path, (found = fs.stat(path)));
      return found;
    },
    readText(path) {
      let found = texts.get(path);
      if (!found) texts.set(path, (found = fs.readText(path)));
      return found;
    },
  };
}

/** The disk as the move leaves it: what's under the source shows under the target instead. */
function afterMove(fs: Stat, source: string, target: string): Stat {
  const place = (path: string) =>
    isUnder(target, path)
      ? source + path.slice(target.length)
      : isUnder(source, path)
        ? null
        : path;
  return {
    async stat(path) {
      const at = place(path);
      return at === null ? null : fs.stat(at);
    },
    async readText(path) {
      const at = place(path);
      if (at === null) throw Object.assign(new Error(`No such file: ${path}`), { code: "ENOENT" });
      return fs.readText(at);
    },
  };
}

/** `fs` as a copy from `source` to `target` will leave it: the source stays. */
function afterCopy(fs: Stat, source: string, target: string): Stat {
  const place = (path: string) =>
    isUnder(target, path) ? source + path.slice(target.length) : path;
  return {
    stat: (path) => fs.stat(place(path)),
    readText: (path) => fs.readText(place(path)),
  };
}

function reaches(target: LinkTarget, path: string): boolean {
  return target.kind === "item" && target.path === path;
}

/** The line `offset` is on in `text`, from 1. */
export function lineOf(text: string, offset: number): number {
  let line = 1;
  for (
    let index = text.indexOf("\n");
    index !== -1 && index < offset;
    index = text.indexOf("\n", index + 1)
  ) {
    line++;
  }
  return line;
}

/** `text` with each edit's range replaced. */
export function splice(
  text: string,
  edits: Pick<LinkEdit, "start" | "end" | "replacement">[],
): string {
  let result = text;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
  }
  return result;
}

function decoded(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/**
 * Runs `task` on each item, with at most a few files read at once. Once a task fails, no new one
 * starts, so the failure ends the run instead of waiting behind every file left.
 */
export async function eachLimited<T>(items: T[], task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      try {
        await task(items[next++]!);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_LIMIT, items.length) }, worker));
}

/** A planned edit, with the item its link reaches after, when it reached one before. */
type PlannedEdit = LinkEdit & { expected: string | null };

/** A candidate for a link's new target, and why it differs from the link's style, if it does. */
type Rewrite = { replacement: string; note: LinkEditNote | null };

/**
 * Plans the link edits a move from `sourceAbsolutePath` to `targetPath` needs, so that every link
 * that reaches an item now reaches the same item after the move. Each link is resolved with Nido's
 * own rules twice: in the Nest as it is, and as the move will leave it. A link that won't reach its
 * item gets a new path in the style it was written in. Never writes.
 *
 * Only files that can hold an affected link are parsed: outside what moves, those that name the
 * source or the target; inside, those with a link that can leave it.
 */
export async function planMoveLinks(
  input: PlanMoveLinksInput,
  options: PlanMoveLinksOptions = {},
): Promise<MoveLinkPlan> {
  const fs = options.fs ?? nodeFileSystem;
  const sourceNest = input.sourceNestRootPath === null ? null : resolve(input.sourceNestRootPath);
  const targetNest = resolve(input.targetNestRootPath);
  const sourceAbsolute = resolve(input.sourceAbsolutePath);
  const targetAbsolute = resolve(targetNest, ...input.targetPath.split("/"));
  const move: PathMove | null = sourceNest
    ? {
        source: posix.normalize(
          sourceAbsolute
            .slice(sourceNest.length + 1)
            .split(sep)
            .join("/"),
        ),
        target: input.targetPath,
      }
    : null;

  /** Where the file or item at `path` in `nest` is after the move. */
  const moved = (nest: string, path: string): Place => {
    const after = move && nest === sourceNest ? movedPath(move, path) : null;
    return after === null ? { nest, path } : { nest: targetNest, path: after };
  };
  /** Where what's at `path` in `nest` once the move is done was before it. */
  const unmoved = (nest: string, path: string): Place => {
    const before =
      move && sourceNest && nest === targetNest
        ? movedPath({ source: move.target, target: move.source }, path)
        : null;
    return before === null ? { nest, path } : { nest: sourceNest!, path: before };
  };
  const done = options.moved !== undefined;
  const copy = input.copy === true;
  if (copy && done) throw new Error("A copy's links are planned before it runs");
  const leftAlone = (nest: string, path: string) => {
    const absolute = resolve(nest, ...path.split("/"));
    return (
      options.leaveLinks === true ||
      (options.leaveLinksIn ?? []).some((left) => isUnder(resolve(left), absolute))
    );
  };
  const movesWithSource = (nest: string, path: string) =>
    move !== null && nest === sourceNest && isWithin(move.source, path);

  const nests = [...new Set([sourceNest, targetNest].filter((nest) => nest !== null))];
  const catalogs = new Map<string, Awaited<ReturnType<typeof readNestCatalog>>>();
  const idMaps: Record<World, Map<string, Map<string, string>>> = {
    before: new Map(),
    after: new Map(),
  };
  for (const nest of nests) {
    // The walk and the ID map need more of the file system than a plan's reads.
    const catalog = await readNestCatalog(nest, nodeFileSystem, { fresh: true });
    catalogs.set(nest, catalog);
    idMaps.before.set(nest, new Map(await buildIdMap(nest, { catalog })));
    idMaps.after.set(nest, new Map());
  }
  if (done) {
    // The disk shows moved items at the target already, so their IDs are put back at the source.
    const found = [...idMaps.before].map(([nest, idMap]) => [nest, [...idMap]] as const);
    for (const idMap of idMaps.before.values()) idMap.clear();
    for (const [nest, entries] of found) {
      for (const [id, path] of entries) {
        const place = unmoved(nest, path);
        idMaps.before.get(place.nest)!.set(id, place.path);
      }
    }
  }
  for (const [nest, idMap] of idMaps.before) {
    for (const [id, path] of idMap) {
      const place = moved(nest, path);
      if (!copy) {
        idMaps.after.get(place.nest)!.set(id, place.path);
        continue;
      }
      // The original stays, and its copy is there too, under an ID of its own.
      idMaps.after.get(nest)!.set(id, path);
      if (place.nest !== nest || place.path !== path) {
        idMaps.after.get(place.nest)!.set(`copy:${id}`, place.path);
      }
    }
  }

  const lookups: Record<World, Stat> = done
    ? {
        before: remembering(afterMove(fs, targetAbsolute, sourceAbsolute)),
        after: remembering(fs),
      }
    : {
        before: remembering(fs),
        after: remembering((copy ? afterCopy : afterMove)(fs, sourceAbsolute, targetAbsolute)),
      };
  const resolutions = new Map<string, Promise<LinkTarget>>();
  const resolveIn = (world: World, place: Place, link: LinkReference): Promise<LinkTarget> => {
    // A link resolves from its file's folder, except a Markdown link to the file itself.
    const key = JSON.stringify([world, place.nest, posix.dirname(place.path), place.path, link]);
    let found = resolutions.get(key);
    if (!found) {
      const options: ResolveLinkOptions = {
        nestId: place.nest,
        idMap: idMaps[world].get(place.nest)!,
        fs: lookups[world],
      };
      resolutions.set(key, (found = resolveLink(place.nest, place.path, link, options)));
    }
    return found;
  };

  const sourceName = posix.basename(move?.source ?? sourceAbsolute.split(sep).join("/"));
  const needles = [
    ...new Set(
      [sourceName, posix.basename(input.targetPath)].flatMap((name) => {
        const stem = name.replace(MARKDOWN_EXTENSION, "");
        return [stem, encodeURIComponent(stem), stem.replaceAll(" ", "%20")].map((needle) =>
          needle.toLowerCase(),
        );
      }),
    ),
  ];
  // A copy can make a link elsewhere match a copied item too, by its name.
  if (copy && move) {
    for (const nest of nests) {
      for (const entry of catalogs.get(nest)!.entries) {
        if (!movesWithSource(nest, entry.path)) continue;
        const stem = posix.basename(entry.path).replace(MARKDOWN_EXTENSION, "").toLowerCase();
        if (stem && !needles.includes(stem)) needles.push(stem);
      }
    }
  }
  const mentionsMove = (text: string) => {
    const lower = text.toLowerCase();
    return needles.some((needle) => lower.includes(needle));
  };

  /** The new targets to try for a link that won't reach `expected` after the move, best first. */
  async function rewrites(
    from: Place,
    to: Place,
    link: ParsedLink,
    written: string,
    before: string,
    expected: string,
    text: string,
    /** False for a link that keeps reaching the item that stays, as one outside a copy does. */
    follows = true,
  ): Promise<Rewrite[]> {
    const follow = (path: string) =>
      (follows && move && from.nest === sourceNest ? movedWrittenPath(move, path) : null) ?? path;
    if (link.type === "wiki-link") {
      const parts = wikiTargetParts(written);
      if (parts.path === "") return [];
      const keepExtension = MARKDOWN_EXTENSION.test(parts.path);
      if (!parts.path.includes("/")) {
        const name = wikiFullPath(posix.basename(expected), keepExtension);
        return [
          { replacement: joinWikiTarget(parts, name), note: null },
          {
            replacement: joinWikiTarget(parts, wikiFullPath(expected, keepExtension)),
            note: "made-full-path",
          },
        ];
      }
      const slashes = /^\/+/u.exec(parts.path)?.[0] ?? "";
      // Written from the top when, read from the top, it reaches the item it reaches now.
      const top: Place = { nest: from.nest, path: "." };
      const fromTop =
        slashes !== "" ||
        reaches(await resolveIn("before", top, { kind: "wiki", target: parts.path }), before);
      const path = posix.normalize(
        fromTop
          ? parts.path.slice(slashes.length)
          : posix.join(posix.dirname(from.path), parts.path),
      );
      const after = follow(path);
      if (fromTop) return [{ replacement: joinWikiTarget(parts, slashes + after), note: null }];
      return [
        {
          replacement: joinWikiTarget(
            parts,
            relativeLinkPath(posix.dirname(to.path), after, parts.path),
          ),
          note: null,
        },
        { replacement: joinWikiTarget(parts, after), note: "made-full-path" },
      ];
    }

    const href = link.type === "link" ? link.href : link.src;
    const hashAt = href.indexOf("#");
    const path = decoded((hashAt === -1 ? href : href.slice(0, hashAt)).split("?")[0]!);
    if (!path) return [];
    const parts = markdownTargetParts(written);
    const fromTop = path.startsWith("/");
    const after = follow(
      posix.normalize(fromTop ? path.slice(1) : posix.join(posix.dirname(from.path), path)),
    );
    const newPath = fromTop ? `/${after}` : relativeLinkPath(posix.dirname(to.path), after, path);
    const bracketed = text[link.targetRange!.start - 1] === "<";
    return [
      {
        replacement: markdownDestinationPath(newPath, parts.path, bracketed) + parts.rest,
        note: null,
      },
    ];
  }

  /**
   * The edit for a copied Markdown link whose `nido:<id>` title names `id`: the copied item's new
   * ID, and a path that leads to the copy when the one written doesn't. Null when `id` isn't a
   * copied item's, since the ID then finds the item the original's link finds.
   */
  async function copiedIdEdit(
    from: Place,
    to: Place,
    link: ParsedLink,
    written: string,
    id: string,
    text: string,
  ): Promise<PlannedEdit | null> {
    const newId = input.copiedIds?.get(id);
    const original = idMaps.before.get(from.nest)?.get(id);
    if (!newId || original === undefined || !link.targetRange) return null;
    const idAt = text.indexOf(id, link.targetRange.end);
    if (idAt === -1 || idAt + id.length > link.range.end) return null;
    const copied = moved(from.nest, original);
    const reference = referenceOf(link);
    let path: string | null = reaches(await resolveIn("after", to, reference), copied.path)
      ? written
      : null;
    if (path === null && copied.nest === to.nest) {
      for (const candidate of await rewrites(
        from,
        to,
        link,
        written,
        original,
        copied.path,
        text,
      )) {
        const rewritten = rewrittenReference(link, candidate.replacement);
        if (reaches(await resolveIn("after", to, rewritten), copied.path)) {
          path = candidate.replacement;
          break;
        }
      }
    }
    // The new ID finds the copy even when no path does, so the path is then left as written.
    const replacement = (path ?? written) + text.slice(link.targetRange.end, idAt) + newId;
    const { start } = link.targetRange;
    const end = idAt + id.length;
    const source = text.slice(link.range.start, link.range.end);
    return {
      start,
      end,
      line: lineOf(text, link.range.start),
      before: source,
      after:
        source.slice(0, start - link.range.start) +
        replacement +
        source.slice(end - link.range.start),
      replacement,
      note: null,
      expected: path === null ? null : copied.path,
    };
  }

  /** A broken link written as a full path under what moves, given the new place. */
  function brokenRewrite(
    from: Place,
    to: Place,
    link: ParsedLink,
    written: string,
  ): Rewrite | null {
    if (!move || from.nest !== sourceNest) return null;
    let replacement: string | null = null;
    if (link.type === "wiki-link") {
      const parts = wikiTargetParts(written);
      const slashes = /^\/+/u.exec(parts.path)?.[0] ?? "";
      if (!parts.path.includes("/")) return null;
      const path = posix.normalize(parts.path.slice(slashes.length));
      const after = path.startsWith("..") ? null : movedWrittenPath(move, path);
      if (after !== null) replacement = joinWikiTarget(parts, slashes + after);
    } else {
      const parts = markdownTargetParts(written);
      const href = link.type === "link" ? link.href : link.src;
      const path = decoded(href.split("#")[0]!.split("?")[0]!);
      if (path?.startsWith("/")) {
        const after = movedWrittenPath(move, posix.normalize(path.slice(1)));
        if (after !== null)
          replacement = markdownDestinationPath(`/${after}`, parts.path, false) + parts.rest;
      }
    }
    // The new path is in the target Nest's terms, so it's only written in a file that ends there.
    if (replacement === null || to.nest !== targetNest) return null;
    return { replacement, note: "still-broken" };
  }

  // A `nido:<id>` title finds its item whatever the path says, so only the path is checked.
  function referenceOf(link: ParsedLink): LinkReference {
    if (link.type === "wiki-link") return { kind: "wiki", target: link.target };
    return { kind: "markdown", href: link.type === "link" ? link.href : link.src, title: null };
  }

  /** The link with `target` written in place of its target. */
  function rewrittenReference(link: ParsedLink, target: string): LinkReference {
    if (link.type === "wiki-link") return { kind: "wiki", target };
    return { kind: "markdown", href: unescapeDestination(target), title: null };
  }

  /** After a copy, a link still works if it opens the original or its copy as written. */
  async function stillOpens(
    nest: string,
    place: Place,
    reference: LinkReference,
    original: string,
  ): Promise<boolean> {
    const after = await resolveIn("after", place, reference);
    const copied = moved(nest, original);
    return (
      (place.nest === nest && reaches(after, original)) ||
      (place.nest === copied.nest && reaches(after, copied.path))
    );
  }

  const plan: MoveLinkPlan = { files: [], breaking: [], skipped: [] };

  async function planFile(nest: string, path: string, repositories: string[]): Promise<void> {
    const withSource = movesWithSource(nest, path);
    const from: Place = { nest, path };
    const to = moved(nest, path);
    // Where the file is now.
    const now = done ? to : from;
    const absolute = resolve(now.nest, ...now.path.split("/"));
    let bytes: Uint8Array;
    try {
      bytes = await readFileBytes(fs, absolute);
    } catch {
      plan.skipped.push({ nestRootPath: nest, path, reason: "unreadable", links: null });
      return;
    }
    const text = decodeText(bytes);
    if (text === null) {
      if (mentionsMove(Buffer.from(bytes).toString("latin1"))) {
        plan.skipped.push({ nestRootPath: nest, path, reason: "not-utf8", links: null });
      }
      return;
    }
    // A copy reads all its files: a link by name to something copied with it finds two items after.
    const worthParsing = withSource
      ? copy || input.sourceKind === "file" || text.includes("..") || mentionsMove(text)
      : mentionsMove(text);
    if (!worthParsing) return;

    const links = linksIn(text, options.parser);
    if (!links) {
      plan.skipped.push({ nestRootPath: nest, path, reason: "unreadable", links: null });
      return;
    }
    const edits: PlannedEdit[] = [];
    // For a copy: the edits that keep this file, where it stays, reaching what it reaches now.
    const staying: PlannedEdit[] = [];
    const breaking: BreakingLink[] = [];
    const left = leftAlone(nest, path);
    for (const link of links) {
      if (!link.targetRange) continue;
      const titleId = copy && link.type === "link" ? nidoTitleId(link.title) : null;
      const written = text.slice(link.targetRange.start, link.targetRange.end);
      const reference = referenceOf(link);
      if (copy && titleId === null) {
        // Use a path if the copy would make an existing link ambiguous or change its target.
        // A `nido:<id>` title already identifies the original.
        const now = await resolveIn("before", from, reference);
        if (
          now.kind === "item" &&
          !reaches(await resolveIn("after", from, reference), now.path) &&
          !(left && (await stillOpens(nest, from, reference, now.path)))
        ) {
          const line = lineOf(text, link.range.start);
          const source = text.slice(link.range.start, link.range.end);
          let rewrite: Rewrite | null = null;
          for (const candidate of await rewrites(
            from,
            from,
            link,
            written,
            now.path,
            now.path,
            text,
            false,
          )) {
            const rewritten = rewrittenReference(link, candidate.replacement);
            if (reaches(await resolveIn("after", from, rewritten), now.path)) {
              rewrite = candidate;
              break;
            }
          }
          if (rewrite && rewrite.replacement !== written) {
            staying.push(editOf(text, link, rewrite, now.path));
          } else if (!(await stillOpens(nest, from, reference, now.path))) {
            breaking.push({ nestRootPath: nest, path, line, link: source, reason: "matches-copy" });
          }
        }
      }
      if (copy && !withSource) continue;
      // The copy's own links are shown at its place in the copy.
      const copyPath = copy ? to.path : undefined;
      if (titleId !== null) {
        const original = idMaps.before.get(nest)?.get(titleId);
        // In the same Nest, the page ID finds the original regardless of the path.
        // In another Nest, only the path can find it.
        const works =
          left &&
          original !== undefined &&
          (to.nest === nest || (await stillOpens(nest, to, reference, original)));
        const edit = works ? null : await copiedIdEdit(from, to, link, written, titleId, text);
        if (edit) edits.push(edit);
        continue;
      }
      const before = await resolveIn("before", from, reference);
      let rewrite: Rewrite | null = null;
      let expected: string | null = null;
      if (before.kind === "item") {
        const item = moved(nest, before.path);
        const line = lineOf(text, link.range.start);
        const source = text.slice(link.range.start, link.range.end);
        if (item.nest !== to.nest) {
          breaking.push({
            nestRootPath: nest,
            path,
            line,
            link: source,
            reason: "another-nest",
            copyPath,
          });
          continue;
        }
        if (reaches(await resolveIn("after", to, reference), item.path)) continue;
        const works = copy && (await stillOpens(nest, to, reference, before.path));
        if (left && works) continue;
        expected = item.path;
        const candidates = await rewrites(from, to, link, written, before.path, item.path, text);
        for (const candidate of candidates) {
          const rewritten = rewrittenReference(link, candidate.replacement);
          if (reaches(await resolveIn("after", to, rewritten), item.path)) {
            rewrite = candidate;
            break;
          }
        }
        if (!rewrite) {
          if (works) continue;
          breaking.push({
            nestRootPath: nest,
            path,
            line,
            link: source,
            reason: "no-path",
            copyPath,
          });
          continue;
        }
      } else if (before.kind === "broken" && before.reason === "not-found") {
        rewrite = brokenRewrite(from, to, link, written);
      }
      if (!rewrite || rewrite.replacement === written) continue;
      edits.push(editOf(text, link, rewrite, expected));
    }
    plan.breaking.push(...breaking);
    if (copy && !withSource) {
      await addFile(nest, path, from, false, text, bytes, links, staying, repositories);
      return;
    }
    await addFile(nest, path, to, withSource, text, bytes, links, edits, repositories);
    // The original of a copied file stays, and may need its own edits.
    if (copy) await addFile(nest, path, from, false, text, bytes, links, staying, repositories);
  }

  /** `link`'s edit to `rewrite`, for planning: `expected` is the item it reaches after. */
  function editOf(
    text: string,
    link: ParsedLink,
    rewrite: Rewrite,
    expected: string | null,
  ): PlannedEdit {
    const { start, end } = link.targetRange!;
    const source = text.slice(link.range.start, link.range.end);
    const offset = start - link.range.start;
    return {
      start,
      end,
      line: lineOf(text, link.range.start),
      before: source,
      after: source.slice(0, offset) + rewrite.replacement + source.slice(end - link.range.start),
      replacement: rewrite.replacement,
      note: rewrite.note,
      expected,
    };
  }

  /**
   * Adds the file at `path` with `edits`, edited at `to`: to the plan, or, when it can't be edited,
   * to the links left or the files skipped.
   */
  async function addFile(
    nest: string,
    path: string,
    to: Place,
    withSource: boolean,
    text: string,
    bytes: Uint8Array,
    links: ParsedLink[],
    edits: PlannedEdit[],
    repositories: string[],
  ): Promise<void> {
    const absolute = resolve(nest, ...path.split("/"));
    if (edits.length === 0) return;
    // A copied file's own entries are shown at its place in the copy, apart from its original's.
    const copied = copy && withSource;
    const copyPath = copied ? to.path : undefined;
    if (leftAlone(nest, path)) {
      // A link that reaches nothing now doesn't break by being left.
      for (const edit of edits) {
        if (edit.note === "still-broken") continue;
        plan.breaking.push({
          nestRootPath: nest,
          path,
          line: edit.line,
          link: edit.before,
          reason: "left",
          copyPath,
        });
      }
      return;
    }

    // Skip link edits inside `.git` and nested repositories. For a copy, check both
    // repositories at the destination and those copied with the folder.
    const inRepository = copied
      ? inRepositoryAt(to) ||
        repositories.some(
          (repository) => isWithin(move!.source, repository) && isWithin(repository, path),
        )
      : repositories.some((repository) => isWithin(repository, path)) || isGitPath(path);
    const skip = inRepository
      ? "git-repository"
      : // A file that moves is checked only once it has moved.
        // A copy keeps its original's mode, so the original's tells.
        (done || !withSource || copy) &&
          !(await canWrite(fs, done ? resolve(to.nest, ...to.path.split("/")) : absolute))
        ? "unwritable"
        : (await editsCheckOut(text, links, edits, to))
          ? null
          : "check-failed";
    if (skip) {
      plan.skipped.push({
        nestRootPath: nest,
        path,
        reason: skip,
        links: edits.length,
        copyPath,
      });
      return;
    }
    plan.files.push({
      nestRootPath: nest,
      path,
      editNestRootPath: to.nest,
      editPath: to.path,
      movesWithSource: withSource,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      edits: edits.map(({ expected: _, ...edit }) => edit),
    });
  }

  /**
   * Parses the file again with its edits: the same links, each written as planned, and each edited
   * link that reached an item reaching it after the move.
   */
  async function editsCheckOut(
    text: string,
    links: ParsedLink[],
    edits: PlannedEdit[],
    to: Place,
  ): Promise<boolean> {
    const edited = splice(text, edits);
    const again = linksIn(edited, options.parser);
    if (again?.length !== links.length) return false;
    const byStart = new Map(edits.map((edit) => [edit.start, edit]));
    for (const [index, link] of links.entries()) {
      const now = again[index]!;
      const edit = link.targetRange ? byStart.get(link.targetRange.start) : undefined;
      const source = text.slice(link.range.start, link.range.end);
      if (
        now.type !== link.type ||
        edited.slice(now.range.start, now.range.end) !== (edit?.after ?? source)
      ) {
        return false;
      }
      if (
        edit?.expected &&
        !reaches(await resolveIn("after", to, referenceOf(now)), edit.expected)
      ) {
        return false;
      }
    }
    return true;
  }

  // After the move, a repository that moved is named by its place before it, as the files are.
  const repositoriesOf = new Map(nests.map((nest) => [nest, [] as string[]]));
  for (const nest of nests) {
    for (const repository of catalogs.get(nest)!.repositories) {
      const place = done ? unmoved(nest, repository) : { nest, path: repository };
      repositoriesOf.get(place.nest)!.push(place.path);
    }
  }
  /** Whether `place` is in a repository below its Nest's top, or in a `.git`. */
  const inRepositoryAt = (place: Place) =>
    (repositoriesOf.get(place.nest) ?? []).some((repository) => isWithin(repository, place.path)) ||
    isGitPath(place.path);
  for (const nest of nests) {
    const catalog = catalogs.get(nest)!;
    const repositories = repositoriesOf.get(nest)!;
    const files = options.moved
      ? options.moved.files
          .filter((file) => resolve(file.nestRootPath) === nest)
          .map((file) => file.path)
      : catalogMarkdownFiles(catalog.entries);
    await eachLimited(files, (path) => planFile(nest, path, repositories));
    // After the move, plan only the requested files. Before it, list each unreadable folder once
    // because files we can't see inside it may link to items being moved.
    if (done) continue;
    for (const path of catalog.unreadable ?? []) {
      plan.skipped.push({
        nestRootPath: nest,
        path,
        reason: "unreadable",
        folder: true,
        links: null,
      });
    }
  }

  const order = (
    a: { nestRootPath: string; path: string },
    b: { nestRootPath: string; path: string },
  ) => a.nestRootPath.localeCompare(b.nestRootPath) || a.path.localeCompare(b.path);
  plan.files.sort(order);
  plan.skipped.sort(order);
  plan.breaking.sort((a, b) => order(a, b) || a.line - b.line);
  return plan;
}
