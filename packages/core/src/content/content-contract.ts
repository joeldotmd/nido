// Browser-safe content contract: the shapes of the API's content answers. The Web imports it with
// `import type` only, through `@nido/core/content-contract`. Keep this module types only, and
// import nothing but other type-only contract files.

import type { SettingsIconSource } from "../settings/settings-contract.js";
import type { ViewLayout } from "./fields/collection-views.js";

export type ItemKind =
  "page" | "container" | "file" | "reference" | "symlink" | "invalid-reference" | "unsupported";

/** The modes the editor can show an item in. */
export type ItemMode = "page" | "collection" | "contents" | "source" | "preview";

/** How the Preview mode shows a file. */
export type PreviewKind = "image" | "svg" | "pdf" | "audio" | "video" | "html" | "text" | "card";

export type ItemIssueCode = "invalid-page-metadata" | "invalid-reference" | "duplicate-id";

/** Matches `NidoPageRoleSchema` in `page-metadata.ts`, which this file can't import. */
export type ItemRole = "project" | "area" | "resource" | "work-item";

export type ItemSummary = {
  kind: ItemKind;
  /** File or folder name, with extension. */
  name: string;
  /**
   * The title of a page in folder form, or of a Markdown file in a Collection's folder: its
   * `title:`, or one made from its name when it has none. Null for everything else, any other
   * standalone Markdown file included.
   */
  title: string | null;
  /** Nest-relative POSIX path; "." for the Nest top. */
  path: string;
  /** The item's UUIDv7 if it already has one. Listing never creates one. */
  id: string | null;
  pageRepresentation?: "page-container" | "standalone-markdown";
  /** For a Collection only: its first view's layout, which gives it its icon. */
  collectionLayout?: ViewLayout;
  role: ItemRole | null;
  /** Bytes; null for folders. */
  size: number | null;
  /** ISO time. */
  modifiedAt: string;
  /** ISO time, only when the file system records it. */
  createdAt: string | null;
  mediaType: string | null;
  /** In order; the first is the default. */
  modes: ItemMode[];
  preview: PreviewKind | null;
  /** Shows the expand arrow. Nothing checks beforehand whether it has children. */
  canContain: boolean;
  repository: { kind: "git" } | null;
  hidden: {
    gitIgnored: boolean;
    revealedBy: "dotfile" | "pattern" | "git-ignore" | "implementation" | null;
  };
  issues: { code: ItemIssueCode; message: string }[];
};

export type ItemListing = {
  /** The listed folder itself. */
  parent: ItemSummary;
  /** The whole folder in one answer, sorted by the sort order. No paging. */
  items: ItemSummary[];
  /** Items hidden by the rules and not revealed. */
  hiddenCount: number;
  /** A hash of the item paths and revisions, used by live refresh. */
  revision: string;
};

export type SortOrder = {
  by: "name" | "modified" | "created" | "kind" | "size";
  direction: "ascending" | "descending";
  /** Folders first, files first, or mixed. Page folders count as folders. */
  folders: "first" | "last" | "mixed";
};

/** The Pages list's order (`pages.sortOrder`): Pages are all Pages, so there's no Folders part. */
export type PageSortOrder = Omit<SortOrder, "folders">;

/** A Nest as the Nest chooser shows it. */
export type NestSummary = {
  id: string;
  slug: string;
  displayName: string;
  /** The Nest's folder on disk, as this machine writes it, for an item's full path. */
  rootPath: string;
  /** `nest.json`'s `icon`, or null for the `nido.nest` role icon. */
  icon: SettingsIconSource | null;
  purpose: "personal" | "work" | "personal-work" | null;
  /** `invalid` when `nest.json` can't be read: listed by its slug. */
  status: "ok" | "invalid";
};

export type ProjectList = {
  items: ItemSummary[];
  /** Projects the hidden-file rules hide. Empty when the peek is on: they're in `items`, dimmed. */
  hidden: ItemSummary[];
};

/** The Pages under one folder, as the Pages sidebar groups them. */
export type PageGroup = {
  /** The folder's Nest-relative path, `.` for the Nest top. */
  groupPath: string;
  /** Its heading: the folder's real path, such as `flow6/repo-inside`, or the Nest's name for the Nest top. */
  groupName: string;
  /** In tree order: each Page is followed by the Pages inside it. */
  pages: ItemSummary[];
};

export type NameSearchResult = {
  items: ItemSummary[];
  /** More items matched than the limit. */
  truncated: boolean;
};

/** An item found by its ID: its Nest, its summary and its parent folders, top first. */
export type ItemDetails = {
  nestId: string;
  summary: ItemSummary;
  ancestorPaths: string[];
};

/**
 * Each requested ID maps to its item or null. Check `unreadable` before treating a null result as
 * missing.
 */
export type ItemsById = {
  /** Each item carries the reading for its own Nest because a batch can span Nests. */
  items: Record<string, (ItemDetails & { seen: string }) | null>;
  /**
   * IDs with a null result that may belong to a Nest with old ID records. Omit this field when
   * there are none.
   */
  unreadable?: string[];
};

/**
 * What cards and tooltips show for an item asked for by path: the item as it is now, which can be
 * at another path when it moved, or that it's gone, with what the trash holds for it.
 */
export type ItemFacts =
  | {
      summary: ItemSummary;
      /** How many items a Collection has. Omitted for any other item. */
      itemCount?: number;
    }
  | { missing: true; trash?: TrashedMark; insideTrashed?: InsideTrashed };

/** Each path as asked, with its item's facts, or null when the item couldn't be read. */
export type ItemFactsByPath = { items: Record<string, ItemFacts | null> };

