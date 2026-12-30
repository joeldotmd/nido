import type { TrashRefusal } from "./content-contract.js";
import type { HiddenReason } from "./hidden-rules.js";

export type ContentKind = "container" | "page" | "file" | "reference";

export interface ContentNodeBase {
  kind: ContentKind;
  path: string;
  name: string;
  parentPath: string | null;
  system: boolean;
  repository?: {
    kind: "git";
  };
}

export interface ContainerNode extends ContentNodeBase {
  kind: "container";
}

export type PageRepresentation = "page-container" | "standalone-markdown";

export interface PageNode extends ContentNodeBase {
  kind: "page";
  representation: PageRepresentation;
  pagePath: string;
}

export interface FileNode extends ContentNodeBase {
  kind: "file";
}

export type ReferenceResolutionStatus = "unchecked" | "resolved" | "unresolved";

export interface ReferenceTarget {
  id: string;
  path?: string;
}

export interface ReferenceNode extends ContentNodeBase {
  kind: "reference";
  referenceSchema: "nido.reference.v1";
  target: ReferenceTarget;
  label?: string;
  resolution: ReferenceResolutionStatus;
}

export type ContentNode = ContainerNode | PageNode | FileNode | ReferenceNode;

/**
 * Backward-compatible public alias retained while adapters migrate to the full ContentNode name.
 */
export type BasicContentNode = ContentNode;

export interface SymlinkEntry {
  entryKind: "symlink";
  path: string;
  name: string;
  parentPath: string | null;
  system: boolean;
}

export interface InvalidReferenceEntry {
  entryKind: "invalid-reference";
  path: string;
  name: string;
  parentPath: string | null;
  system: boolean;
  error: string;
}

export interface UnsupportedEntry {
  entryKind: "unsupported";
  path: string;
  name: string;
  parentPath: string | null;
  system: boolean;
}

export type DiscoveryEntry = ContentNode | SymlinkEntry | InvalidReferenceEntry | UnsupportedEntry;

export interface ContentTreeNode {
  entry: DiscoveryEntry;
  children: ContentTreeNode[];
  ignored?: boolean;
  /** Set when the peek shows an item the rules hide. */
  revealedBy?: HiddenReason;
}

export type ContentTreeEvent =
  | {
      kind: "entry";
      entry: DiscoveryEntry;
      depth: number;
      ignored: boolean;
      /** The rule that would hide the entry, when the peek shows it anyway. */
      revealedBy: HiddenReason | null;
      isLastSibling: boolean;
      ancestorHasNextSibling: boolean[];
    }
  | {
      kind: "summary";
      summary: ContentTraversalSummary;
    };

export interface ContentTraversalSummary {
  emittedEntries: number;
  hiddenIgnoredEntries: number;
  shownIgnoredEntries: number;
  hiddenRepositoryInternals: number;
  prunedRepositories: number;
  truncatedByDepth: boolean;
  truncatedByEntries: boolean;
  maxDepth: number;
  maxEntries: number;
}

export type ContentInspectErrorCode = "not-found" | "outside-root" | "not-traversable";

export class ContentInspectError extends Error {
  readonly code: ContentInspectErrorCode;

  constructor(
    code: ContentInspectErrorCode,
    message: string,
    /** The trash action that triggered the path check and the reason it failed. */
    readonly refusal?: TrashRefusal,
  ) {
    super(message);
    this.name = "ContentInspectError";
    this.code = code;
  }
}

export type ItemIdentityErrorCode =
  "not-identifiable" | "item-changed" | "catalog-busy" | "old-id-records";

export class ItemIdentityError extends Error {
  readonly code: ItemIdentityErrorCode;

  constructor(code: ItemIdentityErrorCode, message: string) {
    super(message);
    this.name = "ItemIdentityError";
    this.code = code;
  }
}
