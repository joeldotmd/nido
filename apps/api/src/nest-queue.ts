import { AsyncLocalStorage } from "node:async_hooks";
import { posix } from "node:path";

/**
 * Coordinate writes within each Nest. Two moves can copy the same page, and a write during a move
 * can change a folder after validation.
 *
 * Use `run` for title saves, moves from the Move dialog, transfer recovery, trash, restores,
 * deletions, and final upload placement. Use `share` for saves and new items that can run together
 * between moves. Use `stage` to receive temporary files while unrelated moves continue.
 *
 * Later saves can pass a move only while it waits for an upload. A failed task releases its place
 * in the queue.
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
    return this.#add(nestId, { kind: "move", hint }, task);
  }

  /** Run saves and item creation concurrently while no move is running. */
  share<T>(nestId: string, task: () => Promise<T>): Promise<T> {
    return this.#add(nestId, { kind: "share" }, task);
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
    let started = "";
    const entry = { kind: "stage" as const, hint, started: () => started };
    return this.#add(
      nestId,
      entry,
      () => task(started),
      (folderNow) => (started = folderNow),
    );
  }

  #add<T>(
    nestId: string,
    kind: TaskKind,
    task: () => Promise<T>,
    starting?: (folder: string) => void,
  ): Promise<T> {
    // The Nests of the code that queues the task, not of whichever task's end starts it.
    const inside = new Set(this.#inside.getStore()).add(nestId);
    return new Promise<T>((resolve, reject) => {
      const entry: Task = {
        ...kind,
        running: false,
        start: (folder) => {
          entry.running = true;
          if (folder !== undefined) starting?.(folder);
          void Promise.resolve()
            .then(() => this.#inside.run(inside, task))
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

  /** Scan in arrival order and start every task that can run now. */
  #next(nestId: string): void {
    const tasks = this.#tasks.get(nestId) ?? [];
    // Resolve each task’s paths once per scan so all checks use the same locations.
    const paths = new Map<Task, readonly string[] | undefined>();
    const folders = new Map<Task, string>();
    for (const task of tasks) {
      if (task.kind === "move") paths.set(task, task.hint()?.map(clean));
      else if (task.kind === "stage") {
        folders.set(task, clean(task.running ? task.started() : task.hint()));
      }
    }
    const running = tasks.filter((task) => task.running);
    const starting: Task[] = [];
    const movesWaiting: Task[] = [];
    // Once a move clears its upload checks, later saves must wait so they can't delay it
    // indefinitely.
    let moveAhead = false;
    for (const task of tasks) {
      if (task.running) continue;
      const busy = [...running, ...starting];
      if (task.kind === "move") {
        movesWaiting.push(task);
        if (
          busy.some(
            (other) => other.kind === "stage" && covers(paths.get(task), folders.get(other)!),
          )
        ) {
          continue;
        }
        if (!moveAhead && busy.every((other) => other.kind === "stage")) starting.push(task);
        moveAhead = true;
      } else if (task.kind === "share") {
        if (!moveAhead && busy.every((other) => other.kind !== "move")) starting.push(task);
      } else {
        const moving = [...busy, ...movesWaiting].some(
          (other) => other.kind === "move" && covers(paths.get(other), folders.get(task)!),
        );
        if (!moving) starting.push(task);
      }
    }
    for (const task of starting) task.start(folders.get(task));
  }
}

type TaskKind =
  | { kind: "move"; hint: () => readonly string[] | undefined }
  | { kind: "share" }
  | { kind: "stage"; hint: () => string; started: () => string };

type Task = TaskKind & { running: boolean; start: (folder?: string) => void };

/**
 * Normalize a Nest-relative path to use forward slashes and no trailing slash. Use `.` for the
 * root.
 */
function clean(path: string): string {
  const normal = posix.normalize(path.replaceAll("\\", "/")).replace(/\/+$/u, "");
  return normal === "" ? "." : normal;
}

/**
 * Check whether the move affects `folder` or an ancestor. Missing paths mean any folder could be
 * affected.
 */
function covers(paths: readonly string[] | undefined, folder: string): boolean {
  if (paths === undefined) return true;
  return paths.some((path) => path === "." || folder === path || folder.startsWith(`${path}/`));
}