/** An item's stable ID, given or found. */
export type EnsuredItemId = {
  id: string;
  /** Whether the item had no ID of its own before this call. */
  created: boolean;
  /** Where the ID is kept: the Markdown's `nido:` frontmatter or a record in `.nido/content/`. */
  store: "frontmatter" | "records";
};

/** Where an item that is gone was last seen; `item-not-found` carries it when known. */
export type ItemLastSeen = {
  nestId: string;
  lastKnownPath: string;
  /** The closest folder above the last known path that still exists. */
  nearestExistingParent: string;
};

/** Says which trashed item an answer is about. */
export type TrashedMark = {
  entryId: string;
  /** Where the item was, Nest-relative; null for a damaged entry. */
  path: string | null;
  /** ISO time, UTC; null for a damaged entry. */
  trashedAt: string | null;
  /**
   * When it will be deleted permanently, ISO time, UTC; null with "Never", for a damaged entry,
   * and when the read was made without the setting.
   */
  expiresAt: string | null;
};

/** The trashed folder an item that's gone is inside of. */
export type InsideTrashed = {
  entryId: string;
  /** Where the trashed folder was, Nest-relative. */
  path: string;
};

/** Every API error answer. */
export type ApiErrorBody = {
  error: { code: string; message?: string } & Partial<ItemLastSeen> & {
      /** For `upload-clash`: the uploaded names already taken that had no choice. */
      clashes?: UploadClash[];
      /** For `upload-incomplete`: which items landed and which didn't, and why. */
      upload?: UploadIncomplete;
      /** For `item-not-found` and `not-found`: the item is in the trash, in this entry. */
      trash?: TrashedMark;
      /** For `item-not-found` and `not-found`: the item is inside a folder that's in the trash. */
      insideTrashed?: InsideTrashed;
      /** For a create's `name-taken`: what has the name, when Core could tell. */
      existing?: CreateItemExisting;
      /**
       * For `undo-not-found`, the API can include the item’s location if the client supplied
       * `changeId`.
       */
      places?: UndoPlaces;
      /**
       * If recovery can't read an undo journal, the `unfinished` error includes `earlier-undo`
       * so clients can show the same message as for a failed undo.
       */
      cause?: UndoCause;
      /** For `unfinished`, the path to the unreadable undo journal relative to the Nest root. */
      damagedFile?: string;
      retryAfterSeconds?: number;
      /** Details of the trash action that failed. */
      refusal?: TrashRefusal;
      /** For `protected`, the rejected path and the protected folder that caused the refusal. */
      protectedPath?: { folder: string; path: string };
      /** Restore moved the existing item to trash before it failed. */
      replaced?: true;
      /**
       * Why the server refused the upload before it started. Applies to `invalid-upload` and
       * `protected`.
       */
      uploadRefusal?: UploadRefusal;
      /** The folder name derived from the page title. */
      folderName?: string;
      /** IDs of unavailable uploads for `attachment-not-found`. */
      attachments?: string[];
    };
};

/** Details clients can use to explain why a trash action failed. */
export type TrashRefusal = {
  /**
   * The action that failed. During a restore with Replace, `trash` means the existing item couldn’t
   * move to the trash.
   */
  action: "trash" | "restore" | "delete" | "empty" | "list";
  /** The item’s path relative to the Nest, or `null` if unknown. */
  path: string | null;
  /** The path check that failed or the folder that couldn’t be prepared. */
  reason?:
    | "outside-nest"
    | "not-a-folder"
    | "symlink"
    | "nest-symlink"
    | "nest-not-a-folder"
    | "trash-folder"
    | "original-folder";
  /** The file system error code, such as `EBUSY`, if available. */
  systemCode?: string;
  /** Folder deletion stopped before completion. Some items may already have been deleted. */
  partial?: true;
  /** The number of items Empty trash deleted before it stopped, including zero. */
  deleted?: number;
  /**
   * For `no-free-name`, the first path Restore tried with “(restored)” and no number, such as
   * `docs/a (restored).txt`.
   */
  restoredPath?: string;
};

/**
 * Depending on the reason, `path` identifies the protected folder, the item with no available copy
 * name, or the invalid upload path.
 */
export type UploadRefusal = {
  reason: "protected" | "no-free-name" | "invalid-path";
  path: string;
};

/** An item an upload puts in a folder: its own name, and whether it's a file or a folder. */
export type UploadItem = { name: string; kind: "file" | "folder" };

/** An uploaded name that's already taken in the folder it goes into. */
export type UploadClash = {
  /** The uploaded item's name. */
  name: string;
  /** What has that name now. A symlink counts as a file. */
  existing: "file" | "folder";
  /** The free name Keep both would save the upload under now, such as `report (2).pdf`. */
  keepBothName: string;
};

/**
 * What to do with an uploaded item whose name is taken: the person's answer for it. `merge` is
 * only for a folder whose name a folder has: it puts the uploaded folder's contents into the one
 * there, replacing files with the same name and keeping everything else.
 */
export type UploadChoice = "merge" | "replace" | "keep-both" | "cancel";

export type UploadOutcome = "created" | "merged" | "replaced" | "kept-both" | "cancelled";

/** An item an upload put in its folder, or left out. */
export type UploadedItem = {
  /** Its name in the upload. */
  name: string;
  /** Where it is now, Nest-relative; for `kept-both`, under the free name it got. */
  path: string;
  outcome: UploadOutcome;
};

export type UploadResult = {
  items: UploadedItem[];
  /**
   * The change ID used to undo this upload. It’s `null` if nothing was saved or if a plain upload
   * succeeded without a change record.
   */
  changeId: string | null;
  /**
   * Replace and Merge move these items to trash. Undo restores them at the listed paths, relative
   * to the Nest root.
   */
  replaced: string[];
};

