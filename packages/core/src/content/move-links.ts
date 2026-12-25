import { createHash } from "node:crypto";
import { posix, resolve, sep } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { isGitPath } from "../filesystem/nest-exclusions.js";
import { isReadOnlyMode } from "../filesystem/replace-file.js";
import { readNestCatalog } from "./catalog-items.js";
import type { LinkTarget } from "./content-contract.js";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import { buildIdMap } from "./id-map.js";
import { resolveLink, type LinkReference, type ResolveLinkOptions } from "./link-resolution.js";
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
};

export type SkippedLinkFile = {
  nestRootPath: string;
  path: string;
  reason: SkippedLinkFileReason;
  /** The edits it would need, or null when it couldn't be read for links. */
  links: number | null;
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
): ParsedLink[] | null {
  const bodyStart = frontmatterBounds(text)?.bodyStart ?? 0;
  let blocks: ReturnType<MarkdownSourceParser["parse"]>;
  try {
    blocks = parser.parse(text, bodyStart);
  } catch {
    return null;
  }
  return parsedLinks(blocks, text);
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
      idMaps.after.get(place.nest)!.set(id, place.path);
    }
  }

  const lookups: Record<World, Stat> = done
    ? {
        before: remembering(afterMove(fs, targetAbsolute, sourceAbsolute)),
        after: remembering(fs),
      }
    : {
        before: remembering(fs),
        after: remembering(afterMove(fs, sourceAbsolute, targetAbsolute)),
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
  ): Promise<Rewrite[]> {
    const follow = (path: string) =>
      (move && from.nest === sourceNest ? movedWrittenPath(move, path) : null) ?? path;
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
    const worthParsing = withSource
      ? input.sourceKind === "file" || text.includes("..") || mentionsMove(text)
      : mentionsMove(text);
    if (!worthParsing) return;

    const links = linksIn(text, options.parser);
    if (!links) {
      plan.skipped.push({ nestRootPath: nest, path, reason: "unreadable", links: null });
      return;
    }
    const edits: (LinkEdit & { expected: string | null })[] = [];
    const breaking: BreakingLink[] = [];
    for (const link of links) {
      if (!link.targetRange) continue;
      const written = text.slice(link.targetRange.start, link.targetRange.end);
      const reference = referenceOf(link);
      const before = await resolveIn("before", from, reference);
      let rewrite: Rewrite | null = null;
      let expected: string | null = null;
      if (before.kind === "item") {
        const item = moved(nest, before.path);
        const line = lineOf(text, link.range.start);
        const source = text.slice(link.range.start, link.range.end);
        if (item.nest !== to.nest) {
          breaking.push({ nestRootPath: nest, path, line, link: source, reason: "another-nest" });
          continue;
        }
        if (reaches(await resolveIn("after", to, reference), item.path)) continue;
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
          breaking.push({ nestRootPath: nest, path, line, link: source, reason: "no-path" });
          continue;
        }
      } else if (before.kind === "broken" && before.reason === "not-found") {
        rewrite = brokenRewrite(from, to, link, written);
      }
      if (!rewrite || rewrite.replacement === written) continue;
      const { start, end } = link.targetRange;
      const source = text.slice(link.range.start, link.range.end);
      const offset = start - link.range.start;
      edits.push({
        start,
        end,
        line: lineOf(text, link.range.start),
        before: source,
        after: source.slice(0, offset) + rewrite.replacement + source.slice(end - link.range.start),
        replacement: rewrite.replacement,
        note: rewrite.note,
        expected,
      });
    }
    plan.breaking.push(...breaking);
    if (edits.length === 0) return;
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
        });
      }
      return;
    }

    // Nido never writes in a repository below the Nest's top, nor in a `.git`.
    const skip =
      repositories.some((repository) => isWithin(repository, path)) || isGitPath(path)
        ? "git-repository"
        : // A file that moves is checked only once it has moved.
          (done || !withSource) && !(await canWrite(fs, absolute))
          ? "unwritable"
          : (await editsCheckOut(text, links, edits, to))
            ? null
            : "check-failed";
    if (skip) {
      plan.skipped.push({ nestRootPath: nest, path, reason: skip, links: edits.length });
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
    edits: (LinkEdit & { expected: string | null })[],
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
  for (const nest of nests) {
    const catalog = catalogs.get(nest)!;
    const repositories = repositoriesOf.get(nest)!;
    const files = options.moved
      ? options.moved.files
          .filter((file) => resolve(file.nestRootPath) === nest)
          .map((file) => file.path)
      : catalogMarkdownFiles(catalog.entries);
    await eachLimited(files, (path) => planFile(nest, path, repositories));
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
