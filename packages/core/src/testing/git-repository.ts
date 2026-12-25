import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Write a minimal repository directly to avoid slow Windows process startup and platform-specific
 * Git defaults.
 */
export async function writeGitRepository(dir: string): Promise<void> {
  await mkdir(join(dir, ".git", "objects"), { recursive: true });
  await mkdir(join(dir, ".git", "refs"));
  await writeFile(join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
}
