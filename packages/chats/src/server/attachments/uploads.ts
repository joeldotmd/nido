import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { attachmentKind, attachmentKindBytes, ChatsLimits, type Attachment } from "../../contract";
import type { EngineLog } from "../engine/options";
import { ChatsRequestError } from "../threads/request-error";

/** The declared byte count lets the writer detect a stream that ends early. */
export type ByteBody = { bytes: AsyncIterable<Uint8Array>; length: number };

const keepMs = 24 * 60 * 60 * 1000;
const cleanEveryMs = 60 * 60 * 1000;
const unfinished = ".part-";

/** Keeps unsent files in the private Chats state folder until cleanup. */
export class Uploads {
  #timer: ReturnType<typeof setInterval> | undefined;
  /** Reserve the full size up front so concurrent uploads share the same limit. */
  readonly #sizes = new Map<string, number>();

  constructor(
    readonly folder: string,
    private readonly log: EngineLog = () => {},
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
      throw new ChatsRequestError("uploads-full", "Too many files are waiting to be sent.");
    }
    const id = randomUUID();
    this.#sizes.set(id, length);
    const staged = path.join(this.folder, `${unfinished}${id}`);
    try {
      await mkdir(staged, { recursive: true, mode: 0o700 });
      let size = 0;
      let start = new Uint8Array();
      const file = await open(path.join(staged, "file"), "wx", 0o600);
      try {
        for await (const chunk of bytes) {
          size += chunk.byteLength;
          if (size > length) break;
          if (start.length < attachmentKindBytes) start = Buffer.concat([start, chunk]);
          await file.writeFile(chunk);
        }
      } finally {
        await file.close();
      }
      if (size !== length) {
        throw new ChatsRequestError("invalid-request", "The file didn't arrive whole.");
      }
      const attachment: Attachment = { id, name, kind: attachmentKind(start), size };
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
        throw new ChatsRequestError("disk-full", "There's no space left on the disk.");
      }
      throw error;
    }
  }

  removeOld(): Promise<void> {
    return this.#remove(async (name) => {
      const { mtimeMs } = await stat(path.join(this.folder, name));
      return Date.now() - mtimeMs > keepMs;
    });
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
