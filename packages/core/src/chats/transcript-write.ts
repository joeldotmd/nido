import { dirname } from "node:path";
import { renameReplacing } from "../filesystem/atomic-write.js";
import { fileErrorCode, NO_HARD_LINKS } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { nidoTempName } from "../filesystem/nest-exclusions.js";
import {
  replaceFileText,
  ReplaceFileError,
  type ReplaceFileErrorCode,
  type ReplaceFileSystem,
} from "../filesystem/replace-file.js";
import { frontmatterBounds } from "../content/frontmatter-bounds.js";
import { readNidoPageMetadata } from "../content/page-metadata.js";
import { parseFrontmatter } from "../utils/frontmatter.js";
import { createId } from "../utils/id.js";

export type TranscriptWriteFileSystem = ReplaceFileSystem &
  Pick<FileSystem, "mkdir"> &
  Required<Pick<FileSystem, "readBytes" | "linkExclusive">>;

export type TranscriptWriteErrorCode =
  | ReplaceFileErrorCode
  /** The text's frontmatter can't be read, or it has a `nido:` block of its own. */
  | "invalid-text"
  /** The file at the path isn't UTF-8 or has no valid `nido:` block: not a transcript. */
  | "no-id";

export class TranscriptWriteError extends Error {
  constructor(
    readonly code: TranscriptWriteErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "TranscriptWriteError";
  }
}

export type TranscriptWriteResult = {
  /** The transcript's ID, from its `nido:` block. */
  id: string;
  created: boolean;
};

/**
 * Only the writer owns `nido:`. Reject unreadable frontmatter or an existing block with
 * `invalid-text` and preserve all other text.
 */
function withNidoBlock(text: string, id: string): string {
  const invalid = (reason: string) => new TranscriptWriteError("invalid-text", reason);
  const eol = /^[^\n]*\r\n/.test(text) ? "\r\n" : "\n";
  const block = ["nido:", "  schema: nido.page.v1", `  id: ${id}`, ""].join(eol);
  if (!text.startsWith("---")) return `---${eol}${block}---${eol}${text}`;

  if (!frontmatterBounds(text)) throw invalid("The transcript's frontmatter has no closing line");
  let data: unknown;
  try {
    data = parseFrontmatter(text).data;
  } catch {
    throw invalid("The transcript's frontmatter can't be read");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw invalid("The transcript's frontmatter isn't a list of fields");
  }
  if ("nido" in data) throw invalid("The transcript's text has its own `nido:` block");
  const afterOpening = text.indexOf("\n") + 1;
  const next = text.slice(0, afterOpening) + block + text.slice(afterOpening);
  // The new frontmatter must read back with this ID, so Core never has to write it again.
  let written: string | undefined;
  try {
    written = readNidoPageMetadata(next)?.id;
  } catch {
    written = undefined;
  }
  if (written !== id) throw invalid("The transcript's frontmatter can't take a `nido:` block");
  return next;
}

/** The ID in the transcript at `path`, with the bytes it was read from. */
async function readTranscriptId(
  fs: TranscriptWriteFileSystem,
  path: string,
): Promise<{ id: string; read: Uint8Array }> {
  const read = await fs.readBytes(path);
  let id: string | undefined;
  try {
    // A BOM is left out here; `replaceFileText` writes it back.
    id = readNidoPageMetadata(new TextDecoder("utf-8", { fatal: true }).decode(read))?.id;
  } catch {
    id = undefined;
  }
  if (!id) throw new TranscriptWriteError("no-id", "The file has no valid `nido:` block");
  return { id, read };
}

/**
 * Flush the temp file before it takes the path, so readers never see partial text. A hard link
 * refuses a file that's already there (`changed`). Without hard links, the rename fallback can
 * replace a file created after its last check.
 */
async function createFile(
  fs: TranscriptWriteFileSystem,
  path: string,
  content: string,
): Promise<void> {
  const changed = () => new TranscriptWriteError("changed", "A file appeared while it was written");
  const tempPath = nidoTempName(path, createId());
  try {
    await fs.writeTextExclusive(tempPath, content);
    await fs.syncFile(tempPath);
    try {
      await fs.linkExclusive(tempPath, path);
      return;
    } catch (error) {
      if (fileErrorCode(error) === "EEXIST") throw changed();
      if (!NO_HARD_LINKS.has(fileErrorCode(error))) throw error;
    }
    await renameReplacing(fs, tempPath, path, {
      beforeRename: async () => {
        if (await fs.describe(path)) throw changed();
      },
    });
  } finally {
    // After a link the temp name is a second name for the transcript; after a rename it's gone.
    await fs.remove(tempPath).catch(() => undefined);
  }
}

/**
 * Pass the whole Markdown without its `nido:` block, which this writer owns. A new file gets its ID
 * on the first write, so Core never adds one when the transcript is first opened. A rewrite keeps
 * the block, the BOM and the permissions, and the owner where the system allows. It throws `no-id`
 * when the file has no valid block, `changed` when the file changed or appeared meanwhile, and
 * `read-only` for a read-only file. Listings and change events skip the temp file, so readers see
 * one complete change.
 */
export async function writeTranscript(
  path: string,
  text: string,
  fs: TranscriptWriteFileSystem = nodeFileSystem,
): Promise<TranscriptWriteResult> {
  try {
    const before = await fs.describe(path);
    if (before && before.kind !== "file") {
      throw new TranscriptWriteError("not-a-file", "Not a regular file");
    }
    if (before) {
      const { id, read } = await readTranscriptId(fs, path);
      await replaceFileText(fs, path, withNidoBlock(text, id), read);
      return { id, created: false };
    }

    const id = createId();
    const content = withNidoBlock(text, id);
    await fs.mkdir(dirname(path));
    await createFile(fs, path, content);
    return { id, created: true };
  } catch (error) {
    if (error instanceof ReplaceFileError)
      throw new TranscriptWriteError(error.code, error.message);
    throw error;
  }
}
