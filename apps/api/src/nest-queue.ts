import { AsyncLocalStorage } from "node:async_hooks";
import {
  cleanNestTurn,
  NestTurnError,
  nestTurnWaits,
  withNestTurn,
  type ChangeWord,
  type NestTurn,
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
   * Run without other moves or shared writes. Pass the Nest-relative paths this task moves or
   * removes. Omit them to wait for all uploads.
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
      start: () => undefined,
    };
    const tasks = this.#tasks.get(nestId) ?? [];
    tasks.push(entry);
    this.#tasks.set(nestId, tasks);
    let ran = false;
    const inOrder = async (granted?: NestTurn): Promise<{ value: T } | "moved"> => {
      const turn = await this.#turnInMemory(nestId, entry);
      // A local change without a ticket may have moved the item since Core granted the turn.
      // Release the old turn and request one for the new paths before running the task.
      if (granted && JSON.stringify(granted) !== JSON.stringify(turn)) {
        entry.started = null;
        this.#next(nestId);
        return "moved";
      }
      ran = true;
      try {
        return { value: await this.#inside.run(inside, () => task(turn)) };
      } finally {
        // Clear the local entry before Core lets the next task start.
        this.#end(nestId, entry);
      }
    };
    if (rootOf && what !== null) {
      const root = await this.#lookUp(nestId, rootOf);
      try {
        while (root !== null) {
          const done = await this.#withTurn(root, entry.turnNow, { what }, inOrder);
          if (done !== "moved") return done.value;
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
    const done = await inOrder();
    if (done === "moved") throw new Error("Only a turn from Core can be asked for again.");
    return done.value;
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

  /** Use the paths in effect when the local queue lets the task start. */
  #turnInMemory(nestId: string, entry: Task): Promise<NestTurn> {
    return new Promise((resolve) => {
      entry.start = (turn) => {
        entry.started = turn;
        entry.start = () => undefined;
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

  /** Start every task that can run now, in arrival order. */
  #next(nestId: string): void {
    // Resolve each task's paths once per scan so all checks use the same locations.
    const queued = (this.#tasks.get(nestId) ?? []).map((task) => ({
      task,
      turn: task.started?.kind === "receive" ? task.started : task.turnNow(),
      running: task.started !== null,
    }));
    for (const entry of queued) {
      const { task, turn } = entry;
      if (entry.running) continue;
      // A task still waiting in Core may depend on a later task that needs this queue.
      // Skip it here to avoid a deadlock. It checks the local queue before it starts.
      const others = queued.filter(
        (other) => other === entry || other.running || other.task.inMemory,
      );
      if (nestTurnWaits(others).get(entry) !== null) continue;
      task.start(turn);
      entry.running = task.started !== null;
    }
  }
}

/** Return null for an unregistered Nest. */
type RootOf = (nestId: string) => Promise<string | null>;

type Task = {
  /** Resolve paths again while the task waits. */
  turnNow: () => NestTurn;
  /** The turn the local queue granted, or null while the task waits. */
  started: NestTurn | null;
  /** True when only the local queue orders this task. */
  inMemory: boolean;
  /** Does nothing until the task is ready to start. */
  start: (turn: NestTurn) => void;
};
