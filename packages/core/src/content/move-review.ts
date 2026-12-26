// Browser-safe: a move's review, the words every client shows for a move's links. The Web imports
// it through `@nido/core/move-review`. Keep it free of imports but type-only contract files, so it
// never pulls in code that touches files.

import type { ItemKind } from "./content-contract.js";

/**
 * Set when an edit does more than follow the move: a bare name or a relative path that only a full
 * path keeps on its item, or a broken full path given the new place, which still reaches nothing.
 */
export type LinkEditNote = "made-full-path" | "still-broken";

/** Why a link that reaches its item now won't after the move. */
export type BreakingLinkReason =
  /** Its item and the file holding it end up in different Nests, and no link crosses Nests. */
  | "another-nest"
  /** No path written in the link's style, nor a full path, reaches the item from there. */
  | "no-path"
  /** Its file is left as written: by `leaveLinks`, or under one of `leaveLinksIn`. */
  | "left"
  /** Outside a copy: once the copy is there, it matches the copy too, or the copy instead. */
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

/** The parts of a move's plan the review reads. A `ContentTransferPlan` is one. */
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
      edits: { line: number; before: string; after: string; note: LinkEditNote | null }[];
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
    }[];
  } | null;
};

/** The parts of a finished move's link result the review reads. A `TransferLinkResult` is one. */
export type MoveReviewLinkResult = {
  edited: { links: number }[];
  skipped: { editPath: string; links: number | null; reason: SkippedLinkFileReason }[];
};

/**
 * One file a move will edit. Paths are from the Nest's top, before the move; a copied file's is
 * its place in the copy, since its original may get edits of its own.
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

/** One thing the edits won't fix: a link (with its line) or a whole file, and why. */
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
  "another-nest": "will break: it would have to reach into another Nest",
  "no-path": "will break: no path reaches its item from the new place",
  left: "will break: you chose to leave its file as written",
  "matches-copy": "will break: once the copy is there, it matches the copy too",
};

export const LINK_EDIT_NOTES: Record<LinkEditNote, string> = {
  "made-full-path": "becomes a full path: written as before, it would reach another item or none",
  "still-broken": "still broken: it reaches nothing now, and won't at the new path either",
};

export const SKIPPED_LINK_FILE_REASONS: Record<SkippedLinkFileReason, string> = {
  "git-repository": "it's in a Git repository inside the Nest",
  syncthing: "it's in Syncthing's files",
  unwritable: "Nido can't write to it",
  "not-utf8": "it isn't UTF-8 text",
  unreadable: "Nido can't read it",
  "check-failed": "read again with the edits, it didn't give the planned links",
  changed: "file changed while its links were being updated",
};

/** A count with thousands separators: "1,200". */
const count = (value: number) => value.toLocaleString("en");

/** A count and its noun: "1 file", "3 files". */
export const plural = (value: number, one: string, many = `${one}s`) =>
  `${count(value)} ${value === 1 ? one : many}`;

/** "Won't be fixed: 3". */
export const unfixedHeading = (unfixed: number) => `Won't be fixed: ${count(unfixed)}`;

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

function skippedFile(path: string, file: { links: number | null; reason: SkippedLinkFileReason }) {
  const left = file.links === null ? "" : `${plural(file.links, "link")} left as written: `;
  return {
    path,
    line: null,
    link: null,
    reason: `${left}${SKIPPED_LINK_FILE_REASONS[file.reason]}`,
  };
}

/**
 * What a move will do to links, in the words every client shows: the Links line, the files it will
 * edit with each edit, then what it won't fix (links that will break, edits with a note, files it
 * has to leave). Paths are from the Nest's top; nothing in it names a Home or a hash.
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
      ...links.files.flatMap((file) =>
        file.edits.flatMap((edit) =>
          edit.note === null
            ? []
            : [
                {
                  path: shown(file),
                  line: edit.line,
                  link: edit.before,
                  reason: LINK_EDIT_NOTES[edit.note],
                },
              ],
        ),
      ),
      ...links.skipped.map((file) => skippedFile(file.copyPath ?? file.path, file)),
    ],
  };
}

/**
 * What a finished move did to links: "3 updated in 2 files" or "None updated", and the files it had
 * to leave, by their place after the move. Null when it touched no file.
 */
export function moveLinkResultReview(
  result: MoveReviewLinkResult,
): { links: string; unfixed: MoveReviewUnfixed[] } | null {
  if (result.edited.length === 0 && result.skipped.length === 0) return null;
  const updated = result.edited.reduce((sum, file) => sum + file.links, 0);
  return {
    links:
      updated === 0
        ? "None updated"
        : `${count(updated)} updated in ${plural(result.edited.length, "file")}`,
    unfixed: result.skipped.map((file) => skippedFile(file.editPath, file)),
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
export type UnreadableTransfer = { id: string; path: string; message: string };

/**
 * A Nest's unfinished moves and copies, as the API answers them. One the API is finishing is
 * `running`. A running one carries its `progress`, null once its record is gone. `error` says why
 * the API's last try to finish one didn't, while it's still unfinished.
 */
export type UnfinishedTransfers = {
  transfers: (UnfinishedTransfer & {
    progress?: TransferProgressReport | null;
    error?: { code: string; message?: string };
  })[];
  unreadable: UnreadableTransfer[];
};
