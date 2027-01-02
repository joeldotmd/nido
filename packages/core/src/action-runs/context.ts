import type { NestCatalog } from "../content/catalog-items.js";
import type { PageSortOrder, SortOrder } from "../content/content-contract.js";
import type { HiddenRules } from "../content/hidden-rules.js";
import type { PageFolders } from "../content/page-folders.js";
import type { PageHeadCache } from "../content/page-head-cache.js";
import type { PageNaming } from "../content/page-names.js";
import type { FoundFile } from "../content/text-search.js";
import type { ContentTreeEvent } from "../content/types.js";
import type { TrashRetention } from "../settings/setting-choices.js";

export type KeptLists = {
  catalog: () => Promise<NestCatalog>;
  pageFolders: (catalog: NestCatalog) => Promise<PageFolders>;
  headCache: PageHeadCache;
};

/**
 * The client must build the action context because `runAction` checks only the input.
 * Never let a request set the context's folder, Nest, or home-wide settings directly.
 */
export type ActionContext = {
  /** The absolute path of the folder where input paths start. */
  folder: string;
  /** The Home folder. Omit it when no Home is set up. */
  homePath?: string;
  /** The Nest's top folder. Omit it outside a Nest. */
  nestRoot?: string;
  /**
   * The top folder of a Git repository outside a Nest. Set it instead of `nestRoot` to create or
   * edit files there. Actions then refuse files that Git ignores and don't check page IDs. New
   * items get the owner of the folder they're in.
   */
  repositoryRoot?: string;
  nestName?: string;
  hidden?: HiddenRules;
  sortOrder?: SortOrder;
  pagesSortOrder?: PageSortOrder;
  trashRetention?: TrashRetention;
  /** Pass the lists the client keeps so the action doesn't read them again. */
  keptLists?: KeptLists;
  /** Receives each entry as `tree` finds it, then the summary. */
  onTreeEvent?: (event: ContentTreeEvent) => void;
  /** Receives each file as `search text` finds it. */
  onFoundFile?: (file: FoundFile) => void;
  /** When aborted, a search returns partial results. */
  signal?: AbortSignal;
};

export type NestActionContext = ActionContext & { nestRoot: string };

export type RepositoryActionContext = ActionContext & {
  nestRoot?: undefined;
  repositoryRoot: string;
};

/**
 * Paths can change while a turn waits. Call `paths()` or `folder()` on every queue scan.
 * Both return paths relative to the context's `folder`. Wait for all uploads if `paths()`
 * returns `undefined`. An empty list means no uploads need to finish. During a `receive` turn,
 * nothing may move the upload's destination folder or any folder above it.
 */
export type ActionTurn =
  | { kind: "together" }
  | { kind: "alone"; paths: () => readonly string[] | undefined; other?: OtherNestTurn }
  | { kind: "receive"; folder: () => string };

/**
 * In the second Nest, `paths()` follows the same rules but returns paths relative to `nestRoot`.
 * Take both turns in real path order, as `withNestTurns` does, so changes in opposite directions
 * can't deadlock.
 */
export type OtherNestTurn = {
  nestRoot: string;
  paths: () => readonly string[] | undefined;
};

export type WritingContext<Answer> = ActionContext & {
  /** When the turn starts, run `task` once and return its result. */
  inTurn: (turn: ActionTurn, task: () => Promise<Answer>) => Promise<Answer>;
  /** Settings for naming page and project folders from their titles. */
  naming?: PageNaming;
  /** Resolve the item's current path in case it moved while the action waited. */
  currentPath?: (path: string) => string;
};

/** Each turn in the same action can return a different type of result. */
export type ManyTurnsContext = Omit<WritingContext<never>, "inTurn"> & {
  /** When the turn starts, run `task` once and return its result. */
  inTurn: <Result>(turn: ActionTurn, task: () => Promise<Result>) => Promise<Result>;
};

export function currentPath(
  context: Pick<WritingContext<never>, "currentPath">,
  path: string,
): string {
  return context.currentPath ? context.currentPath(path) : path;
}
