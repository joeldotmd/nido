/** The system error code a file error carries, such as `ENOENT` or `EACCES`, or undefined. */
export function fileErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  const code: unknown = Reflect.get(error, "code");
  return typeof code === "string" ? code : undefined;
}

/**
 * Whether nothing can be at the path. A path under a file gives ENOTDIR on Linux and macOS, and
 * ENOENT on Windows.
 */
export function isMissingPathError(error: unknown): boolean {
  const code = fileErrorCode(error);
  return code === "ENOENT" || code === "ENOTDIR";
}

/**
 * Only EACCES and EPERM indicate a lack of permission to read or watch the path. Treating I/O
 * errors the same way could hide a failing drive.
 */
export function isPermissionError(error: unknown): boolean {
  const code = fileErrorCode(error);
  return code === "EACCES" || code === "EPERM";
}

/** Codes for making a hard link on a file system without them, such as FAT or exFAT. */
export const NO_HARD_LINKS: ReadonlySet<string | undefined> = new Set([
  "EPERM",
  "ENOTSUP",
  "EOPNOTSUPP",
  "ENOSYS",
  // Windows says "invalid function" there, which Bun and Node report as EISDIR.
  "EISDIR",
]);

const FILE_ERROR_REASONS: Readonly<Record<string, string>> = {
  EACCES: "permission denied",
  EPERM: "permission denied",
  ENOTDIR: "part of the path isn't a folder",
  ELOOP: "too many symbolic links",
  EIO: "the drive couldn't be read",
  EMFILE: "too many files are open",
  ENFILE: "too many files are open",
};

/** Why a file couldn't be read, in plain words such as "permission denied"; never the raw error. */
export function plainFileErrorReason(error: unknown): string {
  const code = fileErrorCode(error);
  if (code === undefined) return "an unexpected error";
  // A code without plain wording still helps someone look the problem up.
  return FILE_ERROR_REASONS[code] ?? `an unexpected error (${code})`;
}