/**
 * One item in a Nest's trash, as the trash list shows it. An entry whose record can't be read is
 * still listed, with `damaged` set: its name and kind come from the item itself, and its `path`
 * and `trashedAt` are null.
 */
export type TrashListItem = {
  /** The entry's ID, the name of its folder in the trash. */
  id: string;
  /** The item's file or folder name. */
  name: string;
  /** Where it was, Nest-relative; null when the record is damaged. */
  path: string | null;
  kind: ItemKind;
  /** The Page's role; `project` marks a Project. */
  role: ItemRole | null;
  /** The chat it is, when Chats trashed one. */
  chat: { id: string; title: string } | null;
  /** ISO time, UTC; null when the record is damaged. */
  trashedAt: string | null;
  /**
   * When it's deleted permanently, ISO time, UTC: `trashedAt` plus the time in trash. Null with
   * "Never", for a damaged record, and when the list was read without the setting.
   */
  expiresAt: string | null;
  /** Bytes: a file's size, or the sum of the files in a folder. Null when unknown. */
  size: number | null;
  /** For a folder, how many files and folders it holds at any depth; otherwise null. */
  items: number | null;
  /** For a folder, how many Pages are inside; otherwise 0. */
  pages: number;
  /** For a folder, how many Projects are inside; otherwise 0. */
  projects: number;
  damaged: boolean;
};

/** What a delete question needs to know, from `describeDelete` and `describeTrashedDelete`. */
export type DeletePreview = {
  /** Nest-relative, with `/`. For a trashed item, where it was; null for a damaged entry. */
  path: string | null;
  name: string;
  /** As `findItemByPath` gives it: `container` is a folder. */
  kind: ItemKind;
  /** Every file and folder inside it, at any depth; null for a file, as in the trash entry. */
  items: number | null;
  /**
   * Which version-history sentence the question adds: `kept` when the item is inside a
   * repository, `deleted-too` when it's a folder that is a repository's top, or none.
   */
  versionHistory: "kept" | "deleted-too" | null;
};

/**
 * Why an uploaded item didn't land: the disk is full (or over its quota), the system doesn't allow
 * the write, a name is too long, something has the file open, a folder has the name of a file
 * that Merge would put there (Merge never replaces a folder), or another file system error.
 */
export type UploadFailureReason =
  "disk-full" | "not-allowed" | "name-too-long" | "in-use" | "folder-in-place" | "other";

/** An uploaded item that didn't land. */
export type UploadFailedItem = {
  /** Its name in the upload. */
  name: string;
  reason: UploadFailureReason;
  /** The system's error code, such as `ENOSPC` or `EIO`, when there was one. */
  code?: string;
  /** For `folder-in-place`: the path, Nest-relative, of the file inside the Merge that didn't land. */
  path?: string;
  /** A Merge that put some of its contents in place before it stopped or left one out. */
  partial?: true;
  /**
   * For an item whose Replace or Merge stopped because what it replaces couldn't move to trash:
   * the trash's own sentence, such as "Unable to move `inbox/budget.xlsx` to trash: it's on
   * another drive."
   */
  message?: string;
  /**
   * The error code and details behind `message` when the existing item couldn’t move to the trash.
   */
  trash?: { code: string; refusal: TrashRefusal };
};

/**
 * An upload that stopped partway, for `upload-incomplete`. `items` lists what landed (and what
 * was cancelled), `failed` what didn't. An item the upload never got to read is in neither list;
 * it didn't land either.
 */
export type UploadIncomplete = {
  items: UploadedItem[];
  failed: UploadFailedItem[];
  /**
   * The change ID for the part of the upload that succeeded. Omit it if no change was recorded.
   */
  changeId?: string;
};

/** The source size limits, in bytes, from `source.warnAboveMB` and `source.downloadOnlyAboveMB`. */
export type TextLimits = { warnAboveBytes: number; downloadOnlyAboveBytes: number };

/** A file's text, or why it isn't shown. */
export type TextRead =
  | { kind: "text"; text: string; size: number; revision: string }
  /** Above the warn limit: not read unless forced. */
  | { kind: "large"; size: number; limits: TextLimits }
  /** Above the download-only limit: never read. */
  | { kind: "too-large"; size: number; limits: TextLimits }
  | { kind: "binary"; size: number };

/** How much of an audio file is read for its details, and the largest cover kept, in bytes. */
export type AudioDetailsLimits = { readBytes: number; coverBytes: number };

/**
 * An audio file's details from its tags, each null when the file doesn't hold it within the
 * read limit. Text is cleaned of control characters and cut to 500 characters.
 */
export type AudioDetails = {
  title: string | null;
  artist: string | null;
  album: string | null;
  durationSeconds: number | null;
  /** The cover image's type, checked from its bytes, and its size; null over the cover limit. */
  cover: { mediaType: string; size: number } | null;
};

/** A video's captions file: a `.vtt` with the same base name in the same folder, or null. */
export type VideoCaptions = { path: string | null };

/** One change in a Nest, from watching its folders and from the catalog's history. */
export type NestChangeEvent =
  | { type: "folder-changed"; path: string }
  | { type: "item-changed"; path: string; id: string | null }
  | { type: "moved"; id: string; fromPath: string; path: string }
  | { type: "deleted"; id: string | null; path: string }
  /** The catalog moved on: cached ID maps and name lists are stale. */
  | { type: "catalog-changed" }
  /** An item went into the trash, or an entry left it: the Trash list is stale. */
  | { type: "trash-changed" }
  /** The history was cut or replaced: everything shown may be stale. */
  | { type: "reset" };

/** UTF-16 offsets into a file's text, end exclusive. */
export type SourceRange = { start: number; end: number };

