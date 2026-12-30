// Browser-safe: every client uses these words to review links for moves and copies. The Web imports
// it through `@nido/core/move-review`. Keep it free of imports but type-only contract files, so it
// never pulls in code that touches files.

import type { ItemKind } from "./content-contract.js";

/**
 * Set when an edit does more than follow the move: a bare name or a relative path that only a full
 * path keeps on its item, or a broken full path given the new place, which still reaches nothing.
 */
export type LinkEditNote = "made-full-path" | "still-broken";

/** Why a link that works now will break after a move or copy. */
export type BreakingLinkReason =
  /** Its item and the file holding it end up in different Nests, and no link crosses Nests. */
  | "another-nest"
  /** No path written in the link's style, nor a full path, reaches the item from there. */
  | "no-path"
  /** Its file is left as written: by `leaveLinks`, or under one of `leaveLinksIn`. */
  | "left"
  /**
   * A link outside the copy now matches both the original and the copy.
   * No path can point it to the original alone.
   */
  | "matches-copy";

export type SkippedLinkFileReason =
  | "git-repository"
  /** Only in a move saved before Nido wrote the sync tool's files. Nothing gives it now. */
  | "syncthing"
  | "unwritable"
  | "not-utf8"
  | "unreadable"
  /** Read again with the edits, the file didn't give exactly the planned links. */
  | "check-failed"
  /** It changed while its links were being updated. */
  | "changed";

/** The fields the review reads from a `ContentTransferPlan` for a move or copy. */
export type MoveReviewPlan = {
  /** Count edits by file location. Originals and other existing files count as "staying". */
  operation?: "move" | "copy";
  snapshot: { kind: "file" | "directory" } | null;
  links?: {
    files: {
      path: string;
      /** Where the file is edited: for a copy, a copied file's place in the copy. */
      editPath?: string;
      movesWithSource: boolean;
      edits: { line: number; before: string; after: string }[];
    }[];
    breaking: {
      path: string;
      /** For a copy: a copied file's place in the copy. */
      copyPath?: string;
      line: number;
      link: string;
      reason: BreakingLinkReason;
    }[];
    skipped: {
      path: string;
      /** For a copy: a copied file's place in the copy. */
      copyPath?: string;
      links: number | null;
      reason: SkippedLinkFileReason;
      /** True when the path names a folder we couldn't read. */
      folder?: boolean;
    }[];
  } | null;
};

/** The fields the review reads from a `TransferLinkResult` after a move or copy. */
export type MoveReviewLinkResult = {
  edited: { links: number }[];
  skipped: { editPath: string; links: number | null; reason: SkippedLinkFileReason }[];
};

/**
 * One file a move or copy will edit. Paths start at the Nest's top. Show a moved file at its
 * original path and a copied file at its new path, since its original may get edits of its own.
 */
export type MoveReviewFile = {
  path: string;
  /**
   * "moves with the folder" or "the file that moves" when the file is part of what moves; for a
   * copy, "the copy".
   */
  moves: string | null;
  /** "3 links". */
  links: string;
  edits: { line: number; before: string; after: string }[];
};

/** A link that will break (with its line) or a skipped file or folder, and why. */
export type MoveReviewUnfixed = {
  path: string;
  line: number | null;
  link: string | null;
  reason: string;
};

export type MoveReview = {
  /** "12 to update in 4 files: 3 moving, 1 staying", "2 to update in 1 file: 1 copied", or "None to update". */
  links: string;
  files: MoveReviewFile[];
  unfixed: MoveReviewUnfixed[];
};

/** The labels the review's parts show under. */
export const MOVE_REVIEW_LABELS = {
  links: "Links",
  filesToEdit: "Files to edit",
} as const;

export const BREAKING_LINK_REASONS: Record<BreakingLinkReason, string> = {
  "another-nest": "Links can't cross Nests",
  "no-path": "No path to the item",
  left: "You chose not to update links",
  "matches-copy": "Also matches the copy",
};

/**
 * `nido links --broken` also uses these reasons for files it couldn't check.
 * `skippedFile` gives unreadable folders their own message and names the operation if a file changed.
 */
export const SKIPPED_LINK_FILE_REASONS: Record<SkippedLinkFileReason, string> = {
  "git-repository": "In a Git repository",
  syncthing: "Used by Syncthing",
  unwritable: "Unable to save changes",
  "not-utf8": "Unsupported text encoding",
  unreadable: "Unable to read file",
  "check-failed": "Unable to update links safely",
  changed: "Changed during the move",
};

