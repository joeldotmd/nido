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
import { ChatsRequestError } from "../threads/request-error";

/** The declared byte count lets the writer detect a stream that ends early. */
export type ByteBody = { bytes: AsyncIterable<Uint8Array>; length: number };

const keepMs = 24 * 60 * 60 * 1000;
const cleanEveryMs = 60 * 60 * 1000;
const unfinished = ".part-";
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
  ) {}

  /** Run before accepting uploads so every unfinished directory belongs to a previous run. */
  async start(): Promise<void> {
    this.#timer = setInterval(() => void this.removeOld(), cleanEveryMs);
    this.#timer.unref();
    await this.#remove((name) => name.startsWith(unfinished));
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
   * Returns uploads in the requested order. Extending their lifetime by 24h keeps cleanup
   * from deleting them before the service saves the message.
   */
  async find(ids: readonly string[]): Promise<Attachment[]> {
    const found = await Promise.all(
      ids.map(async (id) => {
        try {
          const folder = path.join(this.folder, id);
          const text = await readFile(path.join(folder, "upload.json"), "utf8");
          const { version: _, ...attachment } = SavedUploadSchema.parse(JSON.parse(text));
          await utimes(folder, new Date(), new Date());
          return attachment;
        } catch {
          return null;
        }
      }),
    );
    const gone = ids.filter((_, place) => found[place] === null);
    if (gone.length > 0) throw notFound(gone);
    return found.filter((each) => each !== null);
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
    await this.#remove(
      async (name) => old.includes(name) && !queued.has(name) && (await this.#isOld(name)),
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
