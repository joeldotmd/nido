/** Save this long after the last change. */
export const SAVE_AFTER_PAUSE_MS = 1_000;
/** While changes keep coming, save at least this often. */
export const SAVE_AT_LEAST_EVERY_MS = 10_000;

/** After a failed save, how long until each try again: 2s, 5s, 15s, then every 30s. */
export const RETRY_AFTER_MS = [2_000, 5_000, 15_000, 30_000] as const;

/** The wait before try number `tries` (1 for the first try again). */
export const retryDelay = (tries: number) =>
  RETRY_AFTER_MS[Math.min(tries, RETRY_AFTER_MS.length) - 1]!;

/**
 * A failed save is tried again on a timer, or only on a change or Ctrl/⌘+S when waiting won't fix
 * it.
 */
export type RetryWhen = "timer" | "on-change";

/**
 * Thrown by a save that wrote part of the changes: the file is at `start` now and the rest stays
 * unsaved. It isn't tried again on a timer.
 */
export class PartialSave<Start extends SaveStart> extends Error {
  override name = "PartialSave";

  constructor(
    readonly start: Start,
    /** Why the rest wasn't saved, for telling the user. */
    readonly reason: unknown,
  ) {
    super("Part of the changes were saved.");
  }
}

/** What the status shows: "Saved", "Saving" or "Not saved". */
export type SaveStatus = "saved" | "saving" | "not-saved";

/** The version of the file that the unsaved changes start from. */
export type SaveStart = {
  readonly revision: string;
};

/**
 * Sends `changes` made since `start`, and resolves with the version the file is at now. A save
 * that throws failed and its changes stay unsaved. A `PartialSave` wrote part of them: the file
 * is at its `start` and the rest stays unsaved.
 */
export type SaveFile<Changes, Start extends SaveStart> = (
  changes: Changes,
  start: Start,
) => Promise<Start>;

export type SaveQueueState = {
  status: SaveStatus;
  /** The file's revision as of the last save, or as loaded when nothing has saved yet. */
  revision: string;
  /** Whether a change is waiting to save or a save is still on its way. */
  waiting: boolean;
  sending: boolean;
  /** When the next try after a failed save starts, by `Date.now()`; null when none is timed. */
  retryAt: number | null;
  /** The last failed save's error, until a save goes through. */
  error: unknown;
};

/**
 * Saves one open file's changes 1s after the last change, and at least every 10s while they keep
 * coming, one save at a time. Each `change()` hands over everything unsaved and replaces the last
 * one, so a failed save's changes are never lost. Changes go out with the start they were made
 * on: one made during a save goes from the start before its answer. A view that takes a save's
 * answer into its editor must do so before its next `change()`, then hand its unsaved changes over
 * again so they go from the new start. The queue outlives its view (see `SaveQueues`).
 */
export class SaveQueue<Changes, Start extends SaveStart> {
  #start: Start;
  readonly #save: SaveFile<Changes, Start>;
  readonly #onError: ((error: unknown) => void) | undefined;
  readonly #retryWhen: (error: unknown) => RetryWhen;

  #unsaved: { changes: Changes; start: Start } | null = null;
  /** The changes a save is sending now, until its answer. */
  #sending: { changes: Changes; start: Start } | null = null;
  /** When the first change not yet sent was made; null when none was made since the last send. */
  #firstChangeAt: number | null = null;
  #lastChangeAt = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #saving = false;
  #saveWhenBack = false;
  /** Writes `between` runs now and waiting; no save starts while there are any. */
  #holds = 0;
  /** Settles when the save on its way has its answer. */
  #answered: Promise<void> = Promise.resolve();
  #failed = false;
  #error: unknown = null;
  /** Tries after the last failure that went through; 0 when the last save did. */
  #tries = 0;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #retryAt: number | null = null;

  #state: SaveQueueState;
  readonly #listeners = new Set<() => void>();

