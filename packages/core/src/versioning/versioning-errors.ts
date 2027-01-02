import { userInfo } from "node:os";
import { dirname, isAbsolute, relative } from "node:path";
import { fileErrorCode, isPermissionError } from "../filesystem/file-errors.js";
import { GitCommandError } from "../git/git-errors.js";

export type VersioningErrorCode =
  | "home-invalid"
  | "nest-invalid"
  | "device-invalid"
  /** Something else occupies the path where Nido needs a folder. */
  | "folder-invalid"
  | "git-failed"
  | "git-timeout"
  | "save-busy"
  | "history-moved"
  | "history-damaged"
  | "storage-full"
  | "read-only"
  | "read-denied"
  | "write-denied"
  /** This account can't open the folder with the Home's histories. */
  | "versions-private"
  /** The Home has no folder with histories. */
  | "versions-missing"
  /** The account saving versions must own the file or folder, even if it has write access. */
  | "wrong-owner";

export type VersioningErrorFacts = {
  /** The file or folder where the operation failed. */
  path?: string;
  /** Diagnostics, such as Git's own text. Never show it to users. */
  detail?: string;
  /** The system account that was refused access, when it has a name. */
  account?: string | null;
};

/**
 * A version history operation that couldn't finish. `message` is only the code: get the text for
 * users from `versioningErrorText`.
 */
export class VersioningError extends Error {
  readonly path: string | undefined;
  readonly detail: string | undefined;
  readonly account: string | null;

  constructor(
    readonly code: VersioningErrorCode,
    facts: VersioningErrorFacts = {},
  ) {
    super(code);
    this.name = "VersioningError";
    this.path = facts.path;
    this.detail = facts.detail;
    this.account = facts.account ?? null;
  }
}

/** The text users see for a Nest that can't be saved, or null for a code that has no text yet. */
export function versioningErrorText(error: VersioningError, nestName: string): string | null {
  if (error.code !== "write-denied" || !error.path || !error.account) return null;
  return `Unable to save new versions of files in "${nestName}". Nido can't write to \`${error.path}\`. You can fix this by giving \`${error.account}\` access to that folder.`;
}

/** Null when the system has no name for this account, such as in some containers. */
export function systemAccountName(): string | null {
  try {
    return userInfo().username || null;
  } catch {
    return null;
  }
}

const FULL_DISK_CODES: ReadonlySet<string | undefined> = new Set(["ENOSPC", "EDQUOT"]);
// Any other refused system call counts as a write.
const READ_CALLS: ReadonlySet<unknown> = new Set([
  "scandir",
  "opendir",
  "readdir",
  "read",
  "stat",
  "lstat",
  "access",
  "readlink",
]);
const GIT_READ_REFUSED =
  /could not open .* for reading|unable to open loose object|unable to read|could not read|cannot read|opendir/i;

function isInside(folder: string, path: string): boolean {
  const rest = relative(folder, path);
  return rest === "" || (!rest.startsWith("..") && !isAbsolute(rest));
}

/** `storagePath`, or the folder that failed when it's somewhere else. */
function failedFolder(storagePath: string, error: unknown, read: boolean): string {
  const path = error instanceof Error && "path" in error ? error.path : undefined;
  if (typeof path !== "string" || !isAbsolute(path) || isInside(storagePath, path)) {
    return storagePath;
  }
  return read ? path : dirname(path);
}

/**
 * Turns a failed Git command or file operation into a `VersioningError`. `storagePath` is the
 * folder the operation works in. Any other error is returned unchanged.
 */
export function versioningFailure(
  error: unknown,
  storagePath: string,
  account: string | null = systemAccountName(),
): unknown {
  if (error instanceof GitCommandError) return gitFailure(error, storagePath, account);
  const code = fileErrorCode(error);
  const detail = error instanceof Error ? error.message : code;
  const syscall = error instanceof Error && "syscall" in error ? error.syscall : undefined;
  const read = isPermissionError(error) && READ_CALLS.has(syscall);
  const path = failedFolder(storagePath, error, read);
  if (FULL_DISK_CODES.has(code)) return new VersioningError("storage-full", { path, detail });
  if (code === "EROFS") return new VersioningError("read-only", { path, detail });
  if (isPermissionError(error)) {
    return new VersioningError(read ? "read-denied" : "write-denied", { path, detail, account });
  }
  return error;
}

function gitFailure(error: GitCommandError, path: string, account: string | null): VersioningError {
  const { stderr } = error;
  const facts = { path, detail: `${error.message}\n${stderr}`, account };
  if (error.exitCode === "timeout") return new VersioningError("git-timeout", facts);
  if (/No space left on device|Disk quota exceeded/i.test(stderr)) {
    return new VersioningError("storage-full", facts);
  }
  if (/Read-only file system/i.test(stderr)) return new VersioningError("read-only", facts);
  if (/Permission denied|Operation not permitted|insufficient permission/i.test(stderr)) {
    const code = GIT_READ_REFUSED.test(stderr) ? "read-denied" : "write-denied";
    return new VersioningError(code, facts);
  }
  return new VersioningError("git-failed", facts);
}
