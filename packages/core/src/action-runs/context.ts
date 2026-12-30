import type { NestCatalog } from "../content/catalog-items.js";
import type { PageSortOrder, SortOrder } from "../content/content-contract.js";
import type { HiddenRules } from "../content/hidden-rules.js";
import type { PageFolders } from "../content/page-folders.js";
import type { PageHeadCache } from "../content/page-head-cache.js";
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
  /** When aborted, `search text` returns partial results. */
  signal?: AbortSignal;
};

export type NestActionContext = ActionContext & { nestRoot: string };
