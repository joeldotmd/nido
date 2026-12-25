import { posix } from "node:path";

/** A move between two paths from a Nest's top. */
export type PathMove = { source: string; target: string };

const MARKDOWN_EXTENSION = /\.md$/iu;

/** Whether `path` is `root` or inside it. */
export function isWithin(root: string, path: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

/** Where the item at `path` is after `move`, or null when the move doesn't take it. */
export function movedPath(move: PathMove, path: string): string | null {
  return isWithin(move.source, path) ? move.target + path.slice(move.source.length) : null;
}

/**
 * Returns null when the move doesn't take the path. A path written without `.md` still follows its
 * Markdown file, and a trailing `/` stays.
 */
export function movedWrittenPath(move: PathMove, written: string): string | null {
  const slash = written.length > 1 && written.endsWith("/") ? "/" : "";
  const path = slash ? written.slice(0, -1) : written;
  const moved =
    movedPath(move, path) ??
    (MARKDOWN_EXTENSION.test(move.source) && path === move.source.replace(MARKDOWN_EXTENSION, "")
      ? move.target.replace(MARKDOWN_EXTENSION, "")
      : null);
  return moved === null ? null : moved + slash;
}

/** A Nest path as a link from a file in `fromFolder` writes it, keeping a `./` and a trailing `/`. */
export function relativeLinkPath(fromFolder: string, to: string, written: string): string {
  const slash = to.length > 1 && to.endsWith("/") ? "/" : "";
  // From the top, so `relative` never reads the working folder.
  let path = posix.relative(`/${fromFolder}`, `/${slash ? to.slice(0, -1) : to}`) || ".";
  if (written.startsWith("./") && !path.startsWith(".")) path = `./${path}`;
  return path + slash;
}

/** The path of the item at `itemPath` from the Nest's top, as a wiki link writes it. */
export function wikiFullPath(itemPath: string, keepExtension: boolean): string {
  return keepExtension ? itemPath : itemPath.replace(MARKDOWN_EXTENSION, "");
}

/** A wiki link's target in parts: spaces around the path, the path, and its `#heading`. */
export type WikiTargetParts = { lead: string; path: string; trail: string; heading: string };

export function wikiTargetParts(target: string): WikiTargetParts {
  const hashAt = target.indexOf("#");
  const written = hashAt === -1 ? target : target.slice(0, hashAt);
  const path = written.trim();
  const lead =
    path === "" ? written : written.slice(0, written.length - written.trimStart().length);
  const trail = path === "" ? "" : written.slice(written.trimEnd().length);
  return { lead, path, trail, heading: hashAt === -1 ? "" : target.slice(hashAt) };
}

export function joinWikiTarget(parts: WikiTargetParts, path: string): string {
  return parts.lead + path + parts.trail + parts.heading;
}

/** A Markdown link's destination as written: its path, then its `?query` and `#heading`. */
export function markdownTargetParts(destination: string): { path: string; rest: string } {
  const end = destination.search(/[?#]/u);
  const path = end === -1 ? destination : destination.slice(0, end);
  return { path, rest: destination.slice(path.length) };
}

const MARKDOWN_ESCAPE = /\\([!-/:-@[-`{-~])/gu;

/** A destination's text without Markdown's backslash escapes, as the parser reads it. */
export function unescapeDestination(destination: string): string {
  return destination.replace(MARKDOWN_ESCAPE, "$1");
}

function decodedSegment(segment: string): string | null {
  try {
    return decodeURIComponent(unescapeDestination(segment));
  } catch {
    return null;
  }
}

function percentEncoded(character: string): string {
  const code = character.codePointAt(0)!;
  return code < 0x80
    ? `%${code.toString(16).toUpperCase().padStart(2, "0")}`
    : encodeURIComponent(character);
}

/**
 * Preserve existing escapes on unchanged segments. New segments need fewer escapes inside angle
 * brackets, where spaces and parentheses are valid.
 */
export function markdownDestinationPath(path: string, written: string, bracketed: boolean): string {
  const known = new Map<string, string>();
  for (const segment of written.split("/")) {
    const decoded = decodedSegment(segment);
    if (decoded !== null && !known.has(decoded)) known.set(decoded, segment);
  }
  const unsafe = bracketed ? /[%#?<>\\\r\n]/gu : /[%#?<>\\()\s]/gu;
  return path
    .split("/")
    .map((segment) => known.get(segment) ?? segment.replace(unsafe, percentEncoded))
    .join("/");
}
