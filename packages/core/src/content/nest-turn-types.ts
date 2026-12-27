/** How a change shares its Nest with other changes. Paths are Nest-relative. */
export type NestTurn =
  /**
   * Without other `alone` or `together` changes. `paths` are what it moves or removes; without
   * them it waits for every upload.
   */
  | { kind: "alone"; paths?: readonly string[] }
  /** Beside others of its kind, never beside an `alone` change. */
  | { kind: "together" }
  /** Receives an upload's files into `folder`. Only a change to it or a folder above it waits. */
  | { kind: "receive"; folder: string };
