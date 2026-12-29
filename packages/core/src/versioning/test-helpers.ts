import { lstat, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findGitProgram, type GitProgram } from "../git/git-program.js";
import { createGitRunner, type GitRunner } from "../git/git-runner.js";
import { createId } from "../utils/id.js";
import type { DeviceIdentity } from "./device-identity.js";
import type { SnapshotFile } from "./save-snapshot.js";

/** A new empty folder under the system's temp folder, by its real path. */
export async function tempFolder(name: string): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), `nido-${name}-`)));
}

export function removeFolder(path: string): Promise<void> {
  return rm(path, { recursive: true, force: true });
}

let program: Promise<GitProgram> | undefined;

/** The system's Git, looked up once for the whole test run. */
export function testGitProgram(): Promise<GitProgram> {
  return (program ??= findGitProgram());
}

export async function testGitRunner(): Promise<GitRunner> {
  return createGitRunner({ program: await testGitProgram() });
}

export function gitText(result: { stdout: Buffer }): string {
  return result.stdout.toString("utf8").trim();
}

/** Fails when Git finds anything wrong with a history. */
export async function checkHistory(git: GitRunner, gitDir: string): Promise<void> {
  await git.run(["fsck", "--strict", "--no-dangling"], { gitDir });
}

export function testDevice(): DeviceIdentity {
  return { version: 1, id: createId(), name: "studio", createdAt: "2026-11-10T09:30:00.000Z" };
}

/** A Home with only its marker file, at `<root>/home`. */
export async function createTestHome(root: string): Promise<string> {
  const home = join(root, "home");
  await mkdir(join(home, ".nido"), { recursive: true });
  await writeFile(join(home, ".nido", "home.json"), `${JSON.stringify({ version: 1 })}\n`);
  return home;
}

/** Writes a file under `root`, making its folders. `path` uses "/". */
export async function writeTestFile(root: string, path: string, content: string): Promise<void> {
  const file = join(root, ...path.split("/"));
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, content);
}

export async function describeTestFile(root: string, path: string): Promise<SnapshotFile | null> {
  const found = await lstat(join(root, ...path.split("/")), { bigint: true }).catch(() => null);
  if (!found) return null;
  return {
    kind: found.isSymbolicLink() ? "symlink" : "file",
    size: Number(found.size),
    mtimeNs: found.mtimeNs.toString(),
    mode: Number(found.mode),
  };
}

export async function listTestFiles(
  root: string,
  ...paths: string[]
): Promise<Map<string, SnapshotFile>> {
  const list = new Map<string, SnapshotFile>();
  for (const path of paths) {
    const facts = await describeTestFile(root, path);
    if (facts === null) throw new Error(`${path} is missing`);
    list.set(path, facts);
  }
  return list;
}

/** `path` and everything in it, with the permission bits. */
export async function permissionsUnder(path: string): Promise<Map<string, number>> {
  const names = await readdir(path, { recursive: true });
  const found = new Map<string, number>();
  for (const file of [path, ...names.map((name) => join(path, name))]) {
    found.set(file, (await lstat(file)).mode & 0o777);
  }
  return found;
}

/** Runs `work` with this umask, for this process and the Git it starts. */
export async function withUmask<Result>(
  umask: number,
  work: () => Promise<Result>,
): Promise<Result> {
  const before = process.umask(umask);
  try {
    return await work();
  } finally {
    process.umask(before);
  }
}

export function rejection(run: Promise<unknown>): Promise<unknown> {
  return run.then(
    () => null,
    (reason: unknown) => reason,
  );
}
