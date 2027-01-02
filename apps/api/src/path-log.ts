import { randomUUID } from "node:crypto";
import { posix } from "node:path";
import type { FastifyReply } from "fastify";
import { NestQueue } from "./nest-queue.js";

/**
 * The `nido-move-count` response header identifies the API run and move count as `<start>.<count>`.
 */
export const MOVE_COUNT_HEADER = "nido-move-count";

/** Optional request field for the reading that came with the path. */
export const seenProperty = { seen: { type: "string", minLength: 1 } } as const;

export type SeenQuery = { seen?: string };

/** A path and the optional reading from the response that supplied it. */
export type SeenPath = { path: string; seen?: string };

/** Ignore the reading for a trash entry. Moves in the Nest don’t change paths inside the trash. */
export function asked(query: SeenPath & { entry?: string }): SeenPath {
  return { path: query.path, seen: query.entry === undefined ? query.seen : undefined };
}

/** Signal that a change finished while the stream was opening so the caller can retry. */
class Overlapped extends Error {}

/**
 * A `moved` entry redirects a path and its descendants. A `gone` entry keeps an old path from
 * reaching a replacement. An `unsure` entry means we can’t verify what’s there.
 */
export type PathChange =
  | { kind: "moved"; from: string; to: string }
  | { kind: "gone"; paths: readonly string[] }
  | { kind: "unsure"; paths: readonly string[] };

/**
 * `reading-stale` means we can’t verify the path. `item-gone` means the original item is no longer
 * there.
 */
export type PathLogRefusal = "reading-stale" | "item-gone";

/** Thrown when the log can’t establish that the path still leads to the original item. */
export class PathLogError extends Error {
  constructor(
    readonly code: PathLogRefusal,
    message: string,
  ) {
    super(message);
    this.name = "PathLogError";
  }
}

/** Limits on the path history kept in memory. */
export type PathLogOptions = {
  /** Maximum entries per Nest. Defaults to 1,000. */
  cap?: number;
  /**
   * Use the same queue as the routes that change paths so repeated changes can’t keep a read from
   * finishing.
   */
  queue?: NestQueue;
};

/** Maximum read attempts before asking the queue to delay further changes. */
export const READ_TRIES = 3;

const unsettled = () =>
  new PathLogError("reading-stale", "The list changed while it was loading. Try again.");

type Entry = { count: number; change: PathChange };

/** Track each Nest’s change count, recent entries, and cache stamp separately. */
type NestLog = {
  count: number;
  /** Highest count removed from the log. Older readings may miss a change. */
  dropped: number;
  entries: Entry[];
  /** Each Nest's stamp advances when a change starts and again when it ends. */
  stamp: number;
  /**
   * Track active and completed tasks separately so a failed read can wait and a successful read can
   * detect a change that finished during it.
   */
  running: number;
  ends: number;
};

/**
 * Each Nest keeps a bounded history of path changes. A reading of `<start>.<count>` lets us apply
 * later changes to the original path or reject it if we can’t verify the result. Compare counts
 * only within the same Nest and API run.
 *
 * Start reads outside the Nest queue so a save waiting for an upload can’t block lists. Use the
 * count from before the read so changes still in progress apply later. Retry if a change finishes
 * during the read. Only a failed read may need to wait.
 */
export class PathLog {
  readonly start = randomUUID();
  readonly queue: NestQueue;
  readonly #cap: number;
  readonly #nests = new Map<string, NestLog>();
  #ended: { promise: Promise<void>; resolve: () => void } | null = null;

  constructor(options: PathLogOptions = {}) {
    this.#cap = options.cap ?? 1000;
    this.queue = options.queue ?? new NestQueue();
  }

  /** Build a reading for this Nest using the supplied count or the current count by default. */
  label(nestId: string, count = this.#nest(nestId).count): string {
    return `${this.start}.${count}`;
  }

  /** Reuse cached data only while the Nest's stamp matches the one recorded when the read began. */
  stamp(nestId: string): number {
    return this.#nests.get(nestId)?.stamp ?? 0;
  }

  /**
   * Run `after` even if the task fails so callers can clear caches before the count advances.
   * Otherwise, a read could return old paths with the new count.
   *
   * Record the entries from `changes` together, giving each its own count. On failure, record the
   * entries from `failed` instead. Only name conflicts reported through `withTakenReading` include a
   * reading on error.
   */
  async during<T>(
    nestId: string,
    task: () => Promise<T>,
    hooks: {
      after: () => void;
      changes: (value: T) => readonly PathChange[];
      failed: (error: unknown) => readonly PathChange[];
    },
  ): Promise<{ value: T; label: string }> {
    const nest = this.#nest(nestId);
    nest.stamp += 1;
    nest.running += 1;
    let value: T;
    let logged: readonly PathChange[] = [];
    try {
      value = await task();
      logged = hooks.changes(value);
    } catch (error) {
      logged = hooks.failed(error);
      throw error;
    } finally {
      hooks.after();
      this.#log(nest, logged);
      nest.stamp += 1;
      nest.running -= 1;
      nest.ends += 1;
      this.#ended?.resolve();
      this.#ended = null;
    }
    return { value, label: this.label(nestId) };
  }

