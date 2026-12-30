import { readFile } from "node:fs/promises";
import { freemem } from "node:os";
import path from "node:path";
import {
  linesOf,
  SpeechMessageSchema,
  type Decode,
  type SpeechRequest,
  type SpeechStart,
} from "./process-messages";
import type { EngineLog } from "../engine/options";
import { longestPieceMs, sampleRate } from "./segments";
import type { InstalledSpeechModel } from "./speech-install";
import { speechRuntime } from "./speech-pins";

/** Idle timeout before the process exits to free memory. */
export const speechIdleMs = 5 * 60_000;
/** Grace period between closing stdin and forcing the process to exit. */
const stopWaitMs = 2_000;
/** Time allowed for the model to load or for one request to be answered. */
export const speechAnswerMs = 60_000;
/** Allow slow models an extra four times the length of the clip. */
const slowestRate = 4;

export type SpeechErrorKind = "not-installed" | "not-enough-memory" | "stopped" | "failed";

const speechErrorMessages = {
  "not-installed": "Speech model not installed.",
  "not-enough-memory": "Not enough memory.",
  stopped: "Dictation stopped.",
  failed: "Transcription failed.",
};

export class SpeechError extends Error {
  constructor(readonly kind: SpeechErrorKind) {
    super(speechErrorMessages[kind]);
    this.name = "SpeechError";
  }
}

export type SpeechText = {
  text: string;
  /** Each reply replaces the entire tail, even when it is empty. */
  tail: string;
  decodes: Decode[];
  modelId: string;
};

export type SpeechProcessOptions = {
  /** The model in use, or null when none is installed. */
  model(): Promise<InstalledSpeechModel | null>;
  /** Tests can override the program, idle timeout, and available memory. */
  program?: readonly string[];
  idleMs?: number;
  answerMs?: number;
  /** Report each process failure once. Never include audio or transcripts. */
  log?: EngineLog;
  availableMemory?: () => Promise<number | null>;
};

type Asked =
  { type: "sound"; session: string; sound: string } | { type: "finish" | "drop"; session: string };
type Waiting = PromiseWithResolvers<SpeechText> & { soundMs: number };
type Running = {
  modelId: string;
  child: Bun.Subprocess<"pipe", "pipe", "ignore">;
  ready: PromiseWithResolvers<void>;
  waiting: Map<number, Waiting>;
  /**
   * Each value tracks how many ms of sound count toward the session's deadline.
   * A crash, idle shutdown, or model switch invalidates every session in this process.
   */
  sessions: Map<string, number>;
  stopped: boolean;
  loaded: boolean;
  /** Why Chats killed the child process, if it did. */
  killed: "no-answer" | "bad-message" | null;
  /** Timeout for the next reply from the child process. */
  due: ReturnType<typeof setTimeout> | undefined;
  /** Resolves after the child exits and all pending requests settle. */
  ended: Promise<void>;
};

/** Shares one speech process across requests and stops it when idle. */
export class SpeechProcess {
  #running: Running | null = null;
  #starting: Promise<Running> | null = null;
  #idle: ReturnType<typeof setTimeout> | undefined;
  #nextId = 1;
  #closed = false;

  constructor(private readonly options: SpeechProcessOptions) {}

  /** Returns null when no process is running. */
  get pid(): number | null {
    return this.#running?.child.pid ?? null;
  }

  /** Concurrent callers share one startup and wait for the model to load. */
  async start(): Promise<void> {
    await this.#ready();
  }