/** Where a link points inside its target Page: a heading's anchor or a block's ID. */
export type LinkFragment = { kind: "heading"; anchor: string } | { kind: "block"; blockId: string };

/** Where a link in a Page goes. */
export type LinkTarget =
  /** An item in the Nest; `id` is null for an item without one. */
  | { kind: "item"; nestId: string; path: string; id: string | null; fragment: LinkFragment | null }
  /** A place on the same Page. */
  | { kind: "fragment"; fragment: LinkFragment }
  | { kind: "external"; href: string }
  | {
      kind: "broken";
      /**
       * `unsafe-scheme`: a link that would run code, such as `javascript:`. `office-app`: a link that
       * opens an Office app, such as `ms-word:`. `local-file`: a
       * `file:` link, which the browser blocks.
       */
      reason:
        "not-found" | "outside-nest" | "ambiguous" | "unsafe-scheme" | "office-app" | "local-file";
      raw: string;
    };

/** Inline content in a Page, with each link's target resolved. */
export type PageInline =
  | { type: "text"; value: string; range: SourceRange }
  | {
      /** `underline` is written `<u>…</u>`. */
      type: "emphasis" | "strong" | "strike" | "underline";
      children: PageInline[];
      range: SourceRange;
    }
  | { type: "code"; value: string; range: SourceRange }
  | {
      type: "link";
      href: string;
      /** Null for a `nido:<id>` title, which is never shown. */
      title: string | null;
      /** The title as written, a `nido:<id>` one included: the editor sends it back unchanged. */
      rawTitle: string | null;
      link: LinkTarget;
      children: PageInline[];
      range: SourceRange;
    }
  | {
      type: "wiki-link";
      target: string;
      label: string | null;
      link: LinkTarget;
      range: SourceRange;
    }
  | { type: "image"; src: string; alt: string; link: LinkTarget; range: SourceRange }
  | { type: "break"; range: SourceRange }
  | { type: "html"; value: string; range: SourceRange };

export type HeadingDepth = 1 | 2 | 3 | 4 | 5 | 6;

export type TableAlign = "left" | "center" | "right" | null;

export type OpaqueReason = "html" | "unsupported-syntax" | "malformed-fence";

/** What a block shown as its source is, so the editor can name it. */
export type SourceKind =
  | { type: "html" }
  /** A closed colon fence whose body is code or data (`:::{math}` …), its name as written. */
  | { type: "fence"; name: string }
  /** A colon fence with no closing line, its name as written. */
  | { type: "broken-fence"; name: string }
  /** `[^label]: text`, its later lines indented. */
  | { type: "footnote" }
  /** `[label]: https://…` */
  | { type: "link-definition" }
  /** Other syntax Core shows as its source. */
  | { type: "other" };

/**
 * A list's bullet, or for a numbered list the character after its numbers. Two lists that touch
 * are one list only when they share it.
 */
export type ListMarker = "-" | "*" | "+" | "." | ")";

export type BlockData =
  | { type: "heading"; depth: HeadingDepth; anchor: string; inline: PageInline[] }
  | { type: "paragraph"; inline: PageInline[] }
  | { type: "list"; ordered: boolean; start: number | null; marker: ListMarker }
  /** `inline` is the item's first paragraph; its other blocks are the block's children. */
  | { type: "list-item"; checked: boolean | null; inline: PageInline[] }
  | { type: "quote" }
  | { type: "callout"; kind: string; title: PageInline[] }
  | { type: "code"; lang: string | null; text: string }
  /**
   * `rows`: the header first, every row with a cell for each column. A cell a row's text doesn't
   * have is empty. An edit keeps it by its row and column like any other cell, and a kept one stays
   * out of the file: left off at the row's end, written empty before a cell the row has.
   * `editable`: whether Nido can save edits to it. Off for a table whose text can't be taken apart
   * into cells and put back byte for byte.
   */
  | { type: "table"; align: TableAlign[]; rows: PageInline[][][]; editable: boolean }
  | { type: "thematic-break" }
  /**
   * A closed colon fence (`:::{name} argument`) whose name isn't a callout kind: its body, without
   * MyST options, is the block's children. `:::{note}` and the other callout kinds are callouts;
   * a fence whose body is code or data (`{mermaid}`, `{math}` …) or one left open is opaque.
   */
  | { type: "colon-fence"; name: string; argument: string | null }
  /**
   * Shown as its exact source, without the ID comment. `text` is what the editor shows and sends
   * back (`EditBlockData` "source"): for a `fence`, the lines between its first and closing lines,
   * option lines included; for any other kind, its source. It's without the place's indent and
   * quote marks, with `\n` line breaks.
   */
  | { type: "opaque"; reason: OpaqueReason; source: string; kind: SourceKind; text: string };

export type PageBlock = {
  /** Stable within one revision only: "b3", "b3.1". */
  key: string;
  /** From the block's ID comment. Reading never creates one. */
  id: string | null;
  range: SourceRange;
  /** `range` in UTF-8 bytes, BOM included, for splicing the file. */
  byteRange: SourceRange;
  contentRange: SourceRange;
  data: BlockData;
  children: PageBlock[];
};

/** A Page's Markdown as blocks, read-only. Offsets are UTF-16, into the text after any BOM. */
export type PageDocument = {
  schema: "nido.page-document.v1";
  pageId: string | null;
  /** The file's SHA-256, hex. */
  revision: string;
  /**
   * The file's text, line endings as written, without a BOM. With `bom` it gives back the file's
   * bytes, and so `revision`: a save that has to merge sends it as the version it started from.
   */
  text: string;
  /** Whether the file starts with a UTF-8 BOM, which `text` leaves out. */
  bom: boolean;
  /**
   * Whether Nido may write the file. Not inside `.nido` or `.git`. A read-only file still counts:
   * a save to it answers that it's read-only.
   */
  writable: boolean;
  /** Where the frontmatter is in `text`. Nothing else carries its content. */
  frontmatter: SourceRange | null;
  metadata: { role: ItemRole | null; issues: { code: ItemIssueCode; message: string }[] };
  blocks: PageBlock[];
};

