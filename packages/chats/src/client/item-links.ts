/** What relative and full paths in a chat are read against. */
export type LinkPlaces = {
  /** The chat's working folder as the server names it: `~`, `~/…` or a full path. */
  folder: string;
  /** Each name the Nest's top folder goes by: its full path, and its `~/…` form. */
  nestFolders: readonly string[];
  /** False while a name is missing, so a path that matches none may still be in the Nest. */
  complete: boolean;
};

/** An item's path in the Nest, and the `#…` to go to inside it, or "". */
export type LinkedItem = { kind: "item"; path: string; hash: string };

/** A full URL, such as `https:`, or a scheme a browser acts on, read the way a browser reads it. */
function hasScheme(href: string): boolean {
  const url = href.replace(/^[\u0000-\u0020]+/u, "").replace(/[\t\n\r]/gu, "");
  return /^[a-z][a-z\d+.-]*:/iu.test(url);
}
/** `file.ts:12` and `file.ts:12:3`, which would otherwise read as the scheme `file.ts:`. */
const LINE_AFTER_NAME = /^[^:/?#]*\.[\w-]+:\d+(?::\d+)?(?:[?#].*)?$/u;
const WINDOWS_DRIVE = /^[a-z]:(?:[\\/]|%5c)/iu;
/** An item's own address in Nido, `/n/<nest>/<kind>/<title>-<id>`, or the Nest's. */
const NIDO_ADDRESS = /^\/n\/[^/]+-[\da-z]+(?:[/?#]|$)/iu;

/**
 * Whether a link in a reply is written as a path to a file or folder. Web links, links with any
 * other scheme, Nido's own addresses and places in the reply itself (`#…`) aren't.
 */
export function isPathLink(href: string): boolean {
  if (/^(?:$|[#?]|\/\/)/u.test(href) || NIDO_ADDRESS.test(href)) return false;
  return !hasScheme(href) || LINE_AFTER_NAME.test(href) || WINDOWS_DRIVE.test(href);
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Resolves `.` and `..`, or returns null when the path climbs above where it starts. */
function plainPath(path: string): string | null {
  const start = path.startsWith("/") ? "/" : "";
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.length === 0 || (parts.length === 1 && /^(?:~|[a-z]:)$/iu.test(parts[0]!))) {
      return null;
    } else parts.pop();
  }
  return start + parts.join("/");
}

/**
 * Finds the item a path link names, by its text alone: nothing here asks whether the item exists,
 * so a link can't tell what's on the disk. A relative path starts at the chat's folder. A full
 * path inside the Nest becomes a path in it; any other path that starts with `/` counts from the
 * Nest's top, as on a Page. `:12` after a name becomes `#L12`.
 */
export function linkedItem(href: string, places: LinkPlaces): LinkedItem | { kind: "outside" } {
  const hashAt = href.indexOf("#");
  const beforeHash = hashAt === -1 ? href : href.slice(0, hashAt);
  const withLine = beforeHash.split("?")[0]!;
  const line = /^(.*?[^/:]):(\d+)(?::\d+)?$/su.exec(withLine);
  const hash = hashAt === -1 ? (line ? `L${line[2]}` : "") : decoded(href.slice(hashAt + 1));

  const name = decoded(line ? line[1]! : withLine);
  // A full path outside the Nest reads as one from the Nest's top, as `/projects/a.md` is meant.
  const fromTop = name.startsWith("/") ? (plainPath(name)?.slice(1) ?? null) : null;
  const at = itemAt(name, places) ?? fromTop;
  return at === null ? { kind: "outside" } : { kind: "item", path: at || ".", hash };
}

/**
 * The path in the Nest of the item at `written`, a plain path read as `linkedItem` reads a link's.
 * Null when it's outside the Nest.
 */
export function itemAt(written: string, places: LinkPlaces): string | null {
  const windows = places.nestFolders.some((folder) => WINDOWS_DRIVE.test(folder));
  const slashes = (path: string) => (windows ? path.replaceAll("\\", "/") : path);
  const named = slashes(written);
  const full = /^(?:\/|~(?:\/|$))/u.test(named) || WINDOWS_DRIVE.test(named);
  const path = plainPath(full ? named : `${slashes(places.folder)}/${named}`);
  if (path === null) return null;

  for (const name of places.nestFolders) {
    const top = plainPath(slashes(name));
    if (top === null) continue;
    if (path === top) return ".";
    if (path.startsWith(`${top}/`)) return path.slice(top.length + 1);
  }
  return null;
}
