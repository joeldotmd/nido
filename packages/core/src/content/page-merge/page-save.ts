/**
 * A file that changed since the start revision needs the start text, and merges. Text in, text
 * out: `savePageFile` reads and writes the file.
 */

import type { KeptBefore, PageEdit, TextChange } from "../content-contract.js";
import type { EditRefusal, RetakeStretch } from "../page-edit/apply-page-edits.js";
import { readDocument } from "../page-edit/start-document.js";
import { textRevision } from "../page-edit/text-revision.js";
import { carryKeptBefore, pairsIn } from "./kept-before.js";
import {
  mergePageEdits,
  type MergePageEditsOptions,
  type MergeReport,
} from "./merge-page-edits.js";

/** A Page file as read: its text without a BOM, and whether it starts with one. */
export type PageSaveFile = { text: string; bom: boolean };

export type PageSaveRequest = {
  /** The revision the edits were made against: the Page document's `revision`. */
  revision: string;
  /** The file's text at that revision, sent once Core asks for it. */
  startText?: string;
  /** Whether the file started with a BOM at that revision. */
  startBom?: boolean;
  edits: PageEdit[];
  /** Pairs from earlier saves still waiting for review in the editor. */
  keptBefore?: KeptBefore;
};

export type PageTextOutcome =
  | {
      status: "saved";
      text: string;
      /** The start text becomes `text` with this. */
      change: TextChange;
      retake: RetakeStretch[];
      report: MergeReport;
      /**
       * After a merge, preserve the editor’s version separately from the file written to disk.
       * The revision uses the starting text’s byte order mark. `retake` identifies the ranges
       * where Core parsed the editor’s changes differently.
       */
      own?: {
        revision: string;
        change: TextChange;
        text: string;
        bom: boolean;
        retake: RetakeStretch[];
      };
    }
  /** The file changed since the start revision: send the same save again with the start text. */
  | { status: "send-start-text" }
  /** The start text sent doesn't give the start revision, so it can't be merged from. */
  | { status: "start-text-mismatch" }
  /** Nothing is written; each edit that can't be saved is named. */
  | { status: "refused"; refused: EditRefusal[] };

/** The text to write for a save, from the file as it is now. */
export function savePageText(
  file: PageSaveFile,
  request: PageSaveRequest,
  options: MergePageEditsOptions,
): PageTextOutcome {
  const unchanged = textRevision(file.text, file.bom) === request.revision;
  if (!unchanged && request.startText === undefined) return { status: "send-start-text" };
  const startText = unchanged ? file.text : request.startText!;
  if (!unchanged && textRevision(startText, request.startBom ?? false) !== request.revision) {
    return { status: "start-text-mismatch" };
  }
  const result = mergePageEdits(startText, file.text, request.edits, options);
  if (!result.ok) return { status: "refused", refused: result.refused };
  const { text, retake, own } = result;
  let { report } = result;
  if (request.keptBefore !== undefined) {
    report = withKeptBefore(report, request.keptBefore, file, text, result.written, options);
  }
  const saved: Extract<PageTextOutcome, { status: "saved" }> = {
    status: "saved",
    text,
    change: textChange(startText, text),
    retake,
    report,
  };
  if (own === undefined) return saved;
  const startBom = unchanged ? file.bom : (request.startBom ?? false);
  return {
    ...saved,
    own: {
      revision: textRevision(own.text, startBom),
      change: textChange(startText, own.text),
      text: own.text,
      bom: startBom,
      retake: own.retake,
    },
  };
}

/**
 * List earlier pairs before this save's own pairs. If the file changed again, the earlier keys
 * refer to a different revision, so count all those pairs as unplaced.
 */
function withKeptBefore(
  report: MergeReport,
  before: KeptBefore,
  file: PageSaveFile,
  text: string,
  written: Parameters<typeof carryKeptBefore>[3],
  options: MergePageEditsOptions,
): MergeReport {
  if (textRevision(file.text, file.bom) !== before.revision) {
    return { ...report, keptBeforeUnplaced: pairsIn(before) };
  }
  const carried = carryKeptBefore(
    before,
    readDocument(file.text, options.parser),
    readDocument(text, options.parser),
    written,
  );
  return {
    ...report,
    keptBoth: [...carried.keptBoth, ...report.keptBoth],
    tableRows: [...carried.tableRows, ...report.tableRows],
    keptBeforeUnplaced: carried.unplaced,
  };
}

/** The one stretch of `before` that `after` replaces: what's between their common start and end. */
export function textChange(before: string, after: string): TextChange {
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  let end = 0;
  while (
    end < most - start &&
    before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)
  ) {
    end++;
  }
  return { from: start, to: before.length - end, text: after.slice(start, after.length - end) };
}