/** A read that named the revision it has, when the file still has that revision. */
export type PageDocumentUnchanged = {
  schema: "nido.page-document.v1";
  unchanged: true;
  revision: string;
};

/**
 * `GET /v1/nests/:nestId/items/document/links?path=`: where each link of a Page goes now, read
 * without building the Page's document. Each link, image and wiki link the document shows, in
 * source order, at the `range` the document gives it, with the same `link` the document would
 * give it now. `revision` is the file's, for telling which document the ranges belong to.
 */
export type PageLinks = {
  schema: "nido.page-links.v1";
  revision: string;
  links: { range: SourceRange; link: LinkTarget }[];
};

/** Inline content the editor sends. A piece the editor can't edit comes back as its exact source. */
export type EditInline =
  | { type: "text"; value: string }
  | { type: "emphasis" | "strong" | "strike" | "underline"; children: EditInline[] }
  | { type: "code"; value: string }
  | {
      type: "link";
      href: string;
      /** The title as written: the Page document's `rawTitle`, sent back unchanged. */
      title: string | null;
      children: EditInline[];
    }
  | { type: "break" }
  | { type: "wiki-link" | "image" | "html"; source: string };

/** One cell of a table the editor sends: a cell of the start table, unchanged, or new text. */
export type EditTableCell =
  /** The start table's cell at `row` and `column`, the header being row 0. Core copies its text. */
  { kind: "keep"; row: number; column: number } | { kind: "new"; inline: EditInline[] };

/** One column's alignment the editor sends: the start table's column's, or a new one. */
export type EditTableAlign = { kind: "keep"; column: number } | { kind: "new"; align: TableAlign };

/** A block's content as the editor sends it, in the shape of `BlockData`. Core picks a list's marker. */
export type EditBlockData =
  | { type: "heading"; depth: HeadingDepth; inline: EditInline[] }
  | { type: "paragraph"; inline: EditInline[] }
  | { type: "list"; ordered: boolean; start: number | null }
  | { type: "list-item"; checked: boolean | null; inline: EditInline[] }
  | { type: "quote" }
  /**
   * A callout: its kind (`note`, `tip` …, any letters a file uses), its title, and its body as the
   * block's children. A new one is written `> [!NOTE]`; one that continues a callout keeps its way
   * of writing. `readFrom` is the Markdown a new one was read from, such as one undo brings back,
   * and the text in front of its first line: it's written that way, in a fence with its option
   * lines or in a quote, its kind's letters and fold mark kept. Markdown that doesn't read as one
   * callout is left aside.
   */
  | {
      type: "callout";
      kind: string;
      title: EditInline[];
      readFrom?: { text: string; front: string };
    }
  /**
   * A named block, `:::{name} argument`, with its body as the block's children. One that continues
   * a start named block keeps its first line when its name and argument are the same, and its
   * option lines. `readFrom` is the Markdown a new one was read from, such as one undo brings back,
   * and the text in front of its first line: its first line and option lines are kept the same
   * way. Markdown that doesn't read as one named block is left aside.
   */
  | {
      type: "colon-fence";
      name: string;
      argument: string | null;
      readFrom?: { text: string; front: string };
    }
  | { type: "code"; lang: string | null; text: string }
  /**
   * Every row as it is now, the header first, each cell kept or new, and one alignment a column.
   * A table that keeps cells continues the start table they come from.
   */
  | { type: "table"; align: EditTableAlign[]; rows: EditTableCell[][] }
  | { type: "thematic-break" }
  /**
   * A block shown as its source, written exactly as typed: `text` in the shape of the Page
   * document's opaque `text`. With a `name`, `text` is a fence's body and the block continues
   * either a closed fence shown as source, which keeps its first and closing lines with only
   * `{name}` changed, or a code block, which becomes `:::{name}` … `:::` around its text. A
   * source fence becomes a code block as any block does, sent as `code` with its body as text.
   * Either way the rest of the first line, a fence's argument or a code block's extra info such
   * as `title=x`, is carried over after the new name or language; a code block with no language
   * can't carry it, so that change is refused.
   * Typed text may read as another block once saved, such as HTML made plain text.
   */
  | { type: "source"; text: string; name: string | null };

/** One block of what an edit puts in its place. Keys are positions in the start document. */
export type EditBlock =
  /** A start block that didn't change, copied byte for byte. */
  | { kind: "keep"; key: string }
  /** New content. The block it `continues` keeps its block ID. */
  | { kind: "new"; data: EditBlockData; continues: string | null; children: EditBlock[] }
  /**
   * A block the editor can't edit, as its exact text when it was read and the text in front of
   * its first line (indent, quote marks, a list marker).
   */
  | { kind: "exact"; text: string; front: string };

/** Under `parent`, the run `from` to `to` of its children in the start document becomes `blocks`. */
export type PageEdit = {
  /** The key of a list, list item, quote, callout or named block; null for the top level. */
  parent: string | null;
  /** `to` is excluded, so an empty run inserts. */
  from: number;
  to: number;
  blocks: EditBlock[];
};

/** Why an edit can't be saved. */
export type EditRefusalReason =
  /** The edit doesn't fit the start document, or contradicts itself or another edit. */
  | "malformed"
  /** It holds a block Core doesn't write yet. */
  | "cannot-write"
  /** Writing it would change text outside the edited places. */
  | "changes-other-text";

