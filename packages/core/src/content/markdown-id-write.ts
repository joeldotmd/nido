import { parseFrontmatter } from "../utils/frontmatter.js";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { FileSystem } from "../filesystem/filesystem.js";
import {
  isReadOnlyMode,
  replaceFileText,
  ReplaceFileError,
  type ReplaceFileSystem,
} from "../filesystem/replace-file.js";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import { NidoPageMetadataSchema, readNidoPageMetadata } from "./page-metadata.js";
import { ItemIdentityError } from "./types.js";

export type MarkdownIdWriteFileSystem = ReplaceFileSystem &
  Pick<FileSystem, "isWritable"> &
  Required<Pick<FileSystem, "readBytes">>;

/** The frontmatter's data and the body, or null when the frontmatter can't be read as a mapping. */
function parsed(text: string): { data: Record<string, unknown>; content: string } | null {
  try {
    const { data, content } = parseFrontmatter(text);
    return data && typeof data === "object" && !Array.isArray(data) ? { data, content } : null;
  } catch {
    return null;
  }
}

/**
 * `text` with `id` spliced into its `nido:` block, every other character kept: a new frontmatter
 * when there is none, a new `nido:` block before the closing line when the frontmatter has none,
 * or the old ID's characters replaced. Null when the frontmatter can't be edited safely. `text`
 * has no BOM.
 */
function withMarkdownId(text: string, id: string): string | null {
  const eol = /^[^\n]*\r\n/.test(text) ? "\r\n" : "\n";
  const nido = ["nido:", "  schema: nido.page.v1", `  id: ${id}`];
  if (!text.startsWith("---")) return ["---", ...nido, "---", ""].join(eol) + text;

  const bounds = frontmatterBounds(text);
  const front = parsed(text);
  if (!bounds || !front) return null;
  const { closingAt } = bounds;

  if (!("nido" in front.data)) {
    return text.slice(0, closingAt) + nido.join(eol) + eol + text.slice(closingAt);
  }
  const current = NidoPageMetadataSchema.safeParse(front.data.nido);
  if (!current.success) return null;
  const at = text.indexOf(current.data.id);
  if (at === -1 || at >= closingAt) return null;
  return text.slice(0, at) + id + text.slice(at + current.data.id.length);
}

function withoutId(nido: unknown): unknown {
  if (!nido || typeof nido !== "object") return nido;
  return Object.fromEntries(Object.entries(nido).filter(([key]) => key !== "id"));
}

/** Whether `after` carries `id` and the same body and other frontmatter as `before`. */
function keepsEverythingElse(before: string, after: string, id: string): boolean {
  const old = parsed(before);
  const next = parsed(after);
  if (!old || !next || old.content !== next.content) return false;
  try {
    if (readNidoPageMetadata(after)?.id !== id) return false;
  } catch {
    return false;
  }
  const { nido: oldNido, ...oldOthers } = old.data;
  const { nido: newNido, ...newOthers } = next.data;
  return (
    isDeepStrictEqual(oldOthers, newOthers) &&
    (oldNido === undefined || isDeepStrictEqual(withoutId(oldNido), withoutId(newNido)))
  );
}

/**
 * `text` with its `nido:` ID swapped for `id`, every other character kept, or null when that
 * can't be done safely. `text` has no BOM.
 */
export function withReplacedMarkdownId(text: string, id: string): string | null {
  const next = withMarkdownId(text, id);
  return next !== null && keepsEverythingElse(text, next, id) ? next : null;
}

/**
 * Writes `id` into a Markdown file's `nido:` frontmatter, changing nothing else: the body, the
 * other keys, the line endings, a leading BOM, the file's mode and its owner and group stay as they
 * were (`replaceFileText`). Returns false, having written nothing, when the file isn't UTF-8, its
 * frontmatter can't be edited safely, it's read-only, or the account can't write it. Throws
 * `item-changed` when the file changed while it was written.
 */
export async function writeMarkdownId(
  fs: MarkdownIdWriteFileSystem,
  filePath: string,
  id: string,
): Promise<boolean> {
  const before = await fs.describe(filePath);
  if (before?.kind !== "file") {
    throw new ItemIdentityError("item-changed", "The file is gone");
  }
  // A read-only file keeps its bytes; its ID goes to Nido's records instead.
  if (isReadOnlyMode(before.mode)) return false;
  if (!(await fs.isWritable(filePath)) || !(await fs.isWritable(dirname(filePath)))) return false;

  let bytes: Uint8Array;
  let text: string;
  try {
    bytes = await fs.readBytes(filePath);
    // The BOM, if any, is left out here; `replaceFileText` writes it back.
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  const next = withReplacedMarkdownId(text, id);
  if (next === null) return false;

  try {
    await replaceFileText(fs, filePath, next, bytes);
  } catch (error) {
    if (error instanceof ReplaceFileError && error.code === "read-only") return false;
    if (error instanceof ReplaceFileError) {
      throw new ItemIdentityError("item-changed", "The file changed while its ID was written");
    }
    throw error;
  }
  return true;
}
