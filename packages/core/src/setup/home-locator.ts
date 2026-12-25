import { dirname, isAbsolute, join } from "node:path";
import { z } from "zod";
import { writeTextAtomic } from "../filesystem/atomic-write.js";
import { plainFileErrorReason } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { createId } from "../utils/id.js";
import { userFolder } from "./user-folders.js";

// v2: the older Nido's locator also says `nido.home-locator.v1`, with other fields.
const HOME_LOCATOR_SCHEMA = "nido.home-locator.v2";

const AbsolutePathSchema = z.string().refine((path) => isAbsolute(path));

const homeLocatorSchema = z.object({
  schema: z.literal(HOME_LOCATOR_SCHEMA),
  homePath: AbsolutePathSchema,
});

// The older Nido wrote `home_path`; early builds of this one wrote `homePath` under v1.
const olderHomeLocatorSchema = z.object({
  schema: z.literal("nido.home-locator.v1"),
  home_path: AbsolutePathSchema.optional().catch(undefined),
  homePath: AbsolutePathSchema.optional().catch(undefined),
});

/** What the user config locator says about the Home saved by `nido setup`. */
export type HomeLocator =
  | { status: "missing" }
  /** Not a locator: edited by hand, another file, or not JSON. Counts as not set up. */
  | { status: "invalid" }
  /** Written by an older Nido. `homePath` is the Home it names, null when it names none. */
  | { status: "older"; homePath: string | null }
  | { status: "ok"; homePath: string };

/** The locator exists but can't be read. The message names the file and the reason in plain words. */
export class HomeLocatorReadError extends Error {
  constructor(
    readonly locatorPath: string,
    readonly reason: string,
  ) {
    super(`Unable to read your saved Nido Home location (\`${locatorPath}\`): ${reason}.`);
    this.name = "HomeLocatorReadError";
  }
}

/**
 * Where `nido setup` saves the Home's location, in the per-OS user config folder. Background
 * services often run without a home folder in `env`, so `homedir` is the fallback. Null when
 * neither gives an absolute path.
 */
export function homeLocatorPath(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
  homedir?: () => string,
): string | null {
  const configFolder = userFolder("config", env, platform, homedir);
  return configFolder ? join(configFolder, "nido", "home.json") : null;
}

/**
 * A missing file, an older format or another file is not an error. Any other read failure throws
 * a `HomeLocatorReadError`.
 */
export async function readHomeLocator(
  locatorPath: string,
  fs: Pick<FileSystem, "stat" | "readText"> = nodeFileSystem,
): Promise<HomeLocator> {
  let text: string;
  try {
    const entry = await fs.stat(locatorPath);
    if (!entry) return { status: "missing" };
    if (entry.kind !== "file") return { status: "invalid" };
    text = await fs.readText(locatorPath);
  } catch (error) {
    throw new HomeLocatorReadError(locatorPath, plainFileErrorReason(error));
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { status: "invalid" };
  }
  const parsed = homeLocatorSchema.safeParse(value);
  if (parsed.success) return { status: "ok", homePath: parsed.data.homePath };
  const older = olderHomeLocatorSchema.safeParse(value);
  if (!older.success) return { status: "invalid" };
  return { status: "older", homePath: older.data.home_path ?? older.data.homePath ?? null };
}

/**
 * A file in another format is copied to a `.bak` file before the save replaces it, and that path
 * is returned. A failed save or a crash leaves the old file in place, and a failed save removes
 * the copy. Something that isn't a file, such as a folder, can't be replaced by a rename, so it's
 * moved to the `.bak` path instead.
 */
export async function saveHomeLocator(
  locatorPath: string,
  homePath: string,
  fs: Pick<FileSystem, "stat" | "readText" | "mkdir" | "writeText" | "rename" | "remove"> &
    Pick<Partial<FileSystem>, "writeTextExclusive" | "copyFileExclusive"> = nodeFileSystem,
): Promise<{ backupPath?: string }> {
  const existing = await readHomeLocator(locatorPath, fs);
  let backupPath: string | undefined;
  let copied = false;
  try {
    if (existing.status === "invalid" || existing.status === "older") {
      backupPath = `${locatorPath}.${createId()}.bak`;
      if ((await fs.stat(locatorPath))?.kind === "file") {
        copied = true;
        await copyLocatorFile(fs, locatorPath, backupPath);
      } else {
        await fs.rename(locatorPath, backupPath);
      }
    }
    await fs.mkdir(dirname(locatorPath));
    const content = `${JSON.stringify({ schema: HOME_LOCATOR_SCHEMA, homePath }, null, 2)}\n`;
    await writeTextAtomic(fs, locatorPath, content);
  } catch (error) {
    // The old locator is still in place, so its copy would only be a stray file.
    if (copied && backupPath) await fs.remove(backupPath).catch(() => undefined);
    throw error;
  }
  return backupPath ? { backupPath } : {};
}

async function copyLocatorFile(
  fs: Pick<FileSystem, "readText" | "writeText"> &
    Pick<Partial<FileSystem>, "writeTextExclusive" | "copyFileExclusive">,
  source: string,
  target: string,
): Promise<void> {
  // A byte copy keeps a file that isn't text as it was; a file system without one copies the text.
  if (fs.copyFileExclusive) return fs.copyFileExclusive(source, target);
  const text = await fs.readText(source);
  if (fs.writeTextExclusive) return fs.writeTextExclusive(target, text);
  return fs.writeText(target, text);
}
