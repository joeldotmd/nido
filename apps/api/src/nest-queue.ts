import { AsyncLocalStorage } from "node:async_hooks";
import {
  cleanNestTurn,
  NestTurnError,
  nestTurnWaits,
  withNestTurn,
  type ChangeWord,
  type NestTurn,
  type QueuedNestTurn,
} from "@nido/core";

/**
 * Coordinate writes within each Nest. Two moves can copy the same page, and a write during a move
 * can change a folder after validation.
 *
 * Use `run` for title saves, moves from the Move dialog, transfer recovery, trash, restores,
 * deletions, and final upload placement. Use `share` for saves and new items that can run together
 * between moves. Use `stage` to receive temporary files while unrelated moves continue.
 *
 * Supply `rootOf` to join Core's queue for this Nest on this computer.
 * If the lookup fails or Core rejects the request with `NestTurnError`, the local queue
 * still orders the task against running changes and earlier tasks without tickets.
 */
export class NestQueue {
  readonly #tasks = new Map<string, Task[]>();
  /** The Nests whose tasks the running code is inside. */
  readonly #inside = new AsyncLocalStorage<ReadonlySet<string>>();
  /** Look up each Nest in call order so a faster lookup can't put a later request first. */
  readonly #lookups = new Map<string, Promise<unknown>>();
  readonly #rootOf: RootOf | undefined;
  readonly #withTurn: typeof withNestTurn;

  constructor(rootOf?: RootOf, withTurn = withNestTurn) {
    this.#rootOf = rootOf;
    this.#withTurn = withTurn;
  }

  /**
   * Check whether this code is already running in the Nest’s queue. Queuing another task here can
   * deadlock if a move ahead of it is waiting for this task.
   */
  inside(nestId: string): boolean {
    return this.#inside.getStore()?.has(nestId) ?? false;
  }

