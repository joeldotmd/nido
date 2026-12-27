import { createHash } from "node:crypto";
import { open, stat } from "node:fs/promises";
import path from "node:path";
import type { SpeechFile } from "./catalog";

export type DownloadFailure =
  "unreachable" | "timeout" | "integrity" | "disk-full" | "canceled" | "failed";

export type DownloadOptions = {
  signal: AbortSignal;
  /** Reports the current file size on disk in bytes. */
  onBytes(bytes: number): void;
  /** Maximum time to wait for the next chunk. */
  idleMs?: number;
  /** Delays between retries after consecutive failures. */
  retryMs?: readonly number[];
};

/** Minimum interval between progress reports during a download. */
const reportEveryMs = 500;

/**
 * Resume interrupted downloads and verify the SHA-256 hash of the complete file. Any progress
 * resets the retry count.
 */
export async function downloadFile(
  file: SpeechFile,
  folder: string,
  { signal, onBytes, idleMs = 30_000, retryMs = [500, 2_000, 5_000, 10_000] }: DownloadOptions,
): Promise<DownloadFailure | null> {
  const target = path.join(folder, file.name);
  let failed = 0;
  for (;;) {
    const before = await sizeOf(target);
    const failure = await downloadRest(file, target, before, { signal, onBytes, idleMs });
    if (signal.aborted) return "canceled";
    if (failure === null) return (await sha256Of(target)) === file.sha256 ? null : "integrity";
    if (failure !== "unreachable" && failure !== "timeout") return failure;
    failed = (await sizeOf(target)) > before ? 0 : failed + 1;
    const wait = retryMs[Math.max(0, failed - 1)];
    if (failed > retryMs.length || wait === undefined) return failure;
    await waitFor(wait, signal);
    if (signal.aborted) return "canceled";
  }
}

async function downloadRest(
  file: SpeechFile,
  target: string,
  have: number,
  {
    signal,
    onBytes,
    idleMs,
  }: { signal: AbortSignal; onBytes(bytes: number): void; idleMs: number },
): Promise<DownloadFailure | null> {
  if (have === file.bytes) return null;
  if (have > file.bytes) return "integrity";
  const idle = new AbortController();
  let timer = setTimeout(() => idle.abort(), idleMs);
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(), idleMs);
  };
  try {
    const answer = await fetch(file.url, {
      signal: AbortSignal.any([signal, idle.signal]),
      headers: have > 0 ? { range: `bytes=${have}-` } : {},
    });
    if (answer.status >= 500 || answer.status === 429) {
      await answer.body?.cancel();
      return "unreachable";
    }
    if (!answer.ok || answer.body === null) return "failed";
    // A server that ignores the range sends the whole file again.
    let size = answer.status === 206 ? have : 0;
    const handle = await open(target, size > 0 ? "a" : "w", 0o600);
    try {
      let reported = Date.now();
      for await (const chunk of answer.body) {
        alive();
        size += chunk.byteLength;
        if (size > file.bytes) return "integrity";
        await handle.writeFile(chunk);
        if (Date.now() - reported < reportEveryMs) continue;
        reported = Date.now();
        onBytes(size);
      }
    } finally {
      await handle.close();
    }
    onBytes(size);
    return size === file.bytes ? null : "unreachable";
  } catch (error) {
    if (idle.signal.aborted) return "timeout";
    const code: unknown = Reflect.get(Object(error), "code");
    if (code === "ENOSPC") return "disk-full";
    if (typeof code === "string" && /^(?:EACCES|EPERM|EROFS|EIO|EDQUOT)$/.test(code)) {
      return "failed";
    }
    return "unreachable";
  } finally {
    clearTimeout(timer);
  }
}

export async function sizeOf(file: string): Promise<number> {
  return (await stat(file).catch(() => null))?.size ?? 0;
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of Bun.file(file).stream()) hash.update(chunk);
  return hash.digest("hex");
}

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
}
