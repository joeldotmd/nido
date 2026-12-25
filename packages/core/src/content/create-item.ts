import { posix } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { fileErrorCode, plainFileErrorReason } from "../filesystem/file-errors.js";
import { MAX_NAME_BYTES } from "../filesystem/nest-exclusions.js";
import type { ProjectSubtype } from "../templates/types.js";
import type {
  CreateItemErrorCode,
  CreateItemExisting,
  NewItem,
  NewProjectTemplate,
} from "./content-contract.js";
import { recordCreatedPaths, removeCreatedPaths } from "./created-paths.js";
import { createContainer, createFile } from "./filesystem-creation.js";
import { ProtectedContentPathError, resolveSafeContentMutationTarget } from "./mutation-safety.js";
import { readPageHead } from "./page-head-cache.js";
import { createPage } from "./page-lifecycle.js";
import { createProject } from "./project-lifecycle.js";
import { freeCopyName, UploadError } from "./upload-names.js";

/** The name a new Page gets when none is typed; a taken one is numbered, `Untitled (2)`. */
export const UNTITLED_PAGE_NAME = "Untitled";

/** The templates a new Project can start from, the default first. */
export const NEW_PROJECT_TEMPLATES = [
  "general",
  "software",
  "research",
  "lightweight",
] as const satisfies readonly (NewProjectTemplate & ProjectSubtype)[];

/** A new item Core refuses to make. Nothing was written. */
export class CreateItemError extends Error {
  constructor(
    readonly code: CreateItemErrorCode,
    message: string,
    /** For `name-taken`: what has the name, when it could be told. */
    readonly existing?: CreateItemExisting,
  ) {
    super(message);
    this.name = "CreateItemError";
  }
}

type CreateItemFileSystem = Pick<
  FileSystem,
  "stat" | "readText" | "writeText" | "mkdir" | "readdir" | "rename" | "remove"
> &
  Pick<
    Partial<FileSystem>,
    "writeTextExclusive" | "mkdirExclusive" | "removeFile" | "removeDirectory"
  >;

/**
 * Roll back partial creation so the name stays available. Log cleanup failures and throw the
 * original error.
 */
async function createProjectOrNothing(
  rootPath: string,
  path: string,
  template: NewProjectTemplate,
  fs: CreateItemFileSystem,
  warn: (message: string) => void,
): Promise<void> {
  const recorded = recordCreatedPaths(fs);
  try {
    await createProject(rootPath, path, { fs: recorded.fs, subtype: template });
  } catch (error) {
    const failed = await removeCreatedPaths(fs, recorded.created);
    if (failed.length > 0) {
      warn(
        `create-item: project-cleanup partial; ${failed.length} of ${recorded.created.length} new items left (${[...new Set(failed)].join(", ")})`,
      );
    }
    throw error;
  }
}

/** A file system error's code, such as `EACCES`; not the code of one of Nido's own errors. */
function systemCode(error: unknown): string | undefined {
  const code = fileErrorCode(error);
  return code !== undefined && /^E[A-Z0-9]+$/u.test(code) ? code : undefined;
}

/**
 * `what` is the new item's name in backticks, or "in" and its folder. Errors without a file system
 * code are Nido's own and pass through.
 */
function fileFailure(what: string, error: unknown): unknown {
  const code = systemCode(error);
  if (code === undefined) return error;
  const cannot = (reason: string) => `Unable to create ${what}: ${reason}`;
  // Something holds the folder open, such as another app on Windows: not a permission the user lacks.
  if (code === "EBUSY")
    return new CreateItemError("not-permitted", cannot("it is being used by another app"));
  if (code === "EACCES" || code === "EPERM") {
    return new CreateItemError("not-permitted", cannot("you don't have the necessary permissions"));
  }
  const reason = plainFileErrorReason(error);
  return new CreateItemError(
    "failed",
    cannot(
      reason.startsWith("an unexpected error") ? `the file system returned \`${code}\`` : reason,
    ),
  );
}

/**
 * Classify folders by `page.md` and its role. Symlinks count as files. Missing or unreadable paths
 * return undefined.
 */
