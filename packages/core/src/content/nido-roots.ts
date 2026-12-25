import { dirname, parse, resolve } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { homeLocatorPath, readHomeLocator, saveHomeLocator } from "../setup/home-locator.js";

async function findMarkerRoot(
  startPath: string,
  marker: string,
  fs: Pick<FileSystem, "stat">,
): Promise<string | null> {
  let current = resolve(startPath);
  const root = parse(current).root;
  while (true) {
    const markerStat = await fs.stat(resolve(current, ".nido", marker));
    if (markerStat?.kind === "file") return current;
    if (current === root) return null;
    current = dirname(current);
  }
}

export function findNidoNestRoot(
  startPath: string,
  fs: Pick<FileSystem, "stat"> = nodeFileSystem,
): Promise<string | null> {
  return findMarkerRoot(startPath, "nest.json", fs);
}

/** True when `path` holds `.nido/home.json`. */
export async function isNidoHome(
  path: string,
  fs: Pick<FileSystem, "stat"> = nodeFileSystem,
): Promise<boolean> {
  return (await fs.stat(resolve(path, ".nido", "home.json")))?.kind === "file";
}

export const NO_HOME_MESSAGE = "No Nido Home is set up yet. Run `nido setup`.";

export const OLDER_LOCATOR_MESSAGE =
  "Unable to read your saved Home location: it uses an older format. Run `nido home use <path>`.";

/** The saved Home's folder isn't a Nido Home: a drive not connected, a sync not finished, or moved. */
export function savedHomeMissingMessage(homePath: string): string {
  // `home use`, which also moves the background monitor to the new place.
  return `Unable to find your Home at \`${homePath}\`. If it's on a drive, connect it and try again. If you moved it, run \`nido home use <path>\`.`;
}

/** The refusal of a folder that isn't a Home, for `nido home use` and `nido setup --home` alike. */
export function notAHomeMessage(homePath: string): string {
  return `Unable to use \`${homePath}\`: it isn't a Home (it has no \`.nido/home.json\`).`;
}

/**
 * Only the saved locator names the Home, never the current folder or an environment variable. A
 * missing locator, or another file in its place, returns null: not set up. A saved Home that isn't
 * a Home throws; it never falls back silently. A locator from an older Nido is rewritten, keeping
 * a `.bak`, and throws if it names no Home or can't be rewritten. An unreadable locator throws
 * `HomeLocatorReadError`. Tests pass their own `homedir` and `platform`.
 */
export async function resolveHomePath({
  env,
  fs = nodeFileSystem,
  homedir,
  platform = process.platform,
}: {
  env: Readonly<Record<string, string | undefined>>;
  fs?: Parameters<typeof saveHomeLocator>[2];
  homedir?: () => string;
  platform?: NodeJS.Platform;
}): Promise<string | null> {
  const locatorPath = homeLocatorPath(env, platform, homedir);
  if (!locatorPath) return null;
  const locator = await readHomeLocator(locatorPath, fs);
  if (locator.status === "older") return convertOlderLocator(locatorPath, locator.homePath, fs);
  if (locator.status !== "ok") return null;
  if (!(await isNidoHome(locator.homePath, fs))) {
    throw new Error(savedHomeMissingMessage(locator.homePath));
  }
  return locator.homePath;
}

async function convertOlderLocator(
  locatorPath: string,
  homePath: string | null,
  fs: Parameters<typeof saveHomeLocator>[2],
): Promise<string> {
  if (!homePath || !(await isNidoHome(homePath, fs))) throw new Error(OLDER_LOCATOR_MESSAGE);
  try {
    await saveHomeLocator(locatorPath, homePath, fs);
  } catch {
    // Another Nido app may have converted it first; its result is as good as ours.
    const again = await readHomeLocator(locatorPath, fs).catch(() => null);
    if (again?.status !== "ok" || again.homePath !== homePath) {
      throw new Error(OLDER_LOCATOR_MESSAGE);
    }
  }
  return homePath;
}

/** `resolveHomePath`, or the "not set up" error when no Home is found. */
export async function requireHomePath(
  options: Parameters<typeof resolveHomePath>[0],
): Promise<string> {
  const homePath = await resolveHomePath(options);
  if (!homePath) throw new Error(NO_HOME_MESSAGE);
  return homePath;
}
