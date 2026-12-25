import type { FileSystem } from "../../filesystem/filesystem.js";
import { inspectPathChain } from "../../filesystem/path-safety.js";
import { assertEntryWithinHome } from "../blueprint/entries.js";
import type { SetupFinding } from "../types.js";

export async function assertSafeHomePath(
  fs: Pick<FileSystem, "stat">,
  homePath: string,
  relativePath: string,
): Promise<void> {
  assertEntryWithinHome(homePath, relativePath);
  const issue = await inspectPathChain(fs, homePath, relativePath.replace(/\\/g, "/"));
  if (!issue) return;

  if (issue.kind === "root-ancestor-symlink") {
    throw new Error(`Nido Home path traverses symlink ancestor: "${issue.path}"`);
  }
  if (issue.kind === "root-ancestor-not-directory") {
    throw new Error(`Nido Home ancestor is not a directory: "${issue.path}"`);
  }

  if (issue.kind === "root-symlink") {
    throw new Error(`Nido Home path is a symlink: "${homePath}"`);
  }
  if (issue.kind === "root-not-directory") {
    throw new Error(`Nido Home path is not a directory: "${homePath}"`);
  }
  if (issue.kind === "symlink") {
    throw new Error(`Path traverses symlink inside Nido Home: "${relativePath}"`);
  }
  throw new Error(`Path ancestor is not a directory inside Nido Home: "${relativePath}"`);
}

export function recoveryPathErrorToFinding(error: unknown, homePath: string): SetupFinding | null {
  if (!(error instanceof Error)) return null;
  const message = error.message;
  if (
    message.includes("Nido Home path is a symlink") ||
    message.includes("Nido Home path traverses symlink ancestor") ||
    message.includes("Path traverses symlink inside Nido Home")
  ) {
    return {
      id: `unsafe-symlink:${homePath}`,
      code: "unsafe-symlink",
      severity: "conflict",
      message,
      path: homePath,
    };
  }
  if (
    message.includes("Path ancestor is not a directory inside Nido Home") ||
    message.includes("Nido Home ancestor is not a directory") ||
    message.includes("Nido Home path is not a directory")
  ) {
    return {
      id: `path-type-conflict:${homePath}`,
      code: "path-type-conflict",
      severity: "conflict",
      message,
      path: homePath,
    };
  }
  return null;
}
