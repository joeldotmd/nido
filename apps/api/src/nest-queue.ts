import { AsyncLocalStorage } from "node:async_hooks";
import { cleanNestTurn, nestTurnWaits, type NestTurn } from "@nido/core";

/**
 * Coordinate writes within each Nest. Two moves can copy the same page, and a write during a move
 * can change a folder after validation.
 *
 * Use `run` for title saves, moves from the Move dialog, transfer recovery, trash, restores,
 * deletions, and final upload placement. Use `share` for saves and new items that can run together
 * between moves. Use `stage` to receive temporary files while unrelated moves continue.
 *
 * Core's `nestTurnWaits` decides who goes next. A failed task releases its place in the queue.
 */
export class NestQueue {
  readonly #tasks = new Map<string, Task[]>();
  /** The Nests whose tasks the running code is inside. */
  readonly #inside = new AsyncLocalStorage<ReadonlySet<string>>();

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
   */
  hold(nestId: string): Promise<() => void> {
    return new Promise((held) => {
      void this.share(nestId, () => new Promise<void>((release) => held(release)));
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
    return this.#add(nestId, () => ({ kind: "alone", paths: hint() }), task);
  }

  /** Run saves and item creation concurrently while no move is running. */
  share<T>(nestId: string, task: () => Promise<T>): Promise<T> {
    return this.#add(nestId, () => ({ kind: "together" }), task);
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
      (turn) => task(turn.kind === "receive" ? turn.folder : hint()),
    );
  }

  #add<T>(
    nestId: string,
    turnNow: () => NestTurn,
    task: (turn: NestTurn) => Promise<T>,
  ): Promise<T> {
    // The Nests of the code that queues the task, not of whichever task's end starts it.
    const inside = new Set(this.#inside.getStore()).add(nestId);
    return new Promise<T>((resolve, reject) => {
      const entry: Task = {
        turnNow: () => cleanNestTurn(turnNow()),
        started: null,
        start: (turn) => {
          entry.started = turn;
          void Promise.resolve()
            .then(() => this.#inside.run(inside, () => task(turn)))
            .then(resolve, reject)
            .finally(() => this.#end(nestId, entry));
        },
      };
      const tasks = this.#tasks.get(nestId) ?? [];
      tasks.push(entry);
      this.#tasks.set(nestId, tasks);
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
    for (const [{ task, turn }, ahead] of nestTurnWaits(queued)) if (!ahead) task.start(turn);
  }
}

type Task = {
  /** The turn with the paths as they are now. */
  turnNow: () => NestTurn;
  /** The turn the task started with, or null while it waits. */
  started: NestTurn | null;
  start: (turn: NestTurn) => void;
};