  /**
   * Apply changes since `reading` to find the item’s current path. Throw `PathLogError` if the log
   * can’t verify it. Without a reading, use the path as sent.
   */
  follow(nestId: string, path: string, reading: string | undefined): string {
    if (reading === undefined) return path;
    const nest = this.#nest(nestId);
    const count = this.#countOf(reading);
    // Reject invalid readings, readings from another API run, future counts, and counts older than
    // the retained history.
    if (count === null || count > nest.count || count < nest.dropped) {
      throw new PathLogError("reading-stale", "This view is out of date. Try again.");
    }
    let now = clean(path);
    let moved = false;
    for (const { count: at, change } of nest.entries) {
      if (at <= count) continue;
      if (change.kind === "moved") {
        const from = clean(change.from);
        if (within(now, from)) {
          now = clean(change.to) + now.slice(from.length);
          moved = true;
        }
      } else if (change.kind === "gone") {
        if (change.paths.some((gone) => within(now, clean(gone)))) {
          throw new PathLogError(
            "item-gone",
            "The original item is no longer here. Refresh the list.",
          );
        }
      } else if (change.paths.some((unsure) => within(now, clean(unsure)))) {
        throw new PathLogError("reading-stale", "The item may have moved. Refresh and try again.");
      }
    }
    return moved ? now : path;
  }

  /**
   * Does `now` contain the item that was at `path` at the given reading? Return false if the log
   * can't tell, or compare paths if there's no reading.
   */
  isStillAt(nestId: string, { path, seen }: SeenPath, now = path): boolean {
    try {
      return clean(this.follow(nestId, path, seen)) === clean(now);
    } catch (error) {
      if (error instanceof PathLogError) return false;
      throw error;
    }
  }

  /**
   * Start immediately with the Nest’s current count. Retry if a change finishes during the read. If
   * the read fails while a change is running, wait for it to finish before retrying.
   * After `READ_TRIES` attempts, request a shared slot and keep reading while we wait. If we still
   * need the slot when it arrives, use it for one final read.
   */
  async read<T>(nestId: string, read: () => Promise<T>): Promise<{ value: T; label: string }> {
    const nest = this.#nest(nestId);
    return this.#settled(
      nestId,
      async () => {
        const ends = nest.ends;
        const count = nest.count;
        let value: T;
        try {
          value = await read();
        } catch (error) {
          if (await this.#retried(error, nest, ends)) return null;
          throw error;
        }
        return nest.ends === ends ? { value, label: this.label(nestId, count) } : null;
      },
      async () => {
        const ends = nest.ends;
        const count = nest.count;
        const value = await read();
        // Only code inside one of the Nest's own tasks can see a change end here.
        if (nest.ends !== ends) throw unsettled();
        return { value, label: this.label(nestId, count) };
      },
    );
  }

