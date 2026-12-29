import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, statfs } from "node:fs/promises";
import { totalmem } from "node:os";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import { z } from "zod";
import type {
  SpeechAnswer,
  SpeechInstallEnd,
  SpeechInstallEvent,
  SpeechInstallFailureReason,
} from "../../contract";
import { bunInstall, folderSize, type BunInstallFailure } from "../process/bun-install";
import { inOrder, readJsonFile, writeTextFile } from "../thread-state/files";
import { ChatsRequestError } from "../threads/request-error";
import {
  defaultModel,
  speechModels,
  voiceDetector,
  type SpeechCatalog,
  type SpeechFile,
} from "./catalog";
import { downloadFile, sizeOf, type DownloadOptions } from "./download";
import { speedOf } from "./live-words";
import { DecodeSchema, type Decode } from "./process-messages";
import { platformPackage, speechRuntime, type SpeechRuntimePins } from "./speech-pins";

// Verify all downloads in a temporary folder before renaming the runtime and model into place.
// Chats treats the presence of both folders as proof of installation.

const stateVersion = 1;
const StateSchema = z.object({
  version: z.literal(stateVersion),
  inUse: z.string().nullable(),
  /** Store timings by model. Never save the recording or transcript here. */
  decodes: z.record(z.string(), z.array(DecodeSchema)).default({}),
});
type State = z.infer<typeof StateSchema>;
type SavedState = Omit<State, "version">;

const keptDecodes = 20;

const downloadPrefix = ".download-";
/** Startup cleanup removes unfinished downloads older than this limit. */
const keepDownloadMs = 7 * 24 * 60 * 60_000;

export type SpeechInstallsOptions = {
  /** Total physical memory in bytes, regardless of how much is free. */
  totalMemory?: () => number;
  /** The Chats state folder, from `chatsStateFolder`. */
  stateFolder: string;
  /** Stops the process before deleting files for the model it has loaded. */
  release(modelId: string): Promise<void>;
  /** Tests can override download sources, package hashes, platform, and available disk space. */
  models?: SpeechCatalog;
  detector?: SpeechFile;
  runtime?: SpeechRuntimePins;
  platform?: string | null;
  npmRegistry?: string;
  freeBytes?: (folder: string) => Promise<number>;
  download?: Pick<DownloadOptions, "idleMs" | "retryMs">;
};

/** Everything the speech process needs to load an installed model. */
export type InstalledSpeechModel = {
  id: string;
  entry: SpeechCatalog[string];
  folder: string;
  detector: string;
  runtimeFolder: string;
  /** Platform package containing the native libraries. */
  platformPackage: string;
  /** Recent decode timings for this model on this computer. */
  decodes: readonly Decode[];
};

type Running = { stop: AbortController; ended: Promise<void>; latest: SpeechInstallEvent };
type Follower = (event: SpeechInstallEvent) => void;

export class SpeechInstalls {
  readonly #models: SpeechCatalog;
  readonly #detector: SpeechFile;
  readonly #runtime: SpeechRuntimePins;
  readonly #platform: string | null;
  readonly #places;
  readonly #running = new Map<string, Running>();
  readonly #followers = new Set<Follower>();
  readonly #sizes = new Map<string, Promise<number>>();
  /** Serialize installs and removals because they share the runtime folder. */
  #changes: Promise<unknown> = Promise.resolve();
  /** Keep partial downloads on shutdown. Discard them when the user cancels. */
  #closing = false;

