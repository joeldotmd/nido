/** Compares a file in two versions, or a version with the file as it is now. */
import { createHash } from "node:crypto";
import { readlink } from "node:fs/promises";
import { diffLines } from "diff";
import { openNestFile } from "../../content/file-bytes.js";
import {
  NonDirectoryAncestorError,
  resolveSafeContentPath,
} from "../../content/mutation-safety.js";
import { decodeText } from "../../content/read.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import type { HistoryKind } from "../save-rules.js";
import type { VersioningReader } from "../versioning-context.js";
import { readSavedContent } from "./saved-content.js";
import type { SavedFile } from "./saved-version.js";

/** Larger text isn't compared line by line. */
const TEXT_MAX_BYTES = 1024 ** 2;
/** The time grows with the square of this. With 5,000 it can take 10 seconds. */
const MAX_CHANGED_LINES = 2000;

/** One side of a comparison. */
export type ComparedFile = {
  /** Git's ID for the content. */
  object: string;
  size: number;
  /** Null when it's too large to compare as text. */
  read: () => Promise<Uint8Array | null>;
};

export type LineChange = { text: string; change: "same" | "added" | "removed" };

export type Comparison =
  | { kind: "same" }
  | { kind: "text"; lines: LineChange[] }
  /** Not text, too large, or too different. Null when that side has no file. */
  | { kind: "sizes"; before: number | null; after: number | null };

export function savedFileToCompare(
  reader: VersioningReader,
  nestId: string,
  history: HistoryKind,
  { object, size }: Pick<SavedFile, "object" | "size">,
): ComparedFile {
  const read = async () => {
    const content = await readSavedContent(reader, nestId, history, { object }, TEXT_MAX_BYTES);
    return content.kind === "content" ? content.bytes : null;
  };
  return { object, size, read };
}

const startObject = (size: number) => createHash("sha1").update(`blob ${size}\0`);

function contentToCompare(bytes: Uint8Array): ComparedFile {
  const object = startObject(bytes.length).update(bytes).digest("hex");
  return { object, size: bytes.length, read: async () => bytes };
}

/** The file as it is in the Nest now, or null when there's none. A link counts as its own text. */
export async function currentFileToCompare(
  nestRoot: string,
  path: string,
): Promise<ComparedFile | null> {
  const resolved = await resolveSafeContentPath(nodeFileSystem, nestRoot, path).catch(
    (error: unknown) => {
      // One of its folders is a file by now.
      if (error instanceof NonDirectoryAncestorError) return null;
      throw error;
    },
  );
  if (!resolved) return null;
  const { absolutePath } = resolved;
  const found = await nodeFileSystem.stat(absolutePath);
  if (found?.kind === "symlink") {
    return contentToCompare(Buffer.from((await readlink(absolutePath)).replaceAll("\\", "/")));
  }
  if (found?.kind !== "file") return null;
  const { handle, size } = await openNestFile(nestRoot, path);
  try {
    if (size <= TEXT_MAX_BYTES) return contentToCompare(await handle.readFile());
    const hash = startObject(size);
    for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk);
    return { object: hash.digest("hex"), size, read: async () => null };
  } finally {
    await handle.close();
  }
}

/** Compares two files. Null stands for no file, so all of the other one is new or gone. */
export async function compareFiles(
  before: ComparedFile | null,
  after: ComparedFile | null,
): Promise<Comparison> {
  if (before?.object === after?.object) return { kind: "same" };
  const sizes: Comparison = {
    kind: "sizes",
    before: before?.size ?? null,
    after: after?.size ?? null,
  };
  const textOf = async (file: ComparedFile | null) => {
    if (file === null) return "";
    if (file.size > TEXT_MAX_BYTES) return null;
    const bytes = await file.read();
    return bytes && decodeText(bytes);
  };
  const [old, current] = [await textOf(before), await textOf(after)];
  if (old === null || current === null) return sizes;
  const parts = diffLines(old, current, { maxEditLength: MAX_CHANGED_LINES });
  if (!parts) return sizes;
  return {
    kind: "text",
    lines: parts.map(({ value, added, removed }) => ({
      text: value,
      change: added ? "added" : removed ? "removed" : "same",
    })),
  };
}