/** A count with thousands separators: "1,200". */
const count = (value: number) => value.toLocaleString("en");

/** A count and its noun: "1 file", "3 files". */
export const plural = (value: number, one: string, many = `${one}s`) =>
  `${count(value)} ${value === 1 ? one : many}`;

/** Show links that will break first, then files not updated. Omit empty groups. */
export function unfixedGroups(
  unfixed: MoveReviewUnfixed[],
): { heading: string; entries: MoveReviewUnfixed[] }[] {
  const breaking = unfixed.filter((entry) => entry.link !== null);
  const files = unfixed.filter((entry) => entry.link === null);
  return [
    { heading: `Links that will break: ${count(breaking.length)}`, entries: breaking },
    { heading: `Files not updated: ${count(files.length)}`, entries: files },
  ].filter((group) => group.entries.length > 0);
}

function linksLine(files: NonNullable<MoveReviewPlan["links"]>["files"], copy: boolean): string {
  const edits = files.reduce((sum, file) => sum + file.edits.length, 0);
  if (edits === 0) return "None to update";
  const moving = files.filter((file) => file.movesWithSource).length;
  const staying = files.length - moving;
  const parts: [number, string][] = [
    [moving, copy ? "copied" : "moving"],
    [staying, "staying"],
  ];
  const where = parts
    .filter(([files]) => files > 0)
    .map(([files, label]) => `${count(files)} ${label}`)
    .join(", ");
  return `${count(edits)} to update in ${plural(files.length, "file")}: ${where}`;
}

function skippedFile(
  path: string,
  file: { links: number | null; reason: SkippedLinkFileReason; folder?: boolean },
  copy: boolean,
) {
  let reason = SKIPPED_LINK_FILE_REASONS[file.reason];
  if (file.folder && file.reason === "unreadable") reason = "Unable to read folder";
  if (copy && file.reason === "changed") reason = "Changed during the copy";
  const links = file.links === null ? "" : ` (${plural(file.links, "link")})`;
  return { path, line: null, link: null, reason: reason + links };
}

/**
 * The link preview every client shows for a move or copy. It lists the link counts and edits
 * by file, then links that will break and files it has to leave alone. Paths start at the
 * Nest's top. The preview includes no Home names or hashes.
 */
export function moveReview(plan: MoveReviewPlan): MoveReview {
  const links = plan.links ?? { files: [], breaking: [], skipped: [] };
  const copy = plan.operation === "copy";
  const folder = plan.snapshot?.kind === "directory";
  const moves = copy ? "the copy" : folder ? "moves with the folder" : "the file that moves";
  // A copied file is shown at its place in the copy, since its original may get edits of its own.
  const shown = (file: (typeof links.files)[number]) =>
    copy && file.movesWithSource ? (file.editPath ?? file.path) : file.path;
  return {
    links: linksLine(links.files, copy),
    files: links.files.map((file) => ({
      path: shown(file),
      moves: file.movesWithSource ? moves : null,
      links: plural(file.edits.length, "link"),
      edits: file.edits.map(({ line, before, after }) => ({ line, before, after })),
    })),
    unfixed: [
      ...links.breaking.map((link) => ({
        path: link.copyPath ?? link.path,
        line: link.line,
        link: link.link,
        reason: BREAKING_LINK_REASONS[link.reason],
      })),
      ...links.skipped.map((file) => skippedFile(file.copyPath ?? file.path, file, copy)),
    ],
  };
}

/**
 * Summarize link updates after a move or copy and list skipped files at their final paths.
 * Use the operation to say whether a file changed during the move or the copy. Return null if no files were edited or skipped.
 */
export function moveLinkResultReview(
  result: MoveReviewLinkResult,
  operation: "move" | "copy",
): { links: string; unfixed: MoveReviewUnfixed[] } | null {
  if (result.edited.length === 0 && result.skipped.length === 0) return null;
  const updated = result.edited.reduce((sum, file) => sum + file.links, 0);
  return {
    links:
      updated === 0
        ? "None updated"
        : `${count(updated)} updated in ${plural(result.edited.length, "file")}`,
    unfixed: result.skipped.map((file) => skippedFile(file.editPath, file, operation === "copy")),
  };
}

/** A file in a preview's answer: its edits load on their own, when it's opened. */
export type MovePreviewFile = Omit<MoveReviewFile, "edits">;