  constructor(private readonly options: SpeechInstallsOptions) {
    this.#models = options.models ?? speechModels;
    this.#detector = options.detector ?? voiceDetector;
    this.#runtime = options.runtime ?? speechRuntime;
    this.#platform =
      options.platform === undefined ? platformPackage(this.#runtime) : options.platform;
    this.#places = chatsStatePlaces(options.stateFolder).speech;
  }

  /** Reads install status from local state without contacting the registry. */
  async answer(): Promise<SpeechAnswer> {
    const memory = (this.options.totalMemory ?? totalmem)();
    const hasRuntime = await isFolder(this.#runtimeFolder());
    const decodes = (await this.#state())?.decodes ?? {};
    const all = await Promise.all(
      Object.entries(this.#models).map(async ([id, entry]) => {
        // Check active installs first so a model that finishes during the folder check still
        // appears in the results as installing.
        const installing = this.#running.has(id);
        const installed = await isFolder(this.#places.model(id));
        const { name, shortName, maker, license, credit, languages } = entry;
        const ready = !installing && installed && hasRuntime;
        const folders = ready ? [this.#places.model(id), this.#runtimeFolder()] : [];
        const sizes = await Promise.all(folders.map((folder) => this.#sizeOnDisk(folder)));
        return {
          id,
          name,
          shortName,
          maker,
          license,
          credit,
          memoryBytes: entry.heldBytes,
          wordErrorRate: entry.accuracy?.wordErrorRate ?? null,
          speed: ready ? speedOf(decodes[id] ?? []) : null,
          languages: [...languages],
          downloadBytes:
            this.#modelBytes(id) -
            (await this.#downloadedBytes(id)) +
            (hasRuntime ? 0 : this.#runtime.bytes),
          installedBytes: ready ? sizes.reduce((total, size) => total + size, 0) : null,
          state: installing
            ? ("installing" as const)
            : ready
              ? ("installed" as const)
              : ("not-installed" as const),
        };
      }),
    );
    const inUse = (await this.inUse())?.id ?? null;
    // Skip models that need more memory than this computer has.
    // Keep installed models in the list so they can be removed.
    const models = all.filter(
      ({ id, state }) => state !== "not-installed" || this.#entry(id).memoryBytes <= memory,
    );
    return { supported: this.#platform !== null && models.length > 0, inUse, models };
  }

  /** Returns the active model or null if none is available. */
  async inUse(): Promise<InstalledSpeechModel | null> {
    let id = (await this.#state())?.inUse ?? null;
    // An update can remove the saved model from the catalog. Looking it up would throw.
    if (id !== null && !Object.hasOwn(this.#models, id)) id = await this.#nextInUse();
    return id === null ? null : this.installed(id);
  }

  /** Returns null unless both the model and runtime are installed on a supported platform. */
  async installed(id: string): Promise<InstalledSpeechModel | null> {
    const entry = this.#entry(id);
    const folder = this.#places.model(id);
    const runtimeFolder = this.#places.runtime(this.#runtime.version);
    if (this.#platform === null || !(await isFolder(folder)) || !(await isFolder(runtimeFolder))) {
      return null;
    }
    const detector = this.#detector.name;
    const decodes = (await this.#state())?.decodes[id] ?? [];
    return {
      id,
      entry,
      folder,
      detector,
      runtimeFolder,
      platformPackage: this.#platform,
      decodes,
    };
  }

  /**
   * Checks platform and memory requirements before skipping an installed or downloading model.
   * Use `follow` to track a new install.
   */
  async install(id: string): Promise<void> {
    const { memoryBytes } = this.#entry(id);
    const memory = (this.options.totalMemory ?? totalmem)();
    if (this.#platform === null || memoryBytes > memory) {
      throw new ChatsRequestError("speech-not-supported", "Dictation isn't supported.");
    }
    if (this.#running.has(id) || (await this.installed(id))) return;
    const hasRuntime = await isFolder(this.#runtimeFolder());
    // Another request may have started the install during the folder checks.
    if (this.#running.has(id)) return;
    const started = Date.now();
    const totalBytes = this.#modelBytes(id) + (hasRuntime ? 0 : this.#runtime.bytes);
    const base = () => ({
      modelId: id,
      startedAt: new Date(started).toISOString(),
      elapsedMs: Math.max(0, Date.now() - started),
    });
    const step = (bytes: number): SpeechInstallEvent => ({
      ...base(),
      type: "install-step",
      step: { kind: "downloading", bytes: Math.min(bytes, totalBytes), totalBytes },
    });
    const stop = new AbortController();
    const end = (value: SpeechInstallEnd) => {
      this.#running.delete(id);
      this.#sizes.clear();
      this.#send({ ...base(), type: "install-ended", end: value });
    };
    let waiting = true;
    // Installs run one at a time. Cancel a waiting install right away,
    // without waiting for earlier downloads to finish.
    const dropped = new Promise<SpeechInstallEnd>((resolve) => {
      stop.signal.addEventListener("abort", () => {
        if (waiting) resolve({ kind: "canceled" });
      });
    });
    const done = this.#inTurn(async (): Promise<SpeechInstallEnd> => {
      if (stop.signal.aborted) return { kind: "canceled" };
      waiting = false;
      try {
        return await this.#run(id, stop.signal, totalBytes, (bytes) => {
          running.latest = step(bytes);
          this.#send(running.latest);
        });
      } finally {
        // A failed or canceled download can leave the runtime behind after the last model is removed.
        if ((await this.#installedIds()).length === 0) await this.#removeRuntime();
      }
    });
    const ended = Promise.race([done, dropped]).then(end, (error: unknown) =>
      end(thrownEnd(error, stop.signal)),
    );
    const running: Running = { stop, ended, latest: step(0) };
    this.#running.set(id, running);
    this.#send(running.latest);
  }

  /** Waits for cleanup after requesting cancellation. */
  async cancel(id: string): Promise<void> {
    this.#entry(id);
    const running = this.#running.get(id);
    running?.stop.abort();
    await running?.ended;
  }

  /** Switch models for the whole Home. Dictations on the old model stop and keep their text. */
  async use(id: string): Promise<void> {
    this.#entry(id);
    let before: string | null = null;
    let found = false;
    await this.#changeState(
      async (state) => {
        // Check inside the state change so a concurrent removal can't leave a missing model in use.
        found = (await this.installed(id)) !== null;
        before = state.inUse;
        return found && before !== id ? { ...state, inUse: id } : null;
      },
      { replaceUnreadable: true },
    );
    if (!found) {
      throw new ChatsRequestError("speech-model-not-installed", "Speech model not installed.");
    }
    if (before === id) return;
    if (before !== null) await this.options.release(before);
    this.#send({ type: "in-use", modelId: id });
  }

  /** Removing the last model also removes the shared runtime. */
  async remove(id: string): Promise<void> {
    await this.cancel(id);
    // Remove this model without waiting for another download. That download still needs the runtime.
    const busy = this.#running.size > 0;
    const remove = async () => {
      await this.options.release(id);
      await this.#removeFolder(this.#places.model(id));
      await removeAll(this.#downloadFolder(id));
      const next = await this.#nextInUse();
      if (next === null && !busy) await this.#removeRuntime();
      await this.#changeState(({ inUse, decodes: { [id]: _, ...decodes } }) => ({
        inUse: inUse === id ? next : inUse,
        decodes,
      }));
      this.#sizes.clear();
      this.#send({ type: "removed", modelId: id });
    };
    await (busy ? remove() : this.#inTurn(remove));
  }

  #removeRuntime(): Promise<void> {
    return this.#removeFolder(path.dirname(this.#runtimeFolder()));
  }

  /** Share each folder scan until an install ends or a model is removed. */
  #sizeOnDisk(folder: string): Promise<number> {
    const known = this.#sizes.get(folder) ?? folderSize(folder);
    this.#sizes.set(folder, known);
    known.catch(() => this.#sizes.delete(folder));
    return known;
  }

  /** Keeps the latest 20 timings for this model across dictations. */
  async keepDecodes(id: string, latest: readonly Decode[]): Promise<void> {
    if (latest.length === 0) return;
    await this.#changeState(async (state) => {
      // Check here because the model may have been removed while this write was queued.
      if (!(await this.installed(id))) return null;
      const decodes = [...(state.decodes[id] ?? []), ...latest].slice(-keptDecodes);
      return { ...state, decodes: { ...state.decodes, [id]: decodes } };
    });
  }

  /** Replays each active install’s latest event, then reports progress, outcomes, and removals. */
  follow(follower: Follower): () => void {
    for (const { latest } of this.#running.values()) follower(latest);
    this.#followers.add(follower);
    return () => this.#followers.delete(follower);
  }

  /** Cleans up temporary folders after an interrupted install or removal. */
  async removeLeftovers(): Promise<void> {
    const names = await readdir(this.#places.folder).catch(() => []);
    await Promise.all(
      names.map(async (name) => {
        const at = path.join(this.#places.folder, name);
        const old = async () =>
          Date.now() - ((await stat(at).catch(() => null))?.mtimeMs ?? 0) > keepDownloadMs;
        const temporary = name.startsWith(".install-") || name.startsWith(".remove-");
        if (temporary || (name.startsWith(downloadPrefix) && (await old()))) await removeAll(at);
      }),
    );
  }

  async close(): Promise<void> {
    this.#closing = true;
    await Promise.all([...this.#running.keys()].map((id) => this.cancel(id)));
    await this.#changes;
  }

  async #run(
    id: string,
    signal: AbortSignal,
    totalBytes: number,
    onBytes: (bytes: number) => void,
  ): Promise<SpeechInstallEnd> {
    const failed = (reason: SpeechInstallFailureReason | "canceled"): SpeechInstallEnd =>
      signal.aborted || reason === "canceled" ? { kind: "canceled" } : { kind: "failed", reason };
    await mkdir(this.#places.folder, { recursive: true, mode: 0o700 });
    const needsRuntime = !(await isFolder(this.#runtimeFolder()));
    // Allow space for both the Bun cache and the installed runtime.
    const model = this.#downloadFolder(id);
    const needed =
      this.#modelBytes(id) -
      (await this.#downloadedBytes(id)) +
      (needsRuntime ? this.#runtime.bytes * 2 : 0);
    if ((await (this.options.freeBytes ?? freeBytes)(this.#places.folder)) < needed) {
      return failed("disk-full");
    }
    const temporary = await mkdtemp(path.join(this.#places.folder, ".install-"));
    try {
      const runtime = path.join(temporary, "runtime");
      if (needsRuntime) {
        await mkdir(runtime);
        const failure = await this.#installRuntime(runtime, signal, onBytes);
        if (failure) {
          return failed(failure.kind === "version-missing" ? "integrity" : failure.kind);
        }
      }
      let done = totalBytes - this.#modelBytes(id);
      onBytes(done);
      // Recheck the installed model files so a runtime upgrade can reuse them.
      if (await isFolder(this.#places.model(id))) await moveInto(this.#places.model(id), model);
      await mkdir(model, { recursive: true, mode: 0o700 });
      for (const file of this.#files(id)) {
        const download = () =>
          downloadFile(file, model, {
            ...this.options.download,
            signal,
            onBytes: (bytes) => onBytes(done + bytes),
          });
        const target = path.join(model, file.name);
        const kept = (await sizeOf(target)) > 0;
        let failure = await download();
        // If a saved file fails verification, retry once from the beginning.
        if (failure === "integrity" && kept) {
          await rm(target, { force: true });
          failure = await download();
        }
        if (failure) {
          // Keep partial downloads unless verification fails or the disk fills up.
          if (failure === "integrity" || failure === "disk-full") await removeAll(model);
          return failed(failure);
        }
        done += file.bytes;
        onBytes(done);
      }
      // Once the renames begin, cancellation can no longer interrupt the install.
      if (signal.aborted) return { kind: "canceled" };
      if (needsRuntime) {
        // All models share the same runtime version.
        await this.#removeRuntime();
        await moveInto(runtime, this.#runtimeFolder());
      }
      await moveInto(model, this.#places.model(id));
      const inUse = (await this.inUse())?.id ?? id;
      await this.#changeState((state) => ({ ...state, inUse }), { replaceUnreadable: true });
      return { kind: "installed" };
    } finally {
      await removeAll(temporary);
      if (signal.aborted && !this.#closing) await removeAll(model);
    }
  }

  async #installRuntime(
    folder: string,
    signal: AbortSignal,
    onBytes: (bytes: number) => void,
  ): Promise<BunInstallFailure | null> {
    const { main, version, bytes: most } = this.#runtime;
    const dependencies = { [main]: version, [this.#platform ?? main]: version };
    const installed = await bunInstall(
      folder,
      { private: true, dependencies },
      {
        npmRegistry: this.options.npmRegistry,
        signal,
        onBytes: (bytes) => onBytes(Math.min(bytes, most)),
        checkLockfile: async () => {
          const text = await readFile(path.join(folder, "bun.lock"), "utf8").catch(() => "");
          return lockfileMatches(text, this.#runtime) ? null : { kind: "integrity" };
        },
      },
    );
    return installed.ok ? null : installed.failure;
  }

  /** Keep files here across restarts until all model files pass verification. */
  #downloadFolder(id: string): string {
    return path.join(this.#places.folder, `${downloadPrefix}${id}`);
  }

  /** Count reusable bytes from either an installed model or a partial download. */
  async #downloadedBytes(id: string): Promise<number> {
    const folder = (await isFolder(this.#places.model(id)))
      ? this.#places.model(id)
      : this.#downloadFolder(id);
    const sizes = await Promise.all(
      this.#files(id).map(async ({ name, bytes }) =>
        Math.min(bytes, await sizeOf(path.join(folder, name))),
      ),
    );
    return sizes.reduce((total, size) => total + size, 0);
  }

  #runtimeFolder(): string {
    return this.#places.runtime(this.#runtime.version);
  }

  #entry(id: string): SpeechCatalog[string] {
    const entry = Object.hasOwn(this.#models, id) ? this.#models[id] : undefined;
    if (!entry) {
      throw new ChatsRequestError("speech-model-not-found", "Speech model not found.");
    }
    return entry;
  }

  #files(id: string): SpeechFile[] {
    return [...this.#entry(id).files, this.#detector];
  }

  #modelBytes(id: string): number {
    return this.#files(id).reduce((total, { bytes }) => total + bytes, 0);
  }

  async #installedIds(): Promise<string[]> {
    const ids = Object.keys(this.#models);
    const there = await Promise.all(ids.map((id) => isFolder(this.#places.model(id))));
    return ids.filter((_, at) => there[at]);
  }

  /**
   * If the model in use is gone, use the default if installed.
   * Otherwise, use the first installed model in the catalog.
   */
  async #nextInUse(): Promise<string | null> {
    const ids = await this.#installedIds();
    return ids.find((id) => id === defaultModel) ?? ids[0] ?? null;
  }

  #state(): Promise<State | null> {
    return readJsonFile(this.#places.state, StateSchema, stateVersion).catch(() => null);
  }

  /**
   * A failed read alone shouldn't clear the model in use. Completing an install
   * or choosing Use on an installed model replaces an unreadable state.json
   * and loses the saved timings.
   */
  async #changeState(
    change: (state: SavedState) => SavedState | null | Promise<SavedState | null>,
    { replaceUnreadable = false } = {},
  ) {
    await inOrder(this.#places.state, async () => {
      const empty = { inUse: null, decodes: {} };
      let saved: SavedState;
      try {
        saved = (await readJsonFile(this.#places.state, StateSchema, stateVersion)) ?? empty;
      } catch {
        if (!replaceUnreadable) return;
        saved = empty;
      }
      const state = await change(saved);
      if (state === null) return;
      const text = `${JSON.stringify({ version: stateVersion, ...state }, null, 2)}\n`;
      await writeTextFile(this.#places.state, text);
    });
  }

  /** Rename before deleting so a partially deleted folder never looks installed. */
  async #removeFolder(folder: string): Promise<void> {
    if (!(await isFolder(folder))) return;
    const removed = path.join(this.#places.folder, `.remove-${crypto.randomUUID()}`);
    await rename(folder, removed);
    await rm(removed, { recursive: true, force: true, maxRetries: 5 });
  }

  #inTurn<Result>(change: () => Promise<Result>): Promise<Result> {
    const run = this.#changes.then(change);
    this.#changes = run.catch(() => {});
    return run;
  }

  #send(event: SpeechInstallEvent): void {
    for (const follower of this.#followers) follower(event);
  }
}

// Bun writes each package as `[name@version, registry, details, integrity]`.
const LockfileSchema = z.object({
  packages: z.record(z.string(), z.tuple([z.string(), z.string(), z.unknown(), z.string()])),
});

/** Whether the lockfile holds exactly the pinned packages, each with its pinned hash. */
export function lockfileMatches(text: string, pins: SpeechRuntimePins): boolean {
  let value: unknown;
  try {
    value = Bun.JSONC.parse(text);
  } catch {
    return false;
  }
  const lockfile = LockfileSchema.safeParse(value);
  if (!lockfile.success) return false;
  const packages = Object.entries(lockfile.data.packages);
  return (
    packages.length === Object.keys(pins.integrity).length &&
    packages.every(
      ([name, [resolved, , , integrity]]) =>
        resolved === `${name}@${pins.version}` &&
        Object.hasOwn(pins.integrity, name) &&
        pins.integrity[name] === integrity,
    )
  );
}

function thrownEnd(error: unknown, signal: AbortSignal): SpeechInstallEnd {
  if (signal.aborted) return { kind: "canceled" };
  const full = Reflect.get(Object(error), "code") === "ENOSPC";
  return { kind: "failed", reason: full ? "disk-full" : "failed" };
}

async function moveInto(from: string, to: string): Promise<void> {
  await mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
  await rm(to, { recursive: true, force: true });
  await rename(from, to);
}

async function removeAll(folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: true, maxRetries: 5 });
}

async function isFolder(folder: string): Promise<boolean> {
  return (await stat(folder).catch(() => null))?.isDirectory() ?? false;
}

async function freeBytes(folder: string): Promise<number> {
  const { bavail, bsize } = await statfs(folder);
  return bavail * bsize;
}