  /**
   * Hold a shared slot until the caller invokes `release`. Other shared tasks can run, but moves
   * and other exclusive changes must wait.
   *
   * After repeated interruptions, a read can hold this place without writing a ticket or
   * waiting for another program.
   */
  hold(nestId: string): Promise<() => void> {
    return new Promise((held) => {
      void this.#add(
        nestId,
        () => ({ kind: "together" }),
        null,
        () => new Promise<void>((release) => held(release)),
      );
    });
  }

  /**
   * Run without other moves or shared writes. Pass the Nest-relative paths the task moves or
   * removes. Include any destination folder it creates. Omit the paths to wait for all uploads.
   *
   * Pass a function if earlier tasks can move these paths. The queue calls it on every scan.
   */
  run<T>(
    nestId: string,
    task: () => Promise<T>,
    paths?: readonly string[] | (() => readonly string[] | undefined),
  ): Promise<T> {
    const hint = typeof paths === "function" ? paths : () => paths;
    return this.#add(nestId, () => ({ kind: "alone", paths: hint() }), "change", task);
  }

  /**
   * Run a change that moves something between two Nests, alone in both. Pass the Nests in the order
   * of their real folders, as `withNestTurns` takes them, so two changes in opposite directions
   * can't wait for each other.
   */
  async runInBoth<T>(
    [first, second]: readonly [NestPaths, NestPaths],
    task: () => Promise<T>,
  ): Promise<T> {
    // The second turn is asked for outside the first one's task: Core refuses a turn inside another.
    let release = () => {};
    const ended = new Promise<void>((done) => (release = done));
    let firstRun: Promise<void> | undefined;
    await new Promise<void>((started, failed) => {
      firstRun = this.run(
        first.nestId,
        () => {
          started();
          return ended;
        },
        first.paths,
      );
      firstRun.catch(failed);
    });
    try {
      return await this.run(second.nestId, task, second.paths);
    } finally {
      release();
      await firstRun;
    }
  }

  /** Run saves and item creation concurrently while no move is running. */
  share<T>(nestId: string, task: () => Promise<T>): Promise<T> {
    return this.#add(nestId, () => ({ kind: "together" }), "save", task);
  }

  /**
   * Receive files unless a running or earlier queued move affects `folder` or an ancestor.
   *
   * If `folder` is a function, the queue calls it on each scan until the upload starts. The queue
   * then protects that folder from moves until the upload finishes staging.
   */
  stage<T>(
    nestId: string,
    folder: string | (() => string),
    task: (folder: string) => Promise<T>,
  ): Promise<T> {
    const hint = typeof folder === "function" ? folder : () => folder;
    return this.#add(
      nestId,
      () => ({ kind: "receive", folder: hint() }),
      "upload",
      (turn) => task(turn.kind === "receive" ? turn.folder : hint()),
    );
  }

  /** Pass null for `what` to keep the task in the local queue only. */
  async #add<T>(
    nestId: string,
    turnNow: () => NestTurn,
    what: ChangeWord | null,
    task: (turn: NestTurn) => Promise<T>,
  ): Promise<T> {
    // The Nests of the code that queues the task, not of whichever task's end starts it.
    const inside = new Set(this.#inside.getStore()).add(nestId);
    const rootOf = what === null ? undefined : this.#rootOf;
    const entry: Task = {
      turnNow: () => cleanNestTurn(turnNow()),
      started: null,
      inMemory: rootOf === undefined,
      free: () => undefined,
    };
    const tasks = this.#tasks.get(nestId) ?? [];
    tasks.push(entry);
    this.#tasks.set(nestId, tasks);
    let ran = false;
    const runTask = async (turn: NestTurn): Promise<T> => {
      ran = true;
      try {
        return await this.#inside.run(inside, () => task(turn));
      } finally {
        // Clear the local entry before Core lets the next task start.
        this.#end(nestId, entry);
      }
    };
    // Return "again" so Core releases the turn before we wait in the local queue.
    // Otherwise an upload we're waiting for could need that turn to place its files.
    const runGranted = async (granted: NestTurn): Promise<{ value: T } | "again"> => {
      const turn = this.#startNow(nestId, entry, granted);
      return turn ? { value: await runTask(turn) } : "again";
    };
    if (rootOf && what !== null) {
      const root = await this.#lookUp(nestId, rootOf);
      try {
        while (root !== null) {
          const done = await this.#withTurn(root, entry.turnNow, { what }, runGranted);
          if (done !== "again") return done.value;
          await this.#untilFree(nestId, entry);
        }
      } catch (error) {
        // The task itself can throw NestTurnError. Retrying it could repeat a write.
        if (ran || !(error instanceof NestTurnError)) {
          if (!ran) this.#end(nestId, entry);
          throw error;
        }
      }
      entry.inMemory = true;
    }
    const turn = await this.#untilFree(nestId, entry, true);
    return runTask(turn);
  }

  /** Return null on lookup failure so the route can report its usual error. */
  #lookUp(nestId: string, rootOf: RootOf): Promise<string | null> {
    const before = this.#lookups.get(nestId) ?? Promise.resolve();
    const lookup = before.then(() => rootOf(nestId)).catch(() => null);
    this.#lookups.set(nestId, lookup);
    void lookup.then(() => {
      if (this.#lookups.get(nestId) === lookup) this.#lookups.delete(nestId);
    });
    return lookup;
  }

  /** Mark the task as running only if the local queue allows it and the granted paths still match. */
  #startNow(nestId: string, entry: Task, granted: NestTurn): NestTurn | null {
    const queued = this.#scan(nestId);
    const own = queued.find(({ task }) => task === entry);
    if (!own || this.#isBlocked(queued, own)) return null;
    if (JSON.stringify(own.turn) !== JSON.stringify(granted)) return null;
    entry.started = granted;
    return granted;
  }

  /** Only tasks without tickets reserve a local slot here. Others must ask Core again. */
  #untilFree(nestId: string, entry: Task, start = false): Promise<NestTurn> {
    return new Promise((resolve) => {
      entry.free = (turn) => {
        if (start) entry.started = turn;
        entry.free = () => undefined;
        resolve(turn);
      };
      this.#next(nestId);
    });
  }

  #end(nestId: string, entry: Task): void {
    const tasks = this.#tasks.get(nestId) ?? [];
    tasks.splice(tasks.indexOf(entry), 1);
    if (tasks.length === 0) this.#tasks.delete(nestId);
    this.#next(nestId);
  }

  /** Use the same paths throughout a scan. A running upload keeps its original folder. */
  #scan(nestId: string): Queued[] {
    return (this.#tasks.get(nestId) ?? []).map((task) => ({
      task,
      turn: task.started?.kind === "receive" ? task.started : task.turnNow(),
      running: task.started !== null,
    }));
  }

  #isBlocked(queued: readonly Queued[], entry: Queued): boolean {
    // Ignore pending requests for Core turns. They may depend on this task and
    // must check the local queue again when Core grants a turn.
    const others = queued.filter(
      (other) => other === entry || other.running || other.task.inMemory,
    );
    return nestTurnWaits(others).get(entry) !== null;
  }

  /** Notify unblocked tasks in arrival order. Only some claim a slot immediately. */
  #next(nestId: string): void {
    const queued = this.#scan(nestId);
    for (const entry of queued) {
      if (entry.running || this.#isBlocked(queued, entry)) continue;
      entry.task.free(entry.turn);
      entry.running = entry.task.started !== null;
    }
  }
}

/** A Nest and the paths in it that a change moves or removes. */
type NestPaths = { nestId: string; paths: readonly string[] };

type Queued = QueuedNestTurn & { task: Task };

/** Return null for an unregistered Nest. */
type RootOf = (nestId: string) => Promise<string | null>;

type Task = {
  /** Resolve paths again while the task waits. */
  turnNow: () => NestTurn;
  /** The turn the local queue granted, or null while the task waits. */
  started: NestTurn | null;
  /** True when only the local queue orders this task. */
  inMemory: boolean;
  /** Wake the task once per local wait. Ignore scans between waits. */
  free: (turn: NestTurn) => void;
};
