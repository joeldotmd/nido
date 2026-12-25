import { createHash } from "node:crypto";
import type { TransferFileSystem } from "./transfer-types.js";

export type ExecutableTransferFileSystem = TransferFileSystem & {
  writeTextExclusive: NonNullable<TransferFileSystem["writeTextExclusive"]>;
  appendText(path: string, content: string): Promise<void>;
  mkdirExclusive(path: string): Promise<void>;
  removeFile(path: string): Promise<void>;
  removeDirectory(path: string): Promise<void>;
  describe: NonNullable<TransferFileSystem["describe"]>;
  chmod: NonNullable<TransferFileSystem["chmod"]>;
  chown: NonNullable<TransferFileSystem["chown"]>;
  syncFile: NonNullable<TransferFileSystem["syncFile"]>;
};

export function requireTransferFs(
  fs: TransferFileSystem,
): asserts fs is ExecutableTransferFileSystem {
  const canRead = Boolean(fs.readByteChunks || fs.readBytes);
  const canCopy = Boolean(fs.copyFileExclusive || (fs.readBytes && fs.writeBytesExclusive));
  const missing = [
    !canRead && "readByteChunks/readBytes",
    !canCopy && "copyFileExclusive or readBytes/writeBytesExclusive",
    !fs.writeTextExclusive && "writeTextExclusive",
    !fs.appendText && "appendText",
    !fs.mkdirExclusive && "mkdirExclusive",
    !fs.removeFile && "removeFile",
    !fs.removeDirectory && "removeDirectory",
    !fs.describe && "describe",
    !fs.chmod && "chmod",
    !fs.chown && "chown",
    !fs.syncFile && "syncFile",
  ].filter(Boolean);

  if (missing.length > 0) {
    throw new Error(`Transfer filesystem is missing required operations: ${missing.join(", ")}`);
  }
}

async function* byteChunks(fs: TransferFileSystem, path: string): AsyncGenerator<Uint8Array> {
  if (fs.readByteChunks) {
    for await (const chunk of fs.readByteChunks(path)) yield chunk;
    return;
  }
  if (!fs.readBytes) throw new Error("Transfer filesystem cannot read file bytes");
  yield await fs.readBytes(path);
}

export async function hashFile(
  fs: TransferFileSystem,
  path: string,
): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of byteChunks(fs, path)) {
    hash.update(chunk);
    bytes += chunk.byteLength;
  }
  return { sha256: hash.digest("hex"), bytes };
}

export async function copyFileExclusive(
  fs: TransferFileSystem,
  source: string,
  target: string,
): Promise<void> {
  if (fs.copyFileExclusive) {
    await fs.copyFileExclusive(source, target);
    return;
  }
  if (!fs.readBytes || !fs.writeBytesExclusive) {
    throw new Error("Transfer filesystem cannot copy file bytes exclusively");
  }
  await fs.writeBytesExclusive(target, await fs.readBytes(source));
}

export async function assertWritable(
  fs: TransferFileSystem,
  path: string,
  description: string,
): Promise<void> {
  if (!(await fs.isWritable(path))) {
    throw new Error(`${description} is not writable: "${path}"`);
  }
}