  async open(session: string): Promise<void> {
    (await this.#ready()).sessions.set(session, 0);
  }

  listen(session: string, samples: Uint8Array): Promise<SpeechText> {
    const sound = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
    return this.#ask({ type: "sound", session, sound: sound.toString("base64") });
  }

  finish(session: string): Promise<SpeechText> {
    return this.#ask({ type: "finish", session });
  }

  async drop(session: string): Promise<void> {
    if (this.#running?.sessions.has(session)) await this.#ask({ type: "drop", session });
  }

  async #ask(asked: Asked): Promise<SpeechText> {
    const running = this.#running;
    if (!running || running.stopped || !running.sessions.has(asked.session)) {
      throw new SpeechError("stopped");
    }
    // The model decodes the whole open piece, which can include sound from earlier requests.
    // For the deadline, count what the dictation has sent so far, up to the longest piece.
    // Then add this request's sound.
    let soundMs = Math.min(running.sessions.get(asked.session) ?? 0, longestPieceMs);
    if (asked.type === "sound") {
      soundMs += (Buffer.byteLength(asked.sound, "base64") / 2 / sampleRate) * 1_000;
      running.sessions.set(asked.session, soundMs);
    } else running.sessions.delete(asked.session);
    const id = this.#nextId++;
    const waiting: Waiting = { ...Promise.withResolvers(), soundMs };
    running.waiting.set(id, waiting);
    // Queuing another request must not extend the deadline for the current one.
    if (running.waiting.size === 1) this.#expect(running);
    this.#rest();
    const request: SpeechRequest = { ...asked, id };
    try {
      running.child.stdin.write(`${JSON.stringify(request)}\n`);
      await running.child.stdin.flush();
    } catch {
      // The exit handler rejects all pending requests.
    }
    try {
      return await waiting.promise;
    } catch (error) {
      running.sessions.delete(asked.session);
      throw error;
    }
  }

  /** Stops the process only if it has loaded `modelId`. */
  async release(modelId: string): Promise<void> {
    await this.#starting?.catch(() => {});
    if (this.#running?.modelId === modelId) await this.stop();
  }

  async stop(): Promise<void> {
    await this.#starting?.catch(() => {});
    const running = this.#running;
    if (!running) return;
    running.stopped = true;
    // Closing stdin requests shutdown. Force an exit if native code blocks it.
    try {
      await running.child.stdin.end();
    } catch {
      // The child may have already exited.
    }
    const timer = setTimeout(() => running.child.kill("SIGKILL"), stopWaitMs);
    await running.ended;
    clearTimeout(timer);
  }

  async close(): Promise<void> {
    this.#closed = true;
    await this.stop();
  }

  async #ready(): Promise<Running> {
    if (this.#closed) throw new SpeechError("stopped");
    const model = await this.options.model();
    if (model === null) throw new SpeechError("not-installed");
    // Each process loads just one model.
    if (this.#running && this.#running.modelId !== model.id) await this.stop();
    // Wait for shutdown to finish before sending more audio.
    if (this.#running?.stopped) await this.#running.ended;
    if (!this.#running) {
      this.#starting ??= this.#spawn(model).finally(() => (this.#starting = null));
      await this.#starting;
    }
    const running = this.#running;
    if (!running) throw new SpeechError("failed");
    this.#rest();
    await running.ready.promise;
    return running;
  }

  async #spawn(model: InstalledSpeechModel): Promise<Running> {
    const memory = await (this.options.availableMemory ?? availableMemory)();
    if (memory !== null && memory < model.entry.memoryBytes) {
      throw new SpeechError("not-enough-memory");
    }
    const start: SpeechStart = {
      runtimeFolder: model.runtimeFolder,
      main: speechRuntime.main,
      modelFolder: model.folder,
      detector: model.detector,
      load: model.entry.load,
      decodes: [...model.decodes],
    };
    const program = this.options.program ?? [path.join(import.meta.dir, "process-main.ts")];
    const command = [process.execPath, ...program, JSON.stringify(start)];
    const child = Bun.spawn(withoutCoreFile(command), {
      cwd: model.folder,
      env: speechEnvironment(path.join(model.runtimeFolder, "node_modules", model.platformPackage)),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
      windowsHide: true,
    });
    const running: Running = {
      modelId: model.id,
      child,
      ready: Promise.withResolvers(),
      waiting: new Map(),
      sessions: new Map(),
      stopped: false,
      loaded: false,
      killed: null,
      due: undefined,
      ended: Promise.resolve(),
    };
    running.ready.promise.catch(() => {});
    this.#running = running;
    this.#expect(running);
    running.ended = this.#read(running);
    return running;
  }

  async #read(running: Running): Promise<void> {
    try {
      for await (const line of linesOf(running.child.stdout)) {
        const message = SpeechMessageSchema.parse(JSON.parse(line));
        if (message.type === "ready") {
          running.loaded = true;
          running.ready.resolve();
          this.#expect(running);
          this.#rest();
          continue;
        }
        const waiting = running.waiting.get(message.id);
        running.waiting.delete(message.id);
        this.#expect(running);
        if (message.type === "text") {
          const { text, tail, decodes } = message;
          waiting?.resolve({ text, tail, decodes, modelId: running.modelId });
        } else waiting?.reject(new SpeechError("failed"));
        this.#rest();
      }
    } catch {
      // An invalid message means we can no longer rely on replies matching requests.
      running.killed ??= "bad-message";
      running.child.kill("SIGKILL");
    }
    const code = await running.child.exited;
    clearTimeout(running.due);
    if (!running.stopped) {
      this.options.log?.({
        event: "chats.speech.process_failed",
        model: running.modelId,
        reason: running.killed ?? "exited",
        loaded: running.loaded,
        code,
        signal: running.child.signalCode,
      });
    }
    if (this.#running === running) this.#running = null;
    clearTimeout(this.#idle);
    const error = new SpeechError(running.stopped ? "stopped" : "failed");
    running.ready.reject(error);
    for (const waiting of running.waiting.values()) waiting.reject(error);
  }

  /**
   * Native code can hang without exiting, keeping the model in memory and blocking later clips.
   * Start a new timeout for each expected reply and clear it when the queue is empty.
   */
  #expect(running: Running): void {
    clearTimeout(running.due);
    if (running.loaded && running.waiting.size === 0) return;
    // Longer clips need more time so we don't kill a slow model while it's still working.
    const soundMs = running.waiting.values().next().value?.soundMs ?? 0;
    running.due = setTimeout(
      () => {
        running.killed = "no-answer";
        running.child.kill("SIGKILL");
      },
      (this.options.answerMs ?? speechAnswerMs) + slowestRate * soundMs,
    );
    running.due.unref();
  }

  /** Pause the idle timer while the model loads or any request is pending. */
  #rest(): void {
    clearTimeout(this.#idle);
    const running = this.#running;
    if (!running?.loaded || running.waiting.size > 0) return;
    this.#idle = setTimeout(() => void this.stop(), this.options.idleMs ?? speechIdleMs);
    this.#idle.unref();
  }
}

/** Disable core dumps on Linux and macOS because they can contain audio and transcripts. */
export function withoutCoreFile(
  command: readonly string[],
  platform: string = process.platform,
): string[] {
  if (platform === "win32") return [...command];
  return ["/bin/sh", "-c", 'ulimit -c 0; exec "$0" "$@"', ...command];
}

/**
 * Pass only the required environment variables so the child does not inherit service keys or
 * tokens.
 */
export function speechEnvironment(
  libraries: string,
  from: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  const kept = ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "USERPROFILE", "LANG"];
  const env: Record<string, string> = {};
  for (const name of kept) {
    const value = from[name];
    if (value !== undefined) env[name] = value;
  }
  env.LD_LIBRARY_PATH = libraries;
  env.DYLD_LIBRARY_PATH = libraries;
  return env;
}

/** Skip the check on macOS because free memory can understate available memory. */
export async function availableMemory(platform: string = process.platform): Promise<number | null> {
  if (platform === "darwin") return null;
  if (platform !== "linux") return freemem();
  return memAvailable(await readFile("/proc/meminfo", "utf8").catch(() => ""));
}

/** Reads the Linux estimate of available memory in bytes. */
export function memAvailable(text: string): number | null {
  const found = /^MemAvailable:\s+(\d+) kB$/m.exec(text);
  return found?.[1] === undefined ? null : Number(found[1]) * 1024;
}
