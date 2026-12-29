import { rmSync } from "node:fs";
import { mkdir, mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let made: Promise<string> | undefined;

async function make(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "nido-empty-git-"));
  process.once("exit", () => rmSync(folder, { recursive: true, force: true }));
  await mkdir(join(folder, "objects"));
  await mkdir(join(folder, "refs"));
  await writeFile(join(folder, "HEAD"), "ref: refs/heads/main\n");
  return folder;
}

async function isWhole(folder: string): Promise<boolean> {
  const parts = await Promise.all(
    ["HEAD", "objects", "refs"].map((name) => stat(join(folder, name)).catch(() => null)),
  );
  return parts.every((part) => part !== null);
}

/**
 * A repository with nothing in it, for asking Git about a folder that has none. Each process makes
 * one outside the Nest and removes it on exit. The system can clear temporary files while the
 * monitor runs, so this makes another when the first is gone.
 */
export async function emptyGitFolder(): Promise<string> {
  const current = made;
  if (current) {
    const folder = await current.catch(() => null);
    if (folder !== null && (await isWhole(folder))) return folder;
  }
  // Another caller may have replaced it while this one checked.
  if (made === current) made = make();
  return made!;
}