async function existingAt(
  fs: CreateItemFileSystem,
  path: string,
): Promise<CreateItemExisting | undefined> {
  const entry = await fs.stat(path).catch(() => null);
  if (entry === null) return undefined;
  if (entry.kind !== "directory") return "file";
  const pageFile = posix.join(path, "page.md");
  if ((await fs.stat(pageFile).catch(() => null))?.kind !== "file") return "folder";
  const head = await readPageHead(pageFile, {}, fs).catch(() => null);
  return head?.role === "project" ? "project" : "page";
}

function checkName(name: string): void {
  const bad =
    name.trim() === "" ||
    name === "." ||
    name === ".." ||
    /[/\\\0]/u.test(name) ||
    Buffer.byteLength(name) > MAX_NAME_BYTES;
  if (bad)
    throw new CreateItemError("invalid-name", `Unable to create \`${name}\`: not a valid name`);
}

/**
 * Returns the Nest path. Pages use a folder with `page.md`. Projects default to `general` and roll
 * back on failure, warning if cleanup fails. Writes under `.nido` or `.git` throw
 * `ProtectedContentPathError`.
 */
export async function createItem(
  rootPath: string,
  item: NewItem,
  options: { fs?: CreateItemFileSystem; warn?: (message: string) => void } = {},
): Promise<{ path: string }> {
  const fs = options.fs ?? nodeFileSystem;
  const noFolder = () =>
    new CreateItemError(
      "folder-not-found",
      `Unable to create: the folder \`${item.folder}\` doesn't exist`,
    );
  // A folder outside the Nest or past a symlink counts as missing. Past a file, the check passes
  // and the lookup that follows reports ENOTDIR on Linux and macOS, or a missing path on Windows.
  const inFolder = `in \`${item.folder}\``;
  const folder = await resolveSafeContentMutationTarget(fs, rootPath, item.folder).catch(
    (error: unknown) => {
      if (error instanceof ProtectedContentPathError) throw error;
      if (systemCode(error) !== undefined) throw fileFailure(inFolder, error);
      throw noFolder();
    },
  );
  const found = await fs.stat(folder.absolutePath).catch((error: unknown) => {
    throw fileErrorCode(error) === "ENOTDIR" ? noFolder() : fileFailure(inFolder, error);
  });
  if (found?.kind !== "directory") throw noFolder();
  const pathOf = (name: string) =>
    folder.relativePath === "." ? name : posix.join(folder.relativePath, name);
  const existing = (name: string) => existingAt(fs, posix.join(folder.absolutePath, name));
  const isTaken = async (name: string) =>
    (await fs.stat(posix.join(folder.absolutePath, name)).catch((error: unknown) => {
      throw fileFailure(inFolder, error);
    })) !== null;

  let name = item.name;
  if (name === undefined) {
    if (item.kind !== "page") {
      throw new CreateItemError("invalid-name", "Unable to create: a name is needed");
    }
    name = (await isTaken(UNTITLED_PAGE_NAME))
      ? await freeCopyName(UNTITLED_PAGE_NAME, true, isTaken).catch(async (error: unknown) => {
          // Every numbered name is taken too.
          throw error instanceof UploadError
            ? new CreateItemError(
                "name-taken",
                `Unable to create \`${UNTITLED_PAGE_NAME}\`: the name is taken`,
                await existing(UNTITLED_PAGE_NAME),
              )
            : error;
        })
      : UNTITLED_PAGE_NAME;
  }
  checkName(name);
  const path = pathOf(name);
  // A `.nido` or `.git` name is refused as such, even where one is already there.
  await resolveSafeContentMutationTarget(fs, rootPath, path).catch((error: unknown) => {
    throw fileFailure(inFolder, error);
  });
  const taken = async () =>
    new CreateItemError(
      "name-taken",
      `Unable to create \`${name}\`: the name is taken`,
      await existing(name),
    );
  if (await isTaken(name)) throw await taken();

  try {
    if (item.kind === "page") await createPage(rootPath, path, { fs });
    else if (item.kind === "project") {
      const template = item.template ?? "general";
      await createProjectOrNothing(rootPath, path, template, fs, options.warn ?? console.warn);
    } else if (item.kind === "folder") await createContainer(rootPath, path, { fs });
    else await createFile(rootPath, path, { fs });
  } catch (error) {
    // Something took the name between the check and the write.
    if (fileErrorCode(error) === "EEXIST") throw await taken();
    throw fileFailure(`\`${name}\``, error);
  }
  return { path };
}