/** Something that stops a move, from Core's plan. `path` is from the Nest's top. */
export type MovePreviewConflict = {
  /** The check that failed, when the move stopped after review. */
  reason?: string;
  code: string;
  message: string;
  path: string;
  /**
   * For `target-protected`, when Core can name it: the `.nido` or `.git` in the target as written,
   * and whether it's the item's own new name (`ownName`) or a folder it would go into.
   */
  protectedName?: { name: string; ownName: boolean };
};

/**
 * A move's preview, as the API answers it. `from` and `to` are from the Nest's top; once the plan
 * is made, `to` is the place Keep both chose. A preview is `planning` until Core's plan is made,
 * then `ready` with its review or `blocked` with what stops it. `failed` means the plan itself
 * threw, which a conflict doesn't. Once it's run it's `running`, then `complete` with what it did
 * to links, or `interrupted`: undone when it stopped while copying, or left to finish. A run
 * blocked by a change since the preview is `blocked` again, with what changed, and one that threw
 * is `failed`. `replaced` is the trash entry of the item a Replace moved out of `to`, while it's
 * still in the trash.
 */
export type MovePreview = { id: string; from: string; to: string } & (
  | { state: "planning" }
  | {
      state: "ready";
      review: Omit<MoveReview, "files"> & { files: MovePreviewFile[] };
    }
  | { state: "blocked"; conflicts: MovePreviewConflict[]; replaced?: MoveReplaced }
  | { state: "failed"; error: { code: string; message?: string } }
  /** `progress` is null until the move's record is written, and once it's gone. */
  | { state: "running"; progress: TransferProgressReport | null }
  | { state: "complete"; links: ReturnType<typeof moveLinkResultReview>; replaced?: MoveReplaced }
  | {
      state: "interrupted";
      recovery: "rolled-back" | "required";
      message: string;
      replaced?: MoveReplaced;
    }
);

/**
 * The item a Replace moved to trash: its trash entry's ID, and its name, kind and the path it had,
 * from the Nest's top.
 */
export type MoveReplaced = { id: string; name: string; kind: ItemKind; path: string };

/** One file's link edits in a ready preview. */
export type MovePreviewEdits = { path: string; edits: MoveReviewFile["edits"] };

/** The steps of a move or copy, in order. A copy skips removing. */
export type TransferStage =
  "copying" | "verifying" | "removing-source" | "updating-links" | "finalizing";

/** Where a move or copy is: its step, and the counts each step works through. */
export type TransferProgressReport = {
  stage: TransferStage;
  /** The files and folders it copies, then, for a move, removes from where they were. */
  entries: { total: number; copied: number; removed: number };
  /** The files whose links a move or copy updates, and how many it's done. */
  linkFiles: { total: number; done: number };
};

/** A transfer that stopped before it finished, as `recoverContentTransfer` would take it up. */
export type UnfinishedTransfer = {
  id: string;
  operation: "move" | "copy";
  /** A path from the top of the source's Nest, or a name when it came from outside every Nest. */
  sourcePath: string;
  /** A path from the top of the Nest that holds the transfer. */
  targetPath: string;
  startedAt: string;
  /** Recovery undoes a copy that stopped partway, and finishes a transfer verified after it. */
  recovery: "roll-back" | "finish";
  /** A process is still running it, so it isn't recovered. */
  running: boolean;
};

/** A transfer record that couldn't be read, where it is, and why. Recovering it needs a person. */
export type UnreadableTransfer = {
  id: string;
  path: string;
  message: string;
  /**
   * Why the record can’t be used, if known. `incomplete` means it’s empty or appears to end in the
   * middle of a JSON value.
   */
  reason?: "incomplete" | "invalid" | "not-allowed" | "other-transfer";
};

/**
 * A Nest's unfinished moves and copies, as the API answers them. One the API is finishing is
 * `running`. A running one carries its `progress`, null once its record is gone. `error` says why
 * the API's last try to finish one didn't, while it's still unfinished.
 */
export type UnfinishedTransfers = {
  transfers: (UnfinishedTransfer & {
    progress?: TransferProgressReport | null;
    /**
     * When available, `systemCode` identifies the file system error that stopped recovery, such as
     * `ENOSPC`.
     */
    error?: { code: string; message?: string; systemCode?: string };
  })[];
  unreadable: UnreadableTransfer[];
  /**
   * Transfers this API rolled back within the last hour that kept copied files because their
   * originals changed or are gone. Omitted if there are none. Paths start at the top of the Nest.
   */
  kept?: { id: string; paths: string[] }[];
};