export type EditRefusal = {
  /** The edit's position in the save. */
  edit: number;
  reason: EditRefusalReason;
  message: string;
};

/** A stretch of the new document the editor takes from Core, as Core reads it now. */
export type RetakeStretch = {
  /** The parent's key in the new document, the same position the editor has; null for the top. */
  parent: string | null;
  /** The new document's children `from` to `to`, `to` excluded, replace the editor's `sent` children from `from`. */
  from: number;
  to: number;
  sent: number;
};

/** What a save merged, for the marks and toasts. */
export type MergeReport = {
  /** Whether the file had changed since the start text. */
  fromOutside: boolean;
  /**
   * Places where both versions stay: theirs as it is now, mine right after it. Top-level keys in
   * the merged text's document; `theirs` is empty when theirs is gone.
   */
  keptBoth: { theirs: string[]; mine: string[] }[];
  /** My blocks kept where their start block was deleted or changed past placing outside. */
  kept: string[];
  /** Blocks I deleted that stay because they were changed outside: theirs, by key. */
  keptAgainstDelete: string[];
  /**
   * Tables changed on both sides and merged row by row, by key in the merged text's document, with
   * what happened to their rows, the header being row 0. Only tables with such rows are listed.
   */
  tableRows: { table: string; rows: TableRowReport[] }[];
  /** Stray empty cells left out of the tables the save rewrote, for the toast. */
  strayCellsDropped: number;
  /**
   * Number of earlier pairs Core couldn't locate. Present only for requests with `keptBefore`.
   * Located pairs appear in `keptBoth` and `tableRows`. If Core finds the other version but the
   * user has changed or deleted theirs, Core leaves the pair out of both the report and the count.
   */
  keptBeforeUnplaced?: number;
  /**
   * Number of pairs this save kept but couldn't reliably locate in the merged text. The editor
   * includes them in the message without marking either version. Omitted when zero.
   */
  keptBothUnmarked?: number;
};

/**
 * Pairs the editor hasn't shown yet, with keys from `revision`. Core follows them through the
 * next save only if the file still matches that revision and the text of each version survives
 * unchanged.
 */
export type KeptBefore = {
  revision: string;
  keptBoth: MergeReport["keptBoth"];
  tableRows: MergeReport["tableRows"];
};

/**
 * The API checks these limits. Literal types keep Web and the API in sync
 * without adding runtime code to this file.
 */
export type KeptBeforeLimits = {
  /** Pairs in `keptBoth`, and tables in `tableRows`. */
  pairs: 100;
  /** Keys on one side of a pair, and rows reported for one table. */
  keys: 100;
  /** The length of a key. */
  keyLength: 64;
};

/** What a row-by-row table merge did to one row of the merged table, the header being row 0. */
export type TableRowReport =
  /** The same words changed on both sides: theirs is row `theirs`, mine is row `mine`. */
  | { kind: "kept-both"; theirs: number; mine: number }
  /** A row I changed that's gone elsewhere, back where it was. */
  | { kind: "kept"; row: number }
  /** A row I deleted that changed elsewhere: theirs stays. */
  | { kind: "kept-against-delete"; row: number };

/** UTF-16 offsets `from` to `to` (end exclusive) of a text become `text`. */
export type TextChange = { from: number; to: number; text: string };

/** New title and current page path for `POST /v1/nests/:nestId/items/title`. */
export type PageTitleBody = {
  /** Path to the page's folder before the save. */
  path: string;
  /** The optional reading that came with `path`. */
  seen?: string;
  title: string;
};

/** Result of saving the title. Use `changeId` to undo the title edit and any move together. */
export type PageTitleAnswer = {
  /** Path to the page's folder after the save. */
  path: string;
  /** Whether the folder was renamed. */
  moved: boolean;
  changeId: string;
};

/**
 * Each step has its own change ID. Paths are relative to their Nest roots.
 * For moves between Nests, the step records both Nests' IDs and names. A block move stays in one
 * Nest.
 */
export type UndoStep =
  | {
      action: "move";
      id: string;
      from: string;
      to: string;
      fromNestId?: string | undefined;
      toNestId?: string | undefined;
      fromNestName?: string | undefined;
      toNestName?: string | undefined;
    }
  | { action: "trash"; id: string; path: string; nestId?: string | undefined }
  | { action: "restore"; id: string; path: string; nestId?: string | undefined }
  | { action: "retitle"; id: string; path: string }
  /**
   * `blocks` says what happened to the blocks in `path`. `kept` lists the pages Core didn't
   * take them out of, because it couldn't or because `blocks` is `unconfirmed`.
   */
  | { action: "move-blocks"; id: string; path: string; blocks: MovedBlocks; kept: string[] };

/**
 * - `restored`: the blocks are back.
 * - `removed`: redoing a move took them out, because their new page comes back from the trash.
 * - `unconfirmed`: the undo stopped, and the page was edited before it was finished. The blocks may
 *   not be back.
 */
export type MovedBlocks = "restored" | "removed" | "unconfirmed";

/** What an undo did: the undo's own ID, to undo it by, and each action it ran, in order. */
export type UndoResult = {
  id: string;
  /** ID of the original change. */
  undid: string;
  steps: UndoStep[];
};

/**
 * Send `changeId` to `POST /v1/nests/:nestId/undos` to reverse that change. Supply a UUIDv7 as `id`
 * to look up the result even if the first response is lost. Reuse that ID for the same request so
 * the API can recognize duplicates.
 */
export type UndoBody = { changeId: string; id?: string };

/** The API returns the client’s undo ID or creates one if the client omitted it. */
export type UndoStarted = { id: string };

