import { randomUUID } from "node:crypto";
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
  type FileHandle,
} from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  attachmentKind,
  attachmentKindBytes,
  AttachmentSchema,
  ChatsLimits,
  DimensionsSchema,
  type Attachment,
  type Dimensions,
} from "../../contract";
import { imageSize } from "../engine/image-size";
import type { EngineLog } from "../engine/options";
import { inOrder } from "../thread-state/files";
import { ChatsRequestError } from "../threads/request-error";

/** The declared byte count lets the writer detect a stream that ends early. */
export type ByteBody = { bytes: AsyncIterable<Uint8Array>; length: number };

const keepMs = 7 * 24 * 60 * 60 * 1000;
const cleanEveryMs = 60 * 60 * 1000;
const unfinished = ".part-";
/** Starts the folder name of an upload removed from a draft, until it's deleted. */
const removed = ".removed-";
/** An empty file in an upload's folder. It means a message has used the upload. */
const used = "used";
/** Photo details and color profiles can come before a JPEG's dimensions. */
const pictureHeadBytes = 1_048_576;

const SavedUploadSchema = AttachmentSchema.extend({ version: z.literal(1) });

/** Report which uploads are unavailable for this message. */
export const notFound = (ids: readonly string[]) =>
  new ChatsRequestError("attachment-not-found", "File not found.", ids);

/** Undefined if the file isn't a picture we can read. */
async function pictureDimensions(file: FileHandle): Promise<Dimensions | undefined> {
  const head = Buffer.alloc(Math.min((await file.stat()).size, pictureHeadBytes));
  const { bytesRead } = await file.read(head, 0, head.length, 0);
  const found = imageSize(head.subarray(0, bytesRead));
  return DimensionsSchema.safeParse(found && { width: found.width, height: found.height }).data;
}

/** Keeps unsent files in the private Chats state folder until cleanup. */
export class Uploads {
  #timer: ReturnType<typeof setInterval> | undefined;
  /** Reserve the full size up front so concurrent uploads share the same limit. */
  readonly #sizes = new Map<string, number>();

  constructor(
    readonly folder: string,
    private readonly log: EngineLog = () => {},
    /** Waiting messages keep their uploads regardless of age. */
    private readonly queued: (ids: readonly string[]) => Promise<ReadonlySet<string>> = async () =>
      new Set(),
    /** Another window may be sending a file while it's removed, so its message can still take it. */
    private readonly removedMs = 60_000,
  ) {}

  /** Run before accepting uploads so every unfinished or removed one belongs to a previous run. */
  async start(): Promise<void> {
    this.#timer = setInterval(() => void this.removeOld(), cleanEveryMs);
    this.#timer.unref();
    await this.#remove((name) => name.startsWith(unfinished) || name.startsWith(removed));
    await this.removeOld();
    for (const name of await this.#names()) {
      const file = await stat(path.join(this.folder, name, "file")).catch(() => null);
      this.#sizes.set(name, file?.size ?? 0);
    }
  }

