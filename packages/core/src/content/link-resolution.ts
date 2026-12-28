import { posix } from "node:path";
import { slug } from "github-slugger";
import { isPermissionError } from "../filesystem/file-errors.js";
import type { FileSystem } from "../filesystem/filesystem.js";
import { isValidUuidv7 } from "../utils/id.js";
import type { LinkFragment, LinkTarget } from "./content-contract.js";
import type { IdMap } from "./id-map.js";
import { inspectContent, resolveContentPath, type InspectContentOptions } from "./inspect.js";
import { schemeLinkTarget } from "./link-schemes.js";
import { nidoTitleId, type LinkReference } from "./link-reference.js";
import { addTo } from "./pages.js";
import { ContentInspectError } from "./types.js";

export { nidoTitleId, type LinkReference };

export type ResolveLinkOptions = {
  nestId: string;
  idMap: IdMap;
  /** Where items are looked up: the disk by default, or the Nest as a move will leave it. */
  fs?: Pick<FileSystem, "stat" | "readText">;
};

const MARKDOWN_EXTENSION = /\.md$/iu;

/** The ID map turned around: each path's ID, and the paths by Page name. */
type PathIndex = { idAt: Map<string, string>; pathsByName: Map<string, string[]> };

const pathIndexes = new WeakMap<IdMap, PathIndex>();

function pageName(path: string): string {
  return posix.basename(path).replace(MARKDOWN_EXTENSION, "");
}

function pathIndex(idMap: IdMap): PathIndex {
  let index = pathIndexes.get(idMap);
  if (!index) {
    index = { idAt: new Map(), pathsByName: new Map() };
    for (const [id, path] of idMap) {
      index.idAt.set(path, id);
      addTo(index.pathsByName, pageName(path), path);
    }
    pathIndexes.set(idMap, index);
  }
  return index;
}

function broken(reason: Extract<LinkTarget, { kind: "broken" }>["reason"], raw: string) {
  return { kind: "broken", reason, raw } satisfies LinkTarget;
}

function itemTarget(
  options: ResolveLinkOptions,
  path: string,
  fragment: LinkFragment | null,
): LinkTarget {
  const id = pathIndex(options.idMap).idAt.get(path) ?? null;
  return { kind: "item", nestId: options.nestId, path, id, fragment };
}

/** A path from the Nest's top, or null when it leaves the Nest. */
function withinNest(path: string): string | null {
  const normal = posix.normalize(path);
  return normal === ".." || normal.startsWith("../") ? null : normal;
}

