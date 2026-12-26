import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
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
  /**
   * The text's frontmatter can't be read, or it has a `nido:` block of its own; or the fields on
   * disk can't be kept as written.
   */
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

const eolOf = (text: string) => (/^[^\n]*\r\n/.test(text) ? "\r\n" : "\n");

/** The `nido:` block a new transcript gets, each line ending in `eol`. */
const nidoBlock = (id: string, eol: string) =>
  ["nido:", "  schema: nido.page.v1", `  id: ${id}`, ""].join(eol);

/**
 * Only the writer owns `nido:`. Reject unreadable frontmatter or an existing block with
 * `invalid-text` and preserve all other text.
 */
function withNidoBlock(text: string, id: string): string {
  const invalid = (reason: string) => new TranscriptWriteError("invalid-text", reason);
  const eol = eolOf(text);
  const block = nidoBlock(id, eol);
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

/** The ID in the transcript at `path`, with its text and the bytes it was read from. */
async function readTranscriptId(
  fs: TranscriptWriteFileSystem,
  path: string,
): Promise<{ id: string; text: string; read: Uint8Array }> {
  const read = await fs.readBytes(path);
  let id: string | undefined;
  let text = "";
  try {
    // A BOM is left out here; `replaceFileText` writes it back.
    text = new TextDecoder("utf-8", { fatal: true }).decode(read);
    id = readNidoPageMetadata(text)?.id;
  } catch {
    id = undefined;
  }
  if (!id) throw new TranscriptWriteError("no-id", "The file has no valid `nido:` block");
  return { id, text, read };
}

/**
 * A chat's own fields, which Chats writes: any of them on disk is Chats' to write or leave out
 * (`archived`), never kept. Every other field is the person's, set on the chat, and kept.
 */
const CHAT_FIELDS: ReadonlySet<string> = new Set([
  "type",
  "schema",
  "conversation_id",
  "provider",
  "title",
  "created",
  "folder",
  "archived",
]);

/** The frontmatter's data, or null when it can't be read as fields. */
function fieldsOf(text: string): Record<string, unknown> | null {
  try {
    const { data } = parseFrontmatter(text);
    return typeof data === "object" && data !== null && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

/** Lines of the frontmatter as written, with the fields they give. */
interface FieldLines {
  /** More than one for lines that merge a map (`<<: *base`); none for comments under every field. */
  names: string[];
  /** The comments above the field, with the blank lines among them. */
  comments: string;
  lines: string;
}

/**
 * The frontmatter `lines` split into its top-level fields. Each is read after the ones above it, as
 * it may use an alias one of them defines, and takes in the lines below it until it reads.
 */
function fieldLines(lines: string): FieldLines[] {
  const fields: FieldLines[] = [];
  const known = new Set<string>();
  let above = "";
  let run: { comments: string; lines: string } | null = null;
  let comments = "";
  const readWith = (field: string) => fieldsOf(`---\n${above}${field}---\n`);
  const endRun = () => {
    if (run === null) return;
    const read = readWith(run.lines + comments);
    if (read === null) return;
    // A line that starts with `#` may still be the end of the field's text: it is when the field
    // reads differently without it.
    const held = comments.split(/(?<=\n)/u);
    while (held.length > 0 && !isDeepStrictEqual(readWith(run.lines), read)) {
      run.lines += held.shift() ?? "";
    }
    // The blank lines after it are its own, as after any field.
    while (held[0]?.trim() === "") run.lines += held.shift() ?? "";
    comments = held.join("");
    const names = Object.keys(read).filter((name) => !known.has(name));
    const last = fields.at(-1);
    // A line that adds no field is the rest of the one above it, such as `: value` under `? key`.
    if (names.length === 0 && last) last.lines += run.comments + run.lines;
    else fields.push({ names, ...run });
    for (const name of names) known.add(name);
    above += run.lines;
    run = null;
  };
  for (const line of lines.split(/(?<=\n)/u)) {
    if (line.trimStart().startsWith("#") || (comments !== "" && line.trim() === "")) {
      comments += line;
      continue;
    }
    // Blank lines above the first field.
    if (run === null && line.trim() === "") continue;
    // A field starts at the line's start; a list there (`- `) is the field above's.
    if (/^(?:[^\s#-]|-[^\s])/u.test(line)) endRun();
    if (run === null) run = { comments, lines: line };
    else run.lines += comments + line;
    comments = "";
  }
  endRun();
  if (comments !== "") fields.push({ names: [], comments, lines: "" });
  return fields;
}

/**
 * Chats' text with the `nido:` block and the person's fields from the transcript on disk, each as
 * written there, the fields after Chats' own. Checked by reading it back: Chats' fields read as
 * its text has them, and the rest as on disk.
 */
function withKeptFields(text: string, onDisk: string, id: string): string {
  const invalid = () =>
    new TranscriptWriteError("invalid-text", "The transcript's fields on disk can't be kept");
  const next = withNidoBlock(text, id);
  const eol = eolOf(text);
  const asWritten = (lines: string) => lines.replace(/\r?\n/gu, eol);
  const chats = fieldsOf(text) ?? {};
  const disk = fieldsOf(onDisk);
  const diskBounds = frontmatterBounds(onDisk);
  if (disk === null || diskBounds === null) throw invalid();
  const fields = fieldLines(onDisk.slice(onDisk.indexOf("\n") + 1, diskBounds.closingAt));
  const nido = fields.find((field) => field.names.includes("nido"));
  if (nido === undefined) throw invalid();
  const isChats = (name: string) => CHAT_FIELDS.has(name) || Object.hasOwn(chats, name);
  const keptNames = Object.keys(disk).filter((name) => name !== "nido" && !isChats(name));
  // Chats writes its own fields again; a comment someone wrote above one stays with the person's.
  let kept = "";
  let follows = false;
  for (const field of fields) {
    const staysWhole = field !== nido && !field.names.some(isChats);
    // Under another field than on disk, an indented comment could read as the end of its text.
    if (field !== nido) kept += follows ? field.comments : field.comments.trimStart();
    if (staysWhole) kept += field.lines;
    follows = staysWhole;
  }
  const bounds = frontmatterBounds(next)!;
  // In place of the block `withNidoBlock` wrote, right after the opening line.
  const afterOpening = next.indexOf("\n") + 1;
  const head =
    next.slice(0, afterOpening) +
    asWritten(nido.comments + nido.lines) +
    next.slice(afterOpening + nidoBlock(id, eol).length, bounds.closingAt) +
    asWritten(kept);
  const expected = {
    ...chats,
    nido: disk.nido,
    ...Object.fromEntries(keptNames.map((name) => [name, disk[name]])),
  };
  // Right above the closing line, a text that keeps its blank lines (`|+`) reads one too few.
  for (const end of ["", eol]) {
    const merged = head + end + next.slice(bounds.closingAt);
    if (isDeepStrictEqual(fieldsOf(merged), expected)) return merged;
  }
  throw invalid();
}

/** How many times a later write reads the file again when it changed meanwhile. */
const WRITE_TRIES = 3;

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
 * the block, the fields set on the chat, the BOM and the permissions, and the owner where the
 * system allows; when the file changed since it was read, it reads it again, up to three times. It
 * throws `no-id` when the file has no valid block, `invalid-text` when the fields on disk can't be
 * kept as written, `changed` when the file kept changing or appeared meanwhile, and `read-only`
 * for a read-only file. Listings and change events skip the temp file, so readers see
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
      for (let tries = 1; ; tries++) {
        const { id, text: onDisk, read } = await readTranscriptId(fs, path);
        try {
          await replaceFileText(fs, path, withKeptFields(text, onDisk, id), read);
          return { id, created: false };
        } catch (error) {
          // A field saved since the read: read again, to keep it.
          const changed = error instanceof ReplaceFileError && error.code === "changed";
          if (!changed || tries === WRITE_TRIES || !(await fs.describe(path))) throw error;
        }
      }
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
