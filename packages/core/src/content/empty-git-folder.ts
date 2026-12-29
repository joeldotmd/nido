import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Runs `use` with a repository that has nothing in it, for asking Git about a folder that has none.
 * Makes it outside the Nest and removes it afterwards, even if `use` fails.
 */
export async function withEmptyGitFolder<T>(use: (gitFolder: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), "nido-empty-git-"));
  try {
    await mkdir(join(folder, "objects"));
    await mkdir(join(folder, "refs"));
    await writeFile(join(folder, "HEAD"), "ref: refs/heads/main\n");
    return await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
