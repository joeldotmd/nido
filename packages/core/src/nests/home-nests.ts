import { basename, dirname, join, resolve } from "node:path";
import { fileErrorCode, plainFileErrorReason } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import type { HomeNestEntry, NestMetadata } from "../setup/execution/metadata.js";
import type { NestPurpose } from "../setup/types.js";
import {
  AdoptFolderError,
  checkAdoptFolder,
  undoAdoptFolder,
  writeAdoptFolder,
  type AdoptFolderFileSystem,
  type AdoptFolderPlan,
  type AdoptFolderRefusal,
} from "./adopt-folder.js";
import { nestPlaceOwner } from "./nest-place-owner.js";
import {
  checkRegisterNest,
  checkUnregisterNest,
  homeJsonPath,
  lockHomeNestList,
  NestRegistryError,
  readHomeNestList,
  withNest,
  withoutNest,
  writeHomeNestList,
  type NestRegistryRefusal,
  type RegistryFileSystem,
} from "./registry.js";

/**
 * Every check runs before the first write, in this order: who owns the place, the location limit,
 * the folder's rules, the list's rules. A run that still fails partway undoes what it wrote.
 */

export type NestChangeFileSystem = AdoptFolderFileSystem &
  RegistryFileSystem &
  Pick<FileSystem, "isWritable">;

export type NestChangeRefusal =
  AdoptFolderRefusal | NestRegistryRefusal | "not-owner" | "outside-nests" | "file-error";

/** A Nest can't be added or taken off as asked. Nothing was left written. */
export class NestChangeError extends Error {
  constructor(
    readonly code: NestChangeRefusal,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "NestChangeError";
  }
}

export const NOT_HOME_OWNER_MESSAGE =
  "Unable to change the Home's Nest list: only the Home's owner account can do this.";

type CallerOptions = {
  homePath: string;
  /** The calling account's ID, or null where the system has none, as on Windows. */
  callerId: number | null;
  /** Checks everything and writes nothing. Any account may, even one that isn't the owner. */
  dryRun?: boolean;
  platform?: NodeJS.Platform;
};

export type AdoptNestOptions = CallerOptions & {
  folder: string;
  /** Defaults to the folder's name. */
  slug?: string;
  /** For a new `nest.json`. Defaults to the folder's name. */
  displayName?: string;
  /** For a new `nest.json`. Defaults to `personal`. */
  purpose?: NestPurpose;
  /** For a new `nest.json`, as setup's presets set it. */
  layout?: NestMetadata["layout"];
  fs?: NestChangeFileSystem;
  idFactory?: () => string;
  /** How a refusal starts, for a caller with its own words. Defaults to "Unable to adopt `<folder>`". */
  action?: string;
  /** The command a refusal tells the person to run again. Defaults to `nido nest adopt`. */
  command?: string;
};

export type AdoptNestResult = {
  plan: AdoptFolderPlan;
  /** The Home's list entry the Nest gets. */
  entry: HomeNestEntry;
  /** A dry run by an account that isn't the owner: why the real run would be refused. */
  refusal: string | null;
  /** False for a dry run. */
  written: boolean;
};

/**
 * Makes `folder` a Nest and adds it to the Home's list. For now the folder must already be in
 * `<home>/nests`. When that limit is lifted, only this function changes.
 */
export async function adoptNest(options: AdoptNestOptions): Promise<AdoptNestResult> {
  const fs = options.fs ?? nodeFileSystem;
  const homePath = resolve(options.homePath);
  const folder = resolve(options.folder);
  const action = options.action ?? `Unable to adopt \`${folder}\``;
  const refusal = await refusingAs(action, () => ownerRefusal(options, fs, action));

  if (dirname(folder) !== join(homePath, "nests")) {
    throw new NestChangeError(
      "outside-nests",
      `${action}: for now, a Nest's folder must be in \`${join(homePath, "nests")}\`.`,
    );
  }
  const name = basename(folder);
  const plan = await refusingAs(action, () =>
    checkAdoptFolder(
      {
        folder,
        displayName: options.displayName ?? name,
        purpose: options.purpose ?? "personal",
        ...(options.layout && { layout: options.layout }),
        ...(options.command && { command: options.command }),
      },
      { fs, idFactory: options.idFactory },
    ),
  );
  const checkList = async () => {
    const list = await refusingAs(action, () => readHomeNestList(homePath, fs));
    const entry = await refusingAs(action, () =>
      checkRegisterNest(
        homePath,
        list,
        { id: plan.nest.id, slug: options.slug ?? name, folder },
        fs,
      ),
    );
    return { list, entry };
  };
  if (options.dryRun) return { plan, entry: (await checkList()).entry, refusal, written: false };

  // Held from reading the list to writing it, so another change can't come in between.
  const release = await refusingAs(action, () => lockHomeNestList(homePath, fs));
  try {
    const { list, entry } = await checkList();
    const written = await refusingAs(action, () => writeAdoptFolder(plan, fs));
    try {
      await writeHomeNestList(homePath, list, withNest(list, entry), fs);
    } catch (error) {
      await undoAdoptFolder(written, fs);
      throw asRefusal(action, error);
    }
    return { plan, entry, refusal: null, written: true };
  } finally {
    await release();
  }
}