/**
 * `not-checked` means the app couldn’t tell whether files changed. `item-gone` means the item is
 * absent from both the Nest and its trash. `restored` and `deleted` describe how an item left the
 * trash. `earlier-undo` means an interrupted undo has to be finished first.
 */
export type UndoCause =
  | "folder-missing"
  | "name-taken"
  | "not-checked"
  | "item-gone"
  | "restored"
  | "deleted"
  | "earlier-undo";

/** The item’s path in the Nest or confirmation that it’s in the trash. */
export type UndoItemPlace = { in: "nest"; path: string } | { in: "trash" };

/**
 * `item` gives the main item’s location, or `null` if unknown, as after a move between Nests. `leftover` is the path of an
 * incomplete copy. For Replace, `replaced` gives the other item’s location, or `null` if unknown.
 */
export type UndoPlaces = {
  item: UndoItemPlace | null;
  leftover?: string;
  replaced?: UndoItemPlace | null;
};

/** The status and result of `GET /v1/nests/:nestId/undos/:id`. */
export type UndoAnswer =
  /**
   * `moveId` matches the ID in the unfinished moves list. It's `null` while the undo waits, runs
   * checks, or performs another action.
   */
  | { id: string; state: "running"; moveId: string | null }
  /**
   * The `nido-move-count` header gives the count at completion. Responses read from disk omit it
   * because the record doesn't store that count.
   */
  | ({ state: "complete" } & UndoResult)
  | {
      id: string;
      state: "failed";
      /**
       * The error code and message from Core. An unexpected error returns only `internal-error`.
       */
      error: {
        code: string;
        message?: string;
        cause?: UndoCause;
        /**
         * For `earlier-undo` when that undo's file can't be read: the file to delete, relative to
         * the Nest that holds it.
         */
        damagedFile?: string;
      };
      /** For `incomplete` only, the locations found just after the undo stopped. */
      places?: UndoPlaces;
      /**
       * Only `incomplete` includes completed steps. The list is empty if the first move stopped
       * partway, and omitted if the undo's journal can't be read.
       */
      steps?: UndoStep[];
    };

/** `POST /v1/nests/:nestId/items/document/edits`: a save of a Page's edits. */
export type PageSaveBody = {
  /** Where the Page was. A Page that isn't there any more is found by `id`. */
  path: string;
  /** The Page's ID, from its frontmatter or Nido's records. */
  id: string;
  /** The revision the edits were made against: the Page document's `revision`. */
  revision: string;
  /** The file's text at that revision, sent once the answer asks for it. */
  startText?: string;
  /** Whether the file started with a BOM at that revision; sent with `startText`. */
  startBom?: boolean;
  edits: PageEdit[];
  /** Save a read-only file too. It stays read-only. */
  saveAnyway?: boolean;
  /** Pairs from earlier saves that the editor hasn't shown yet. */
  keptBefore?: KeptBefore;
};

/** The answer to a save. Each status but `saved` writes nothing. */
export type PageSaveAnswer =
  | {
      status: "saved";
      /** Where the Page is now, which a rename or a move may have changed. */
      nestId: string;
      path: string;
      /** The file's new revision. */
      revision: string;
      /** The start text, sent or at `revision` before, becomes the file's new text with this. */
      change: TextChange;
      retake: RetakeStretch[];
      report: MergeReport;
      /**
       * After a merge, `own` describes the starting text with only the editor’s edits applied.
       * Its revision includes the original byte order mark. The editor uses this version for
       * queued edits until it reads the merged file. The document is needed only when Core
       * parses some blocks differently. Older servers omit `own`.
       */
      own?: {
        revision: string;
        change: TextChange;
        retake: RetakeStretch[];
        document?: PageDocument;
      };
    }
  /** The file changed since the start revision: send the same save again with the start text. */
  | { status: "send-start-text" }
  /** The start text sent doesn't give the start revision, so it can't be merged from. */
  | { status: "start-text-mismatch" }
  /** The file kept changing between reading and writing it: try again. */
  | { status: "changed-again" }
  /** Each edit that can't be saved is named; send the others again without them. */
  | { status: "refused"; refused: EditRefusal[] }
  /** The file is marked read-only; `saveAnyway` saves it all the same. */
  | { status: "read-only" }
  /** The system refused the write. */
  | { status: "not-permitted" }
  /** No file has the Page's ID, at its path or anywhere else. */
  | { status: "not-found" };

/** Consecutive children of `parent`, starting at `from` and ending just before `to`. */
export type BlockRun = {
  /** Parent block key, or null for top-level blocks. */
  parent: string | null;
  from: number;
  to: number;
};

/** Use `each` for one page per block or `one` for a single page containing all the blocks. */
export type NewPagesChoice = "each" | "one";

/**
 * `POST /v1/nests/:nestId/items/document/move-blocks`: move blocks to the end of another page, or
 * into a folder as new pages.
 */
export type MoveBlocksBody = {
  /** Source page path. Pass the reading that came with it as `seen`. */
  path: string;
  seen?: string;
  /** Source revision used to select the blocks. */
  revision: string;
  blocks: BlockRun;
  /** Destination path in the same Nest. Pass its reading as `targetSeen` if available. */
  target: string;
  targetSeen?: string;
  /**
   * Set this to create pages in the target folder. Omit it to append the blocks to an existing
   * page.
   */
  newPages?: NewPagesChoice;
};

/** Why Core couldn't save the page. */
export type PageWriteRefusal = "changed-again" | "read-only" | "not-permitted";

/** A page where Core couldn't update links to the moved blocks. */
export type SkippedLinkPage = {
  path: string;
  reason: PageWriteRefusal | "git-repository" | "unreadable";
};

/** Page path and file revision after the move. */
export type WrittenPage = { path: string; revision: string };

