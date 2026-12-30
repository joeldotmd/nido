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
import { createTitledPage, PageNameError, type PageCreationResult } from "./page-lifecycle.js";
import type { PageNaming } from "./page-names.js";
import { createProject } from "./project-lifecycle.js";

/** Default page title. With the default settings, its folder is `untitled`. */
export const UNTITLED_PAGE_TITLE = "Untitled";

/** What makes a new page a Collection: one table view, and no fields. */
const NEW_COLLECTION = { collection: { views: [{ name: "Table", layout: "table" }] } };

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
  options: { fs: CreateItemFileSystem; naming: PageNaming | undefined },
  warn: (message: string) => void,
): Promise<PageCreationResult> {
  const { fs } = options;
  const recorded = recordCreatedPaths(fs);
  try {
    return await createProject(rootPath, path, {
      fs: recorded.fs,
      subtype: template,
      naming: options.naming,
    });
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

/** Create a page or project and translate naming errors into `CreateItemError`. */
async function createNamedPage(
  title: string,
  create: () => Promise<PageCreationResult>,
): Promise<{ path: string }> {
  try {
    return { path: (await create()).page.path };
  } catch (error) {
    if (error instanceof PageNameError) {
      throw new CreateItemError(
        error.code === "no-name" ? "invalid-name" : "name-taken",
        error.message,
      );
    }
    if (error instanceof ProtectedContentPathError) throw error;
    // Another item took the name after we checked it.
    if (fileErrorCode(error) === "EEXIST") {
      throw new CreateItemError(
        "name-taken",
        `Unable to create \`${title}\`: another item took the folder name. Try again.`,
      );
    }
    throw fileFailure(`\`${title}\``, error);
  }
}

/**
 * Return the new item's path in the Nest. For pages, Collections, and projects, use `item.name`
 * as the title and create a folder containing `page.md`. A Collection starts with one table view.
 * The default project template is `general`. Roll back a failed project creation and warn if
 * cleanup fails. Writes under `.nido` or `.git` throw `ProtectedContentPathError`.
 */
export async function createItem(
  rootPath: string,
  item: NewItem,
  options: {
    fs?: CreateItemFileSystem;
    warn?: (message: string) => void;
    /** Settings for naming page and project folders from their titles. */
    naming?: PageNaming;
  } = {},
): Promise<{ path: string }> {
  const fs = options.fs ?? nodeFileSystem;
  const noFolder = () =>
    new CreateItemError(
      "folder-not-found",
      `Unable to create: the folder \`${item.folder}\` doesn't exist`,
    );
  // A folder outside the Nest, past a symlink or past a file counts as missing.
  const inFolder = `in \`${item.folder}\``;
  const folder = await resolveSafeContentMutationTarget(fs, rootPath, item.folder).catch(
    (error: unknown) => {
      if (error instanceof ProtectedContentPathError) throw error;
      if (systemCode(error) !== undefined) throw fileFailure(inFolder, error);
      throw noFolder();
    },
  );
  const found = await fs.stat(folder.absolutePath).catch((error: unknown) => {
    throw fileFailure(inFolder, error);
  });
  if (found?.kind !== "directory") throw noFolder();
  const pathOf = (name: string) =>
    folder.relativePath === "." ? name : posix.join(folder.relativePath, name);
  const existing = (name: string) => existingAt(fs, posix.join(folder.absolutePath, name));
  const isTaken = async (name: string) =>
    (await fs.stat(posix.join(folder.absolutePath, name)).catch((error: unknown) => {
      throw fileFailure(inFolder, error);
    })) !== null;

  const naming = { fs, naming: options.naming };
  if (item.kind === "page" || item.kind === "collection") {
    const title = item.name ?? UNTITLED_PAGE_TITLE;
    return createNamedPage(title, () =>
      createTitledPage(rootPath, folder.relativePath, title, {
        ...naming,
        metadata: item.kind === "collection" ? NEW_COLLECTION : undefined,
      }),
    );
  }
  const name = item.name;
  if (name === undefined) {
    throw new CreateItemError("invalid-name", "Unable to create: enter a name");
  }
  if (item.kind === "project") {
    // A slash would treat part of the project title as a parent folder.
    checkName(name);
    const template = item.template ?? "general";
    return createNamedPage(name, () =>
      createProjectOrNothing(
        rootPath,
        pathOf(name),
        template,
        naming,
        options.warn ?? console.warn,
      ),
    );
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
    if (item.kind === "folder") await createContainer(rootPath, path, { fs });
    else await createFile(rootPath, path, { fs });
  } catch (error) {
    // Something took the name between the check and the write.
    if (fileErrorCode(error) === "EEXIST") throw await taken();
    throw fileFailure(`\`${name}\``, error);
  }
  return { path };
}
