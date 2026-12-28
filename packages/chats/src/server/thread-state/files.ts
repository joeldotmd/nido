import { mkdir, readFile } from "node:fs/promises";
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

/**
 * The file's text, or null when it doesn't exist. Every write goes through a temporary file and a
 * rename, so a write cut short leaves the old text, never half of the new.
 */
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

/**
 * Returns an empty list if the file is missing. Only lines that pass `wanted`
 * are parsed and checked against the schema.
 */
export async function readJsonLines<S extends z.ZodType>(
  path: string,
  schema: S,
  current: number,
  wanted: (line: string) => boolean = () => true,
): Promise<z.output<S>[]> {
  const text = await readTextIfFile(path);
  if (text === null) return [];
  return text
    .split("\n")
    .map((line, index) => ({ line, where: `${path} line ${index + 1}` }))
    .filter(({ line }) => line !== "" && wanted(line))
    .map(({ line, where }) => parseVersioned(parseJson(line, where), schema, current, where));
}

/** The text of a JSON Lines file: one record per line, each line ending in a newline. */
export function jsonLines(records: readonly unknown[]): string {
  return records.map((record) => `${JSON.stringify(record)}\n`).join("");
}