export type UnregisterNestOptions = CallerOptions & {
  /** The Nest's slug, in any case. */
  slug: string;
  fs?: RegistryFileSystem & Pick<FileSystem, "isWritable">;
};

export type UnregisterNestResult = {
  entry: HomeNestEntry;
  refusal: string | null;
  written: boolean;
};

/** Remove only the registration. The Nest folder and all metadata stay on disk. */
export async function unregisterNest(
  options: UnregisterNestOptions,
): Promise<UnregisterNestResult> {
  const fs = options.fs ?? nodeFileSystem;
  const homePath = resolve(options.homePath);
  const action = `Unable to unregister \`${options.slug}\``;
  const refusal = await refusingAs(action, () => ownerRefusal(options, fs, action));
  const checkList = async () => {
    const list = await refusingAs(action, () => readHomeNestList(homePath, fs));
    const entry = await refusingAs(action, async () => checkUnregisterNest(list, options.slug));
    return { list, entry };
  };
  if (options.dryRun) return { entry: (await checkList()).entry, refusal, written: false };

  const release = await refusingAs(action, () => lockHomeNestList(homePath, fs));
  try {
    const { list, entry } = await checkList();
    await refusingAs(action, () => writeHomeNestList(homePath, list, withoutNest(list, entry), fs));
    return { entry, refusal: null, written: true };
  } finally {
    await release();
  }
}

export type HomeOwnerCheck =
  | { kind: "allowed" }
  | { kind: "refused"; message: string }
  /** The folder has no `home.json`, so it isn't a Home yet. */
  | { kind: "not-a-home" };

/**
 * Registration changes and setup require ownership plus write access to both `home.json` and the
 * Home's `.nido` directory.
 */
export async function checkHomeOwner(
  options: Pick<CallerOptions, "homePath" | "callerId" | "platform">,
  fs: Pick<FileSystem, "stat" | "isWritable"> = nodeFileSystem,
): Promise<HomeOwnerCheck> {
  const homePath = resolve(options.homePath);
  const owner = await nestPlaceOwner(homePath, { fs, platform: options.platform });
  if (owner.kind === "none") return { kind: "not-a-home" };
  // `home.json` is replaced by a file created beside it, next to the lock: both need `.nido`.
  const refused =
    (owner.kind === "owner" && options.callerId !== null && options.callerId !== owner.id) ||
    !(await fs.isWritable(homeJsonPath(homePath))) ||
    !(await fs.isWritable(join(homePath, ".nido")));
  return refused ? { kind: "refused", message: NOT_HOME_OWNER_MESSAGE } : { kind: "allowed" };
}

/**
 * Null when the caller may change the list. A dry run gets the refusal back as text; a real run
 * throws it. A folder that isn't a Home always throws.
 */
async function ownerRefusal(
  options: CallerOptions,
  fs: Pick<FileSystem, "stat" | "isWritable">,
  action: string,
): Promise<string | null> {
  const check = await checkHomeOwner(options, fs);
  if (check.kind === "not-a-home") {
    throw new NestChangeError(
      "not-a-home",
      `${action}: \`${resolve(options.homePath)}\` isn't set up as a Home yet. Run \`nido setup\` first.`,
    );
  }
  if (check.kind === "allowed") return null;
  if (!options.dryRun) throw new NestChangeError("not-owner", check.message);
  return check.message;
}

async function refusingAs<T>(action: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw asRefusal(action, error);
  }
}

function asRefusal(action: string, error: unknown): unknown {
  // Already in plain words, and its `code` isn't a system error's.
  if (error instanceof NestChangeError) return error;
  if (error instanceof AdoptFolderError) {
    return new NestChangeError(error.code, `${action}: ${error.reason}`);
  }
  if (error instanceof NestRegistryError) {
    return new NestChangeError(error.code, `${action}: ${error.message}`);
  }
  // Keep the original cause so callers can distinguish failures such as a full disk without
  // exposing raw system messages.
  if (fileErrorCode(error) !== undefined) {
    const path: unknown = Reflect.get(error as object, "path");
    const what =
      typeof path === "string" ? `Nido couldn't use \`${path}\`` : "Nido couldn't finish";
    return new NestChangeError(
      "file-error",
      `${action}: ${what}: ${plainFileErrorReason(error)}.`,
      { cause: error },
    );
  }
  return error;
}