function decoded(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/** A block ID, else a heading anchor, as is or made from a wiki link's heading text. */
function fragmentOf(text: string, headingText: boolean): LinkFragment {
  if (isValidUuidv7(text)) return { kind: "block", blockId: text };
  return { kind: "heading", anchor: headingText ? slug(text) : text };
}

/**
 * With `"folder"`, the folder exists but we can't read its contents to tell if it's a page.
 * With `"inside"`, we can't tell whether anything exists at the path inside that folder.
 */
type FoundItem = { path: string; page: boolean; unreadable?: "folder" | "inside" };
type Found = FoundItem | "missing" | "outside";

/** The item at a Nest path: a Page folder's `page.md` gives the Page folder. */
async function itemAt(
  nestRoot: string,
  path: string,
  fs: ResolveLinkOptions["fs"],
): Promise<Found> {
  // Links don't need to know about repositories, so Git isn't asked.
  const options = { isRepositoryRoot: async () => false, fs };
  try {
    const entry = await inspectContent(nestRoot, path, options);
    // Nido's own `.nido` folder isn't something a Page links to.
    if (entry.system) return "missing";
    return { path: entry.path, page: "kind" in entry && entry.kind === "page" };
  } catch (error) {
    if (isPermissionError(error)) return unreadableItemAt(nestRoot, path, options);
    if (!(error instanceof ContentInspectError)) throw error;
    return error.code === "outside-root" ? "outside" : "missing";
  }
}

/** A permission error doesn't mean the item is gone, so keep the link to the path as written. */
async function unreadableItemAt(
  nestRoot: string,
  path: string,
  options: InspectContentOptions,
): Promise<FoundItem> {
  try {
    const folder = await inspectContent(nestRoot, path, { ...options, unreadableAsFolder: true });
    return { path: folder.path, page: false, unreadable: "folder" };
  } catch (error) {
    if (!isPermissionError(error)) throw error;
    const { relativePath } = resolveContentPath(nestRoot, path);
    const item =
      posix.basename(relativePath) === "page.md" ? posix.dirname(relativePath) : relativePath;
    return { path: item, page: MARKDOWN_EXTENSION.test(item), unreadable: "inside" };
  }
}

async function resolveMarkdownLink(
  nestRoot: string,
  pagePath: string,
  link: Extract<LinkReference, { kind: "markdown" }>,
  options: ResolveLinkOptions,
): Promise<LinkTarget> {
  const { href } = link;
  const withScheme = schemeLinkTarget(href);
  if (withScheme !== null) return withScheme;

  const hashAt = href.indexOf("#");
  const fragmentText = hashAt === -1 ? "" : decoded(href.slice(hashAt + 1));
  const fragment = fragmentText ? fragmentOf(fragmentText, false) : null;
  const id = nidoTitleId(link.title);
  const idPath = id === null ? undefined : options.idMap.get(id);
  if (idPath !== undefined) return itemTarget(options, idPath, fragment);

  const written = (hashAt === -1 ? href : href.slice(0, hashAt)).split("?")[0]!;
  if (written === "" && fragment) return { kind: "fragment", fragment };
  const relative = decoded(written);
  if (relative === null || fragmentText === null) return broken("not-found", href);
  const path =
    relative === ""
      ? pagePath
      : relative.startsWith("/")
        ? withinNest(relative.slice(1))
        : withinNest(posix.join(posix.dirname(pagePath), relative));
  if (path === null) return broken("outside-nest", href);

  const found = await itemAt(nestRoot, path, options.fs);
  if (found === "outside") return broken("outside-nest", href);
  return found === "missing"
    ? broken("not-found", href)
    : itemTarget(options, found.path, fragment);
}

/**
 * The distinct items at `path`, with and without `.md`.
 * `maybe` is a path we couldn't inspect.
 */
async function itemsAtWikiPath(nestRoot: string, path: string, options: ResolveLinkOptions) {
  const candidates = MARKDOWN_EXTENSION.test(path) ? [path] : [path, `${path}.md`];
  const found = await Promise.all(
    candidates.map((candidate) => itemAt(nestRoot, candidate, options.fs)),
  );
  const items = found.filter((item) => typeof item !== "string");
  const inside = items.filter((item) => item.unreadable === "inside");
  const { idAt } = pathIndex(options.idMap);
  return {
    paths: [
      ...new Set(items.filter((item) => item.unreadable !== "inside").map((item) => item.path)),
    ],
    // Between `name` and `name.md`, prefer a path with a known ID, then the Markdown file.
    maybe: (inside.find((item) => idAt.has(item.path)) ?? inside.at(-1))?.path,
    outside: found.includes("outside"),
  };
}

async function resolveWikiLink(
  nestRoot: string,
  pagePath: string,
  target: string,
  options: ResolveLinkOptions,
): Promise<LinkTarget> {
  const hashAt = target.indexOf("#");
  const written = (hashAt === -1 ? target : target.slice(0, hashAt)).trim();
  const heading = hashAt === -1 ? "" : target.slice(hashAt + 1).trim();
  const fragment = heading ? fragmentOf(heading, true) : null;
  if (written === "")
    return fragment ? { kind: "fragment", fragment } : broken("not-found", target);

  const fromTop = withinNest(written.replace(/^\/+/u, ""));
  const fromPage = withinNest(posix.join(posix.dirname(pagePath), written));
  // The first level with a match wins; two matches there make the link ambiguous. Only a path from
  // the Page's folder can mean somewhere outside the Nest.
  let outside = fromPage === null;
  let maybe: string | undefined;
  for (const path of [fromTop, fromPage]) {
    if (path === null) continue;
    const level = await itemsAtWikiPath(nestRoot, path, options);
    outside ||= level.outside;
    maybe ??= level.maybe;
    if (level.paths.length > 1) return broken("ambiguous", target);
    if (level.paths[0] !== undefined) return itemTarget(options, level.paths[0], fragment);
  }

  if (!written.includes("/")) {
    const named = pathIndex(options.idMap).pathsByName.get(pageName(written)) ?? [];
    const pages = [];
    for (const path of named) {
      const found = await itemAt(nestRoot, path, options.fs);
      if (typeof found === "string") continue;
      if (found.page) pages.push(found.path);
      // We can't tell whether this folder is a page, so use it only if no confirmed page matches.
      else if (found.unreadable) maybe ??= found.path;
    }
    if (pages.length > 1) return broken("ambiguous", target);
    if (pages[0] !== undefined) return itemTarget(options, pages[0], fragment);
  }
  // No match is certain, but the target may be inside an unreadable folder.
  if (maybe !== undefined) return itemTarget(options, maybe, fragment);
  return broken(outside ? "outside-nest" : "not-found", target);
}

/**
 * Where a link in the Page at `pagePath` (its Markdown file) goes. Markdown links resolve by their
 * `nido:<id>` title first, then by path from the Page's folder, or from the Nest's top when they
 * start with `/`. Wiki links try a path from the Nest's top, then from the Page's folder, then a
 * unique Page name. Never writes.
 */
export async function resolveLink(
  nestRoot: string,
  pagePath: string,
  link: LinkReference,
  options: ResolveLinkOptions,
): Promise<LinkTarget> {
  return link.kind === "wiki"
    ? resolveWikiLink(nestRoot, pagePath, link.target, options)
    : resolveMarkdownLink(nestRoot, pagePath, link, options);
}