  constructor(
    start: Start,
    save: SaveFile<Changes, Start>,
    options: {
      /** Called when a save fails, for telling the user. */
      onError?(error: unknown): void;
      /** How a failed save is tried again; on a timer when not given. */
      retryWhen?(error: unknown): RetryWhen;
    } = {},
  ) {
    this.#start = start;
    this.#save = save;
    this.#onError = options.onError;
    this.#retryWhen = options.retryWhen ?? (() => "timer");
    this.#state = this.#currentState();
  }

  /** The file's version as of the last save, or as loaded when nothing has saved yet. */
  get start(): Start {
    return this.#start;
  }

  /**
   * Takes everything unsaved now. Pass `start` when the changes weren't made on the newest one, as
   * a view does that hasn't taken a save's answer yet.
   */
  change(changes: Changes, start: Start = this.#start): void {
    const now = Date.now();
    this.#unsaved = { changes, start };
    this.#firstChangeAt ??= now;
    this.#lastChangeAt = now;
    this.#schedule();
    this.#update();
  }

  /**
   * Saves now. During a save, the next one starts as soon as its answer is back. Does nothing with
   * nothing unsaved.
   */
  saveNow(): void {
    if (this.#saving || this.#holds > 0) {
      this.#saveWhenBack = true;
      return;
    }
    void this.#send();
  }

