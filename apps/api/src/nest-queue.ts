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

  /**
   * Run without other moves or shared writes. Pass the Nest-relative paths this task moves or
   * removes. Omit them to wait for all uploads.
   */
  run<T>(nestId: string, task: () => Promise<T>, paths?: readonly string[]): Promise<T> {
    return this.#add(nestId, { kind: "move", paths: paths?.map(clean) }, task);
  }

  /** Run saves and item creation concurrently while no move is running. */
  share<T>(nestId: string, task: () => Promise<T>): Promise<T> {
    return this.#add(nestId, { kind: "share" }, task);
  }

  /** Receive files unless a running or earlier queued move affects `folder` or an ancestor. */
  stage<T>(nestId: string, folder: string, task: () => Promise<T>): Promise<T> {
    return this.#add(nestId, { kind: "stage", folder: clean(folder) }, task);
  }

  #add<T>(nestId: string, kind: TaskKind, task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const entry: Task = {
        ...kind,
        running: false,
        start: () => {
          entry.running = true;
          void Promise.resolve()
            .then(task)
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
        if (busy.some((other) => other.kind === "stage" && covers(task.paths, other.folder))) {
          continue;
        }
        if (!moveAhead && busy.every((other) => other.kind === "stage")) starting.push(task);
        moveAhead = true;
      } else if (task.kind === "share") {
        if (!moveAhead && busy.every((other) => other.kind !== "move")) starting.push(task);
      } else {
        const moving = [...busy, ...movesWaiting].some(
          (other) => other.kind === "move" && covers(other.paths, task.folder),
        );
        if (!moving) starting.push(task);
      }
    }
    for (const task of starting) task.start();
  }
}

type TaskKind =
  | { kind: "move"; paths: readonly string[] | undefined }
  | { kind: "share" }
  | { kind: "stage"; folder: string };

type Task = TaskKind & { running: boolean; start: () => void };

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
