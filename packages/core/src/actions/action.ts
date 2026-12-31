import type { Feature } from "./features.js";

export type FileRight = "read" | "create" | "edit" | "move" | "delete";

export type ActionFacts = {
  /** Use the CLI name when one exists. Names must be unique across Core and Chats. */
  name: string;
  feature: Feature;
  /** All file rights the action might need. Leave empty for actions that use no Nest files. */
  rights: readonly FileRight[];
  /**
   * Use `folder` for work on the folder's files, `main` for work outside the folder (such as
   * in the Nest's `.nido`), and `both` for work in both places. Ignore reads of `.nido` that
   * only supply an ID or speed up a lookup.
   */
  runsIn: "folder" | "main" | "both";
  /**
   * `folder` covers the caller's own data and files they can access. `home` affects everyone
   * in the Home. `computer` controls what Nido runs or which folders it can access.
   */
  reach: "folder" | "home" | "computer";
  /** Changes to files, chats, settings, or records count. Index updates alone don't. */
  changes: boolean;
  /**
   * In the same Nest, `together` changes can run concurrently. An `alone` change waits for
   * all of them to finish. During a `receive` turn, saves and other uploads can continue
   * while files arrive. The upload then takes an `alone` turn inside the `receive` turn
   * to place the files. A `steps` action finishes each turn before it starts the next,
   * so other changes can run between turns. Omit `turn` for read-only actions.
   */
  turn?: "together" | "alone" | "receive" | "steps";
  /** An agent may start this action. A person must approve it each time. */
  asksPerson?: string;
  /** Only a person may do this. No one can grant an agent permission to do it. */
  personOnly?: string;
};
