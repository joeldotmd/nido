import { mkdir, open, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { writeTextFileAtomic } from "@nido/core";
import type { z } from "zod";

/** Passed through to Core's atomic write. Tests use `beforeRename` to stop a write half-way. */
export type WriteOptions = NonNullable<Parameters<typeof writeTextFileAtomic>[2]>;

// Writes to one file run one after another, so a read-change-write never loses another's change.
const queues = new Map<string, Promise<unknown>>();

/** Runs `work` once every earlier call for the same `path` has settled. */
export function inOrder<T>(path: string, work: () => Promise<T>): Promise<T> {
  const previous = queues.get(path) ?? Promise.resolve();
  const next = previous.then(work, work);
  const settled = next.catch(() => undefined);
  queues.set(path, settled);
  void settled.then(() => {
    if (queues.get(path) === settled) queues.delete(path);
  });
  return next;
}

/** Returns the file contents or null if the file is missing. */
export async function readTextIfFile(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Writes `text` through a temporary file and a rename. The chat's folder is made private to this
 * user, since step details can hold tool output with secrets.
 */
export async function writeTextFile(
  path: string,
  text: string,
  options?: WriteOptions,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeTextFileAtomic(path, text, options);
}

/**
 * Checks only the last byte before appending. If a write stopped mid-line, a newline
 * keeps the next record separate.
 */
export async function appendLines(path: string, lines: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const file = await open(path, "a+");
  try {
    const { size } = await file.stat();
    const last = Buffer.alloc(1);
    if (size > 0) await file.read(last, 0, 1, size - 1);
    await file.appendFile(size === 0 || last[0] === 0x0a ? lines : `\n${lines}`, "utf8");
  } finally {
    await file.close();
  }
}

/**
 * Checks one parsed record against `schema`. A `version` above `current` comes from a newer Nido,
 * so it's refused with that reason instead of being read as this version's shape.
 */
export function parseVersioned<S extends z.ZodType>(
  value: unknown,
  schema: S,
  current: number,
  where: string,
): z.output<S> {
  const version =
    typeof value === "object" && value !== null ? Reflect.get(value, "version") : undefined;
  if (typeof version === "number" && version > current) {
    throw new Error(
      `${where} has version ${version}, from a newer Nido. This one reads up to version ${current}.`,
    );
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(`${where} isn't valid: ${result.error.issues[0]?.message ?? "unknown shape"}.`);
  }
  return result.data;
}

function parseJson(text: string, where: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${where} isn't valid JSON.`);
  }
}

/** Reads one JSON file, or null when it doesn't exist. */
export async function readJsonFile<S extends z.ZodType>(
  path: string,
  schema: S,
  current: number,
): Promise<z.output<S> | null> {
  const text = await readTextIfFile(path);
  if (text === null) return null;
  return parseVersioned(parseJson(text, path), schema, current, path);
}

/** Returns an empty list if the file is missing. */
export async function readJsonLines<S extends z.ZodType>(
  path: string,
  schema: S,
  current: number,
): Promise<z.output<S>[]> {
  const text = await readTextIfFile(path);
  if (text === null) return [];
  return text
    .split("\n")
    .map((line, index) => ({ line, where: `${path} line ${index + 1}` }))
    .filter(({ line }) => line !== "")
    .map(({ line, where }) => parseVersioned(parseJson(line, where), schema, current, where));
}

/** The text of a JSON Lines file: one record per line, each line ending in a newline. */
export function jsonLines(records: readonly unknown[]): string {
  return records.map((record) => `${JSON.stringify(record)}\n`).join("");
}
