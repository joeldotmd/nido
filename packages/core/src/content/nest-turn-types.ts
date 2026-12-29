/** How a change shares its Nest with other changes. Paths are Nest-relative. */
export type NestTurn =
  /**
   * Run without other `alone` or `together` changes. List the paths the change moves or removes
   * and any destination folder it creates. Omit the paths to wait for all uploads.
   */
  | { kind: "alone"; paths?: readonly string[] }
  /** Can overlap other `together` changes and uploads. */
  | { kind: "together" }
  /** Blocks moves of the upload folder or its ancestors while files arrive. */
  | { kind: "receive"; folder: string };

/** Only show known labels. Ticket text may come from another version. */
export const CHANGE_WORDS = ["change", "save", "upload"] as const;
export type ChangeWord = (typeof CHANGE_WORDS)[number];

/** Identifies the change blocking this request. */
export type ChangeAhead = {
  /** Null if the label is missing or unknown. */
  what: ChangeWord | null;
  /** Null when its ticket can't be read. */
  pid: number | null;
};

/**
 * If the paths can change, pass a function that returns the current turn and never throws.
 * Core calls it each time it checks the queue until it grants the turn.
 */
export type NestTurnSource = NestTurn | (() => NestTurn);

export type NestTurnOptions = {
  what: ChangeWord;
  /** Cancels only the wait. Without a signal, the wait has no time limit. */
  signal?: AbortSignal;
  /** Called when a new ticket has to wait. */
  onWait?: (ahead: ChangeAhead) => void;
};

export type HeldNestTurn = {
  /** Use these paths for the whole change, even if the source later returns different paths. */
  turn: NestTurn;
  release(): Promise<void>;
};