  close(): void {
    clearInterval(this.#timer);
  }

  /** Rename the directory only when the full file and its metadata can appear together. */
  async add(name: string, { bytes, length }: ByteBody): Promise<Attachment> {
    let waiting = length;
    for (const size of this.#sizes.values()) waiting += size;
    if (waiting > ChatsLimits.attachmentsWaitingBytes) {
      throw new ChatsRequestError("uploads-full", "Unsent files exceed 1 GB.");
    }
    const id = randomUUID();
    this.#sizes.set(id, length);
    const staged = path.join(this.folder, `${unfinished}${id}`);
    try {
      await mkdir(staged, { recursive: true, mode: 0o700 });
      let size = 0;
      let start = new Uint8Array();
      let dimensions: Dimensions | undefined;
      const file = await open(path.join(staged, "file"), "wx+", 0o600);
      try {
        for await (const chunk of bytes) {
          size += chunk.byteLength;
          if (size > length) break;
          if (start.length < attachmentKindBytes) start = Buffer.concat([start, chunk]);
          await file.writeFile(chunk);
        }
        dimensions = await pictureDimensions(file);
      } finally {
        await file.close();
      }
      if (size !== length) {
        throw new ChatsRequestError("invalid-request", "Upload incomplete.");
      }
      const attachment: Attachment = { id, name, kind: attachmentKind(start), size };
      if (dimensions) attachment.dimensions = dimensions;
      await writeFile(
        path.join(staged, "upload.json"),
        `${JSON.stringify({ version: 1, ...attachment }, null, 2)}\n`,
        { mode: 0o600 },
      );
      await rename(staged, path.join(this.folder, id));
      return attachment;
    } catch (error) {
      this.#sizes.delete(id);
      await rm(staged, { recursive: true, force: true });
      if (Reflect.get(Object(error), "code") === "ENOSPC") {
        throw new ChatsRequestError("disk-full", "Not enough disk space.");
      }
      throw error;
    }
  }

  /**
   * Returns uploads for a message in the requested order. Restarting their 7 days keeps cleanup
   * from deleting them before the service saves the message, and marking them as used keeps
   * `discard` from deleting them. If any file is already missing, the others stay as they were.
   */
  find(ids: readonly string[]): Promise<Attachment[]> {
    return inOrder(this.folder, () => this.#find(ids));
  }

  async #find(ids: readonly string[]): Promise<Attachment[]> {
    const found = await Promise.all(
      ids.map(async (id) => {
        for (const name of [id, removed + id]) {
          try {
            const text = await readFile(path.join(this.folder, name, "upload.json"), "utf8");
            const { version: _, ...attachment } = SavedUploadSchema.parse(JSON.parse(text));
            return { name, attachment };
          } catch {
            // Try the next name.
          }
        }
        return null;
      }),
    );
    const gone = ids.filter((_, place) => found[place] === null);
    if (gone.length > 0) throw notFound(gone);
    const here = found.filter((each) => each !== null);
    const lost: string[] = [];
    await Promise.all(
      here.map(async ({ name, attachment: { id, size } }) => {
        const folder = path.join(this.folder, id);
        try {
          if (name !== id) {
            await rename(path.join(this.folder, name), folder);
            this.#sizes.set(id, size);
          }
          // A full disk must not stop the message.
          await writeFile(path.join(folder, used), "", { mode: 0o600 }).catch(() => {});
          await utimes(folder, new Date(), new Date());
        } catch (error) {
          if (Reflect.get(Object(error), "code") !== "ENOENT") throw error;
          // The upload was deleted after we read it.
          this.#sizes.delete(id);
          lost.push(id);
        }
      }),
    );
    if (lost.length > 0) throw notFound(lost);
    return here.map(({ attachment }) => attachment);
  }

  /** The upload's bytes. */
  async *read(id: string): AsyncGenerator<Uint8Array> {
    const file = await open(path.join(this.folder, id, "file"));
    try {
      yield* file.createReadStream({ autoClose: false });
    } finally {
      await file.close();
    }
  }

  /** Removes uploads after the service saves their files in the Nest. */
  remove(ids: readonly string[]): Promise<void> {
    return this.#remove((name) => ids.includes(name));
  }

  /**
   * Removes an upload that left a draft and returns whether it's gone. Its room is free at once, and
   * its files are deleted after `removedMs` unless a message takes them first. Keeps it if a message
   * has used it. That message may be waiting, or Undo send may have returned the file to other drafts.
   */
  async discard(id: string): Promise<boolean> {
    // Uploads from an earlier version have no mark.
    if ((await this.queued([id])).has(id)) return false;
    return inOrder(this.folder, async () => {
      const folder = path.join(this.folder, id);
      const marked = await stat(path.join(folder, used)).catch(() => null);
      if (marked) return false;
      const name = removed + id;
      try {
        await rename(folder, path.join(this.folder, name));
      } catch (error) {
        if (Reflect.get(Object(error), "code") === "ENOENT") return true;
        this.log({ event: "chats.uploads.not_removed", count: 1 });
        return false;
      }
      this.#sizes.delete(id);
      setTimeout(() => {
        void inOrder(this.folder, () => this.remove([name]));
      }, this.removedMs).unref();
      return true;
    });
  }

  /** Removes nothing when the waiting messages can't be read. */
  async removeOld(): Promise<void> {
    const old: string[] = [];
    for (const name of await this.#names()) {
      if (await this.#isOld(name)) old.push(name);
    }
    if (old.length === 0) return;
    const queued = await this.queued(old).catch(() => null);
    if (!queued) return;
    // A message may have claimed the upload since the first check.
    await inOrder(this.folder, () =>
      this.#remove(
        async (name) => old.includes(name) && !queued.has(name) && (await this.#isOld(name)),
      ),
    );
  }

  async #isOld(name: string): Promise<boolean> {
    const found = await stat(path.join(this.folder, name)).catch(() => null);
    return found !== null && Date.now() - found.mtimeMs > keepMs;
  }

  #names(): Promise<string[]> {
    return readdir(this.folder).catch(() => []);
  }

  /** Skip files we can't delete and log one count per pass. */
  async #remove(when: (name: string) => boolean | Promise<boolean>): Promise<void> {
    let failed = 0;
    await Promise.all(
      (await this.#names()).map(async (name) => {
        if (!(await Promise.resolve(when(name)).catch(() => false))) return;
        try {
          await rm(path.join(this.folder, name), { recursive: true, force: true });
          this.#sizes.delete(name);
        } catch {
          failed += 1;
        }
      }),
    );
    if (failed > 0) this.log({ event: "chats.uploads.not_removed", count: failed });
  }
}