/** Only `moved` and `in-both` mean Core wrote to the destination. */
export type MoveBlocksAnswer =
  | {
      status: "moved";
      /**
       * Pass this ID to undo the move. If the record couldn't be saved, the move succeeds but the
       * ID is null.
       */
      changeId: string | null;
      source: WrittenPage;
      /** The existing destination page or the new pages in block order. */
      targets: WrittenPage[];
      /** Number of links updated in other pages and the pages skipped. */
      links: { updated: number; skipped: SkippedLinkPage[] };
    }
  /**
   * Core saved the destination but couldn't remove the source blocks. They changed during the move
   * or the source page couldn't be saved.
   */
  | { status: "in-both"; reason: "changed" | "failed" | PageWriteRefusal; targets: WrittenPage[] }
  /** The source revision changed before the move began. Nothing was written. */
  | { status: "source-changed" }
  | { status: "no-such-blocks" }
  /**
   * Core writes nothing if it can't safely remove the selection. For example, an item ID could
   * attach to the list instead, or the selection could consist entirely of definitions the source
   * still needs.
   */
  | { status: "cant-remove" }
  | { status: "same-page" }
  /** Appending the blocks would change how the destination's Markdown is parsed. */
  | { status: "cant-add" }
  | { status: PageWriteRefusal; page: "source" | "target" };

/**
 * `POST /v1/nests/:nestId/items/document/restore`: put a deleted Page back, as the editor loaded it
 * and with the edits made since.
 */
export type PageRestoreBody = {
  /** Where the Page was. */
  path: string;
  /** The optional reading that came with `path`. */
  seen?: string;
  /** The Page's ID. */
  id: string;
  /** The file's text as the editor loaded it, without a BOM. */
  startText: string;
  /** Whether the file started with a BOM. */
  startBom: boolean;
  /** The edits made since, against `startText`. */
  edits: PageEdit[];
};

/**
 * The answer to a restore. A Page that's back already, at its place or anywhere else by its ID,
 * gets a save instead, which merges, and that save's answer.
 */
export type PageRestoreAnswer =
  | {
      status: "restored";
      nestId: string;
      /** Where the Page is now: its old path, or "<name> (restored)" beside it. */
      path: string;
      /** Whether something else had the old path, so the Page came back beside it. */
      beside: boolean;
      revision: string;
      /** `startText` becomes the file's text with this. */
      change: TextChange;
      retake: RetakeStretch[];
    }
  /** Something else has the Page's name and every "(restored)" name beside it tried. */
  | { status: "names-taken" }
  | Extract<PageSaveAnswer, { status: "saved" }>
  | (Exclude<PageSaveAnswer, { status: "saved" | "not-found" }> & {
      /**
       * Set when the Page came back from the trash but the edits weren't saved on top: where it
       * is now, and whether something else had its old path. The edits are still to save.
       */
      restored?: { path: string; beside: boolean };
    });

/** What a list's "New" action makes: a Page, a Collection, a folder, an empty file or a Project. */
export type NewItemKind = "page" | "collection" | "folder" | "file" | "project";

/** The template a new Project starts from. Matches `ProjectSubtype`, which this file can't import. */
export type NewProjectTemplate = "general" | "software" | "research" | "lightweight";

/**
 * `invalid-name`: empty, `.` or `..`, too long, or holding a `/`, a `\` or a NUL;
 * `name-taken`: something in the folder already has the name;
 * `folder-not-found`: the folder isn't there, or isn't a folder.
 */
export type CreateItemErrorCode =
  "invalid-name" | "name-taken" | "folder-not-found" | "not-permitted" | "failed";

/** What already has a new item's name: a file, a folder, or a folder that's a Page or a Project. */
export type CreateItemExisting = "file" | "folder" | "page" | "project";

export type NewItem = {
  kind: NewItemKind;
  /** The Nest path of the folder it goes in; `.` for the Nest's top. */
  folder: string;
  /**
   * Item name. For pages, Collections, and projects, use it as the title and derive the folder name from it. The
   * default title of a page or Collection is “Untitled”.
   */
  name?: string;
  /** A Project's template; `general` when none is given. Only with `kind: "project"`. */
  template?: NewProjectTemplate;
};

/** Each device represents one browser session. */
export type Device = {
  id: string;
  /** Display name derived from the user agent. */
  browser: string;
  /** Milliseconds since the Unix epoch. */
  lastUsedAt: number;
  /** True only for the session that requested the list. */
  current: boolean;
};
export type DeviceList = { devices: Device[] };

/** An app that uses Nido through MCP. */
export type ConnectedApp = {
  id: string;
  /** The name the app sends. Nothing proves that it's true. */
  name: string;
  /** A local app starts `nido mcp` on this computer, so it comes back after it's removed. */
  runsIn: "local" | "signed-in";
  /** Milliseconds since the Unix epoch. */
  connectedAt: number;
  /** Null until the app's first call. */
  lastUsedAt: number | null;
  /** An `asking` app can only read until someone allows changes. */
  changes: "off" | "asking" | "allowed";
};
export type ConnectedAppList = { apps: ConnectedApp[] };

/** What the page behind an app's link shows. The app is null if the code finds no request. */
export type AppRequest =
  | { status: "waiting" | "allowed" | "denied"; app: string }
  | { status: "expired"; app: string | null };

/** Using either the code or the link invalidates both. */
export type NewDeviceCode = {
  id: string;
  code: string;
  /** Null on loopback because the QR code would point to the phone itself. */
  link: string | null;
  expiresInMs: number;
};

export type DeviceCodeStatus =
  | {
      status: "waiting";
      /** False after 20 wrong guesses. Any link already shown still works. */
      codeWorks: boolean;
    }
  | { status: "ended" }
  | { status: "used"; browser: string };