  /**
   * Starts again from `start`, the file as read anew. Returns false and changes nothing while
   * something waits to save.
   */
  restart(start: Start): boolean {
    if (this.#saving || this.#unsaved !== null) return false;
    this.#start = start;
    this.#failed = false;
    this.#error = null;
    this.#tries = 0;
    this.#clearRetry();
    this.#update();
    return true;
  }

  /**
   * Everything unsaved, with the start it was made on, also while a save sends it: null when
   * everything is saved.
   */
  get unsaved(): { changes: Changes; start: Start } | null {
    return this.#unsaved ?? this.#sending;
  }

  /**
   * Forgets what's unsaved once it reached the file another way, as by a restore. Returns false
   * and changes nothing while a save is on its way.
   */
  discard(): boolean {
    if (this.#saving) return false;
    clearTimeout(this.#timer);
    this.#unsaved = null;
    this.#firstChangeAt = null;
    this.#failed = false;
    this.#error = null;
    this.#tries = 0;
    this.#clearRetry();
    this.#update();
    return true;
  }

  /**
   * Wait for the current text save before running `write`. Hold new text saves until it settles.
   * Send queued edits against their original revision so Core can merge them with the change.
   */
  async between<T>(write: () => Promise<T>): Promise<T> {
    this.#holds++;
    clearTimeout(this.#timer);
    try {
      while (this.#saving) await this.#answered;
      return await write();
    } finally {
      this.#holds--;
      if (this.#holds === 0) {
        if (this.#saveWhenBack) void this.#send();
        else this.#schedule();
      }
    }
  }

  /** The state to show; the same object until it changes, as `useSyncExternalStore` needs. */
  getState = (): SaveQueueState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #schedule(): void {
    clearTimeout(this.#timer);
    if (this.#saving || this.#holds > 0 || this.#firstChangeAt === null) return;
    const due = Math.min(
      this.#lastChangeAt + SAVE_AFTER_PAUSE_MS,
      this.#firstChangeAt + SAVE_AT_LEAST_EVERY_MS,
    );
    this.#timer = setTimeout(() => void this.#send(), Math.max(0, due - Date.now()));
  }

  #clearRetry(): void {
    clearTimeout(this.#retryTimer);
    this.#retryTimer = undefined;
    this.#retryAt = null;
  }

  /** After a failure that waiting may fix, the next try, timed by how many came before. */
  #scheduleRetry(): void {
    this.#clearRetry();
    this.#tries++;
    const delay = retryDelay(this.#tries);
    this.#retryAt = Date.now() + delay;
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      this.#retryAt = null;
      this.saveNow();
    }, delay);
  }

  async #send(): Promise<void> {
    clearTimeout(this.#timer);
    const sent = this.#unsaved;
    if (this.#holds > 0) {
      if (sent !== null) this.#saveWhenBack = true;
      return;
    }
    if (this.#saving || sent === null) return;
    this.#clearRetry();
    this.#unsaved = null;
    this.#sending = sent;
    this.#firstChangeAt = null;
    this.#saveWhenBack = false;
    this.#saving = true;
    let answered = () => {};
    this.#answered = new Promise((done) => (answered = done));
    this.#update();

    let failure: { error: unknown } | null = null;
    try {
      this.#start = await this.#save(sent.changes, sent.start);
      this.#failed = false;
      this.#error = null;
      this.#tries = 0;
    } catch (error) {
      this.#failed = true;
      this.#error = error;
      // A change made meanwhile already holds these changes, so it stays. What a partial save left
      // goes from the start it reached; a view hands a change made meanwhile over again.
      if (error instanceof PartialSave) this.#start = error.start;
      this.#unsaved ??= error instanceof PartialSave ? { ...sent, start: error.start } : sent;
      failure = { error };
    } finally {
      this.#saving = false;
      this.#sending = null;
      answered();
    }

    // A change made during the save is sent on its own timing. A failure waits for its timer, or
    // for a change or Ctrl/⌘+S when waiting won't fix it, as after a partial save.
    if (this.#firstChangeAt !== null) {
      if (this.#saveWhenBack) void this.#send();
      else this.#schedule();
    } else if (failure && this.#saveWhenBack) {
      void this.#send();
    } else if (failure && !(failure.error instanceof PartialSave)) {
      if (this.#retryWhen(failure.error) === "timer") this.#scheduleRetry();
    }
    this.#update();
    // Last, so an `onError` that throws leaves the state right.
    if (failure) this.#onError?.(failure.error);
  }

  #currentState(): SaveQueueState {
    const waiting = this.#saving || this.#unsaved !== null;
    return {
      status: this.#failed ? "not-saved" : waiting ? "saving" : "saved",
      revision: this.#start.revision,
      waiting,
      sending: this.#saving,
      retryAt: this.#retryAt,
      error: this.#error,
    };
  }

  #update(): void {
    const next = this.#currentState();
    const last = this.#state;
    if (
      next.status === last.status &&
      next.revision === last.revision &&
      next.waiting === last.waiting &&
      next.sending === last.sending &&
      next.retryAt === last.retryAt &&
      next.error === last.error
    ) {
      return;
    }
    this.#state = next;
    for (const listener of this.#listeners) listener();
  }
}

/**
 * An open file, as tabs know it: in its Nest, by its ID, else by its path while it has none.
 */
export type SaveTarget = { nestId: string; id: string | null; path: string };

/**
 * Each Nest gets its own keys, and so do IDs and paths, so a path never matches another file's ID.
 */
function queueKey(target: SaveTarget): string {
  const file = target.id !== null ? `id:${target.id}` : `path:${target.path}`;
  return JSON.stringify([target.nestId, file]);
}

/**
 * One queue per open file, so a view that comes back to a file gets the queue it left, with its
 * unsaved changes and its start.
 */
export class SaveQueues<Changes, Start extends SaveStart> {
  readonly #queues = new Map<string, SaveQueue<Changes, Start>>();
  readonly #listeners = new Set<() => void>();

  /** Called when a queue opens, for whatever shows a file's status. */
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Every open file's queue. */
  all(): SaveQueue<Changes, Start>[] {
    return [...this.#queues.values()];
  }

  /** The file's queue, or null when nothing was opened for it. */
  get(target: SaveTarget): SaveQueue<Changes, Start> | null {
    return this.#queues.get(queueKey(target)) ?? null;
  }

  /** The file's queue, made with `create` when it has none yet. */
  open(target: SaveTarget, create: () => SaveQueue<Changes, Start>): SaveQueue<Changes, Start> {
    const key = queueKey(target);
    let queue = this.#queues.get(key);
    if (!queue) {
      queue = create();
      this.#queues.set(key, queue);
      for (const listener of this.#listeners) listener();
    }
    return queue;
  }
}
