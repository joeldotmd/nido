import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { attachmentKind, attachmentKindBytes, type Attachment } from "../../contract";
import { ChatsRequestError } from "../threads/request-error";

/** The declared byte count lets the writer detect a stream that ends early. */
export type ByteBody = { bytes: AsyncIterable<Uint8Array>; length: number };

const keepMs = 24 * 60 * 60 * 1000;
const cleanEveryMs = 60 * 60 * 1000;
const unfinished = ".part-";

/** Keeps unsent files in the private Chats state folder until cleanup. */
export class Uploads {
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(readonly folder: string) {}

  /** Run before accepting uploads so every unfinished directory belongs to a previous run. */
  async start(): Promise<void> {
    await this.#remove((name) => name.startsWith(unfinished));
    await this.removeOld();
    this.#timer = setInterval(() => void this.removeOld().catch(() => {}), cleanEveryMs);
    this.#timer.unref();
  }

  close(): void {
    clearInterval(this.#timer);
  }

  /** Rename the directory only when the full file and its metadata can appear together. */
  async add(name: string, { bytes, length }: ByteBody): Promise<Attachment> {
    const id = randomUUID();
    const staged = path.join(this.folder, `${unfinished}${id}`);
    await mkdir(staged, { recursive: true, mode: 0o700 });
    try {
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
      await rm(staged, { recursive: true, force: true });
      throw error;
    }
  }

  removeOld(): Promise<void> {
    return this.#remove(async (name) => {
      const { mtimeMs } = await stat(path.join(this.folder, name));
      return Date.now() - mtimeMs > keepMs;
    });
  }

  async #remove(when: (name: string) => boolean | Promise<boolean>): Promise<void> {
    const names = await readdir(this.folder).catch(() => []);
    await Promise.all(
      names.map(async (name) => {
        if (await Promise.resolve(when(name)).catch(() => false)) {
          await rm(path.join(this.folder, name), { recursive: true, force: true });
        }
      }),
    );
  }
}
