import { lstat, readFile } from "node:fs/promises";
import { z } from "zod";
import { writeTextFileAtomic } from "../filesystem/atomic-write.js";
import { isMissingPathError } from "../filesystem/file-errors.js";
import { takeFileLock } from "../filesystem/file-lock.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { placeTrust } from "./access-places.js";

export const WRITABLE_BY_OTHERS = 0o022;

/** Why saved data can no longer be trusted. */
export type AccessFileProblem = "loosened" | "unreadable";

/** Null data without a problem means nothing was saved yet. */
export type AccessFileRead<T> = { saved: T | null; problem: AccessFileProblem | null };

/** Rejects an untrusted file or parent folder, even if the JSON looks valid. */
export async function readAccessFile<T>(
  folder: string,
  path: string,
  schema: z.ZodType<T>,
): Promise<AccessFileRead<T>> {
  const file = await placeTrust(path, "file", WRITABLE_BY_OTHERS);
  if (file === "missing") return { saved: null, problem: null };
  const parent = await placeTrust(folder, "folder", WRITABLE_BY_OTHERS);
  if (file === "loosened" || parent === "loosened") return { saved: null, problem: "loosened" };
  try {
    return { saved: schema.parse(JSON.parse(await readFile(path, "utf8"))), problem: null };
  } catch (error) {
    if (isMissingPathError(error)) return { saved: null, problem: null };
    if (error instanceof SyntaxError || error instanceof z.ZodError) {
      return { saved: null, problem: "unreadable" };
    }
    throw error;
  }
}

/** An exposed file or folder. Mode is null if it belongs to another account or is a symbolic link. */
export type ExposedPlace = {
  path: string;
  kind: "file" | "folder";
  mode: "700" | "600" | null;
};

export async function findExposedPlace(folder: string, path: string): Promise<ExposedPlace | null> {
  for (const place of [
    { path: folder, kind: "folder", mode: "700" },
    { path, kind: "file", mode: "600" },
  ] as const) {
    if ((await placeTrust(place.path, place.kind, WRITABLE_BY_OTHERS)) !== "loosened") continue;
    // Restrictive mode alone cannot make a symlink or another account's file trustworthy.
    const chmodHelps = (await placeTrust(place.path, place.kind, 0)) === "trusted";
    return { path: place.path, kind: place.kind, mode: chmodHelps ? place.mode : null };
  }
  return null;
}

/** Includes ownership and permissions so cached data cannot outlive a change in trust. */
export async function accessFileStamp(folder: string, path: string): Promise<string> {
  const stamp = async () => {
    try {
      const { ino, size, mode, uid, mtimeNs, ctimeNs } = await lstat(path, { bigint: true });
      return [ino, size, mode, uid, mtimeNs, ctimeNs].join(":");
    } catch (error) {
      if (isMissingPathError(error)) return "missing";
      throw error;
    }
  };
  const parent = await placeTrust(folder, "folder", WRITABLE_BY_OTHERS);
  return `${parent} ${await stamp()}`;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Locks across processes until `run` ends. Only `save` changes the file. */
export async function withAccessFileLock<T>(
  path: string,
  what: string,
  run: (save: (data: object) => Promise<void>) => Promise<T>,
): Promise<T> {
  const release = await takeFileLock(
    {
      ...nodeFileSystem,
      describe: nodeFileSystem.describe!,
      writeTextExclusive: nodeFileSystem.writeTextExclusive!,
    },
    path,
    wait,
  );
  if (!release) {
    throw new Error(`Unable to save ${what}: another update is in progress. Try again.`);
  }
  try {
    return await run((data) =>
      writeTextFileAtomic(path, `${JSON.stringify(data)}\n`, { tempMode: 0o600 }),
    );
  } finally {
    await release();
  }
}
