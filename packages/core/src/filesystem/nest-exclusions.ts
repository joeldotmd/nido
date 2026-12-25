/**
 * The names in a Nest that belong to a tool, not the person: `.nido`, `.git` and Nido's temp
 * files. Walks, watchers and writes all take them from here, so they can't drift apart. Names match
 * in any case, and on Windows in every spelling that opens the same entry (see `opened`). Paths
 * are Nest-relative, with `/` between names.
 */

type Platform = NodeJS.Platform;

/**
 * The short names Windows gives these names while they're free. If `~1` is taken it picks another
 * that can't be predicted, so `~2` and later aren't checked.
 */
const SHORT_NAMES = new Map([
  ["git~1", ".git"],
  ["nido~1", ".nido"],
]);

/**
 * `name` in lowercase, as the system opens it. On Windows, trailing dots and spaces, a `:` stream
 * suffix and the short name all open the same entry. Elsewhere those are other names.
 */
function opened(name: string, platform: Platform): string {
  const lower = name.toLowerCase();
  if (platform !== "win32") return lower;
  const long = lower.split(":")[0]!.replace(/[. ]+$/u, "");
  return SHORT_NAMES.get(long) ?? long;
}

/** Nido's own folder. Nothing walks or watches inside it. */
export function isNidoName(name: string, platform: Platform = process.platform): boolean {
  return opened(name, platform) === ".nido";
}

/**
 * A `.git` folder, or the `.git` file of a worktree or submodule. The entry itself still counts,
 * as the mark of a repository, but nothing walks or watches inside it.
 */
export function isGitName(name: string, platform: Platform = process.platform): boolean {
  return opened(name, platform) === ".git";
}

/**
 * Create a sibling name recognized by listings, the catalog, and watchers so temporary files stay
 * hidden during atomic saves.
 */
export function nidoTempName(name: string, id: string): string {
  const ending = `.nido-${id}.tmp`;
  const folderEnd = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1;
  // Most file systems allow 255 bytes per name; a long name's temp file is the ending alone.
  if (Buffer.byteLength(name.slice(folderEnd) + ending) > MAX_NAME_BYTES) {
    return name.slice(0, folderEnd) + ending;
  }
  return name + ending;
}

/** The longest name, in UTF-8 bytes, most file systems take. */
export const MAX_NAME_BYTES = 255;

const NIDO_TEMP_NAME = /\.nido-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/u;

/** Whether `name` is a temp file Nido is writing, or left behind when a write was cut short. */
export function isNidoTempName(name: string, platform: Platform = process.platform): boolean {
  return NIDO_TEMP_NAME.test(opened(name, platform));
}

function names(path: string): string[] {
  return path.split("/");
}

/** Whether `path` is inside a `.git`, at any depth. The `.git` entry itself isn't. */
export function isInsideGit(path: string, platform: Platform = process.platform): boolean {
  return names(path)
    .slice(0, -1)
    .some((name) => isGitName(name, platform));
}

/** Whether `path` is `.nido` or `.git`, or inside one of them, at any depth. */
export function isInternalPath(path: string, platform: Platform = process.platform): boolean {
  return names(path).some((name) => isNidoName(name, platform) || isGitName(name, platform));
}

/** Whether `path` is a `.git` or inside one, at any depth. Nido never writes there. */
export function isGitPath(path: string, platform: Platform = process.platform): boolean {
  return names(path).some((name) => isGitName(name, platform));
}
