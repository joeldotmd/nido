import { extname } from "node:path";
import { MAX_NAME_BYTES } from "../filesystem/nest-exclusions.js";
import { fileErrorCode } from "../filesystem/file-errors.js";
import type {
  UploadClash,
  UploadedItem,
  UploadFailedItem,
  UploadFailureReason,
  UploadRefusal,
} from "./content-contract.js";
import { TrashError } from "./trash-types.js";
import { ContentInspectError } from "./types.js";

/**
 * `invalid-upload`: a bad plan, path or folder. `protected`: a path in `.nido` or a `.git`.
 * `upload-clash`: a name is taken and the upload didn't say what to do with it.
 */
export type UploadErrorCode = "invalid-upload" | "protected" | "upload-clash";

/** An upload Core refuses before putting anything in place. */
export class UploadError extends Error {
  constructor(
    readonly code: UploadErrorCode,
    message: string,
    /** For `upload-clash`: the names taken in the folder that the upload gave no choice for. */
    readonly clashes: UploadClash[] = [],
    /** Clients can use the reason and path without parsing the error message. */
    readonly refusal?: UploadRefusal,
  ) {
    super(message);
    this.name = "UploadError";
  }
}

const FAILURE_REASONS: Record<string, UploadFailureReason> = {
  ENOSPC: "disk-full",
  EDQUOT: "disk-full",
  EACCES: "not-allowed",
  EPERM: "not-allowed",
  EROFS: "not-allowed",
  ENAMETOOLONG: "name-too-long",
  EBUSY: "in-use",
};

/**
 * A Replace or Merge stopped because the item it replaces couldn't move to trash, so nothing was
 * replaced. The message is the trash's own sentence.
 */
export class UploadTrashError extends Error {
  constructor(error: unknown) {
    super(error instanceof Error ? error.message : String(error), { cause: error });
    this.name = "UploadTrashError";
  }
}

/** Why an item didn't land, from the error that stopped it. */
export function uploadFailure(name: string, error: unknown): UploadFailedItem {
  if (error instanceof UploadTrashError) {
    const { cause } = error;
    const refused = cause instanceof TrashError || cause instanceof ContentInspectError;
    const trash = refused && cause.refusal && { code: cause.code, refusal: cause.refusal };
    return { name, reason: "other", message: error.message, ...(trash && { trash }) };
  }
  const code = fileErrorCode(error);
  if (code === undefined) return { name, reason: "other" };
  return { name, reason: FAILURE_REASONS[code] ?? "other", code };
}

/** Some items may already be saved. Retry only the items reported as incomplete. */
export class UploadIncompleteError extends Error {
  readonly code = "upload-incomplete";
  constructor(
    readonly items: UploadedItem[],
    readonly failed: UploadFailedItem[],
    /**
     * The change ID for the items saved before the upload stopped, or `null` if no change was
     * recorded.
     */
    readonly changeId: string | null = null,
  ) {
    const landed = items.filter((item) => item.outcome !== "cancelled").length;
    const names = failed.map((item) => `“${item.name}”`).join(", ");
    super(`Unable to upload ${names}: ${landed} of ${landed + failed.length} items landed`);
    this.name = "UploadIncompleteError";
  }
}

const MAX_COPY_NUMBER = 10_000;

/**
 * Insert numbers before file extensions. Folders and names like `.env` take the number at the end.
 */
function splitName(name: string, isFolder: boolean): { stem: string; ending: string } {
  const ending = isFolder ? "" : extname(name);
  return { stem: name.slice(0, name.length - ending.length), ending };
}

/** Trim whole characters to fit the byte limit. Return null if the suffix alone exceeds it. */
function fitName(stem: string, suffix: string): string | null {
  const characters = Array.from(stem);
  while (Buffer.byteLength(characters.join("") + suffix) > MAX_NAME_BYTES) {
    if (characters.pop() === undefined) return null;
  }
  return characters.join("") + suffix;
}

/**
 * The first free name for a Keep both copy: `report.pdf` becomes `report (2).pdf`, and
 * `report (2).pdf` becomes `report (3).pdf`. A name near the length limit is shortened before the
 * number.
 */
export async function freeCopyName(
  name: string,
  isFolder: boolean,
  isTaken: (candidate: string) => Promise<boolean>,
): Promise<string> {
  const { stem, ending } = splitName(name, isFolder);
  const numbered = /^(.*) \((\d+)\)$/u.exec(stem);
  const base = numbered ? numbered[1]! : stem;
  const first = numbered ? Number(numbered[2]) + 1 : 2;
  for (let number = first; number < first + MAX_COPY_NUMBER; number += 1) {
    const candidate = fitName(base, ` (${number})${ending}`);
    if (candidate === null) break;
    if (!(await isTaken(candidate))) return candidate;
  }
  throw new UploadError("invalid-upload", `Unable to find a free name for \`${name}\``, [], {
    reason: "no-free-name",
    path: name,
  });
}

/**
 * Split relative paths on slashes. Reject empty or dot segments, backslashes, and NUL characters.
 */
export function uploadPathNames(path: string): string[] {
  const names = path.split("/");
  const bad = names.some(
    (name) => name === "" || name === "." || name === ".." || /[\\\0]/u.test(name),
  );
  if (bad)
    throw new UploadError(
      "invalid-upload",
      `Unable to upload to \`${path}\`: not a valid path`,
      [],
      {
        reason: "invalid-path",
        path,
      },
    );
  return names;
}