  /**
   * Accept the first successful read during which no change finishes. After `READ_TRIES` attempts,
   * keep trying while we wait for a shared slot so a long move doesn’t block the read. The slot
   * lets us finish if short moves keep interrupting us. If we’re already in this Nest’s queue, run
   * the final attempt directly.
   */
  async #settled<T>(
    nestId: string,
    free: (giveBack: () => void) => Promise<T | null>,
    held: (release: () => void) => Promise<T>,
  ): Promise<T> {
    for (let tries = 0; tries < READ_TRIES; tries += 1) {
      const tried = await free(() => {});
      if (tried !== null) return tried;
    }
    if (this.queue.inside(nestId)) return held(() => {});
    const place: { release?: () => void; done?: true } = {};
    // Release the slot now or as soon as the queue grants it.
    const giveBack = () => {
      place.done = true;
      place.release?.();
    };
    void this.queue.hold(nestId).then((release) => {
      if (place.done) release();
      else place.release = release;
    });
    try {
      while (!place.release) {
        const tried = await free(giveBack);
        if (tried !== null) return tried;
      }
      return await held(place.release);
    } finally {
      giveBack();
    }
  }

  /**
   * Resolve the path again on each attempt so the path, result, and reading agree.
   */
  async readAt<T>(
    nestId: string,
    asked: SeenPath,
    read: (path: string) => Promise<T>,
  ): Promise<{ value: T; path: string; label: string }> {
    const { value, label } = await this.read(nestId, async () => {
      const path = this.follow(nestId, asked.path, asked.seen);
      return { path, value: await read(path) };
    });
    return { ...value, label };
  }

  /**
   * For streamed responses, call `still` immediately after opening the stream. If a change finished
   * in the meantime, close the stream and rethrow so we can resolve the path again. If opening
   * fails during a change, wait for it to finish before retrying.
   */
  async openAt<T>(
    nestId: string,
    asked: SeenPath,
    open: (at: { path: string; label: string; still: () => void }) => Promise<T>,
  ): Promise<T> {
    const nest = this.#nest(nestId);
    return this.#settled(
      nestId,
      async (giveBack) => {
        const ends = nest.ends;
        const label = this.label(nestId);
        const path = this.follow(nestId, asked.path, asked.seen);
        // If the stream opens before we get the slot, release it when it arrives so the download
        // can’t delay a move.
        const still = () => {
          if (nest.ends !== ends) throw new Overlapped();
          giveBack();
        };
        try {
          return { opened: await open({ path, label, still }) };
        } catch (error) {
          if (error instanceof Overlapped) return null;
          if (await this.#retried(error, nest, ends)) return null;
          throw error;
        }
      },
      // Release the slot as soon as the stream opens so a slow download can’t delay path changes.
      async (release) => {
        const ends = nest.ends;
        const label = this.label(nestId);
        const path = this.follow(nestId, asked.path, asked.seen);
        const still = () => {
          if (nest.ends !== ends) throw unsettled();
          release();
        };
        return { opened: await open({ path, label, still }) };
      },
    ).then(({ opened }) => opened);
  }

  /**
   * Capture each Nest’s count before looking up an item by ID. Use `label(nestId)` only if
   * `still(nestId)` confirms that no change finished in that Nest during the lookup.
   */
  mark(): { still: (nestId?: string) => boolean; label: (nestId: string) => string } {
    const at = new Map([...this.#nests].map(([id, nest]) => [id, { ...nest }]));
    const stillIn = (id: string) => (at.get(id)?.ends ?? 0) === (this.#nests.get(id)?.ends ?? 0);
    return {
      // Without a Nest ID, return true only if no change has finished in any Nest since the mark.
      still: (nestId) =>
        nestId === undefined ? [...this.#nests.keys()].every(stillIn) : stillIn(nestId),
      label: (nestId) => this.label(nestId, at.get(nestId)?.count ?? 0),
    };
  }

  /**
   * Never retry a refusal from the log. For other errors, retry if a change finished during the
   * read or wait for active changes to finish first.
   */
  async #retried(error: unknown, nest: NestLog, ends: number): Promise<boolean> {
    if (error instanceof PathLogError) return false;
    if (nest.ends !== ends) return true;
    if (nest.running === 0) return false;
    while (nest.running > 0) await this.#whenEnded();
    return true;
  }

  #nest(nestId: string): NestLog {
    let nest = this.#nests.get(nestId);
    if (!nest) {
      nest = { count: 0, dropped: 0, entries: [], stamp: 0, running: 0, ends: 0 };
      this.#nests.set(nestId, nest);
    }
    return nest;
  }

  #log(nest: NestLog, changes: readonly PathChange[]): void {
    for (const change of changes) {
      nest.count += 1;
      nest.entries.push({ count: nest.count, change });
    }
    const over = nest.entries.length - this.#cap;
    if (over > 0) nest.dropped = nest.entries.splice(0, over).at(-1)!.count;
  }

  /**
   * Extract the count from a valid label for this API run. Return null for a malformed label or a
   * different run.
   */
  #countOf(reading: string): number | null {
    const dot = reading.lastIndexOf(".");
    if (dot < 0 || reading.slice(0, dot) !== this.start) return null;
    const count = reading.slice(dot + 1);
    return /^(0|[1-9][0-9]*)$/u.test(count) ? Number(count) : null;
  }

  #whenEnded(): Promise<void> {
    if (!this.#ended) {
      let resolve = () => {};
      const promise = new Promise<void>((done) => (resolve = done));
      this.#ended = { promise, resolve };
    }
    return this.#ended.promise;
  }
}

/**
 * Normalize a Nest-relative path to use forward slashes and no trailing slash. Use `.` for the
 * root.
 */
function clean(path: string): string {
  const normal = posix.normalize(path.replaceAll("\\", "/")).replace(/\/+$/u, "");
  return normal === "" ? "." : normal;
}

/** Match the folder itself and all its descendants. The Nest root contains every path. */
function within(path: string, folder: string): boolean {
  return folder === "." || path === folder || path.startsWith(`${folder}/`);
}

/** Resolve the requested path and send the result with the reading from the same attempt. */
export async function sendFollowed<T>(
  reply: FastifyReply,
  log: PathLog,
  nestId: string,
  asked: SeenPath,
  read: (path: string) => Promise<T>,
): Promise<FastifyReply> {
  const { value, label } = await log.readAt(nestId, asked, read);
  return reply.header(MOVE_COUNT_HEADER, label).send(value);
}

/**
 * Take the reading before checking the name so the log includes any moves during the check. Send it
 * with the conflict so the client can identify the item on retry.
 */
export async function withTakenReading<T>(
  reply: FastifyReply,
  log: PathLog,
  nestId: string,
  isTaken: (error: unknown) => boolean,
  task: () => Promise<T>,
): Promise<T> {
  const label = log.label(nestId);
  try {
    return await task();
  } catch (error) {
    if (isTaken(error)) reply.header(MOVE_COUNT_HEADER, label);
    throw error;
  }
}

/** Send the result with the label captured by `log.read`. */
export async function sendLabelled<T>(
  reply: FastifyReply,
  log: PathLog,
  nestId: string,
  read: () => Promise<T>,
): Promise<FastifyReply> {
  const { value, label } = await log.read(nestId, read);
  return reply.header(MOVE_COUNT_HEADER, label).send(value);
}
