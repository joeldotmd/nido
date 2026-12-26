/**
 * Places my edits on the current text. Where nobody else changed a place, my edit applies as it
 * is. One block changed on both sides is merged word by word, a table row by row; if they clash,
 * both stay, mine right after theirs. Blocks next to each other that were all replaced outside are
 * never merged: each of mine stays right after the block that's surely its other version, or where
 * it was when that isn't sure. A block I changed that's gone outside stays where it was. A block I
 * deleted that changed outside stays, and is reported. When in doubt, keep both: never guess and
 * never drop an edit, mine or theirs. Reads and writes no file.
 */

import type { MergeReport, PageEdit } from "../content-contract.js";
import {
  applyPageEdits,
  type ApplyPageEditsOptions,
  type EditRefusal,
  type RetakeStretch,
  withoutFilledTableCells,
} from "../page-edit/apply-page-edits.js";
import { readDocument } from "../page-edit/start-document.js";
import type { TableRowReport } from "../tables/table-merge.js";
import { Placer, type Group, type Placed } from "./edit-placer.js";
import { KeepBoth, KeepBothError } from "./keep-both.js";
import { lineUpPage, type LineUpOptions } from "./line-up.js";
import { indexOf, MergePlaces, parentKeyOf } from "./merge-places.js";

export type { MergeReport } from "../content-contract.js";

export type PageMergeResult =
  | {
      ok: true;
      text: string;
      retake: RetakeStretch[];
      strayCellsDropped: number;
      report: MergeReport;
      /**
       * Present only when the file changed outside the editor. Includes the editor’s version
       * and the ranges where Core parsed its edits differently.
       */
      own?: { text: string; retake: RetakeStretch[] };
    }
  /** Nothing is written. Each edit that can't be saved is named by its position in the save. */
  | { ok: false; refused: EditRefusal[] };

export type MergePageEditsOptions = ApplyPageEditsOptions & LineUpOptions;

export function mergePageEdits(
  startText: string,
  currentText: string,
  edits: PageEdit[],
  options: MergePageEditsOptions,
): PageMergeResult {
  // My edits must save on the start text: a refusal there stands whatever the file is now.
  const mine = applyPageEdits(startText, edits, options);
  if (!mine.ok) return mine;
  const noReport: MergeReport = {
    fromOutside: startText !== currentText,
    keptBoth: [],
    kept: [],
    keptAgainstDelete: [],
    tableRows: [],
    strayCellsDropped: 0,
  };
  if (startText === currentText) {
    return { ...mine, report: { ...noReport, strayCellsDropped: mine.strayCellsDropped } };
  }

  const start = readDocument(startText, options.parser);
  const current = readDocument(currentText, options.parser);
  const places = new MergePlaces(start, current, lineUpPage(startText, currentText, options));
  const keeper = new KeepBoth(places, startText, options);
  const placer = new Placer(places, startText, currentText, options, keeper);

  const groups = groupsOf(withoutFilledTableCells(edits, start));
  const kept = new Set<Group>();
  for (;;) {
    let placed: (Placed & { group: Group })[];
    try {
      placed = groups.flatMap((group) =>
        kept.has(group) ? keeper.keepBoth(group) : placer.placeOrKeepBoth(group),
      );
    } catch (error) {
      if (error instanceof KeepBothError) return { ok: false, refused: refusalsOf([error.group]) };
      throw error;
    }
    const combined = combine(placed);
    const result = applyPageEdits(
      currentText,
      combined.map(({ edit }) => edit),
      options,
    );
    if (result.ok) {
      const theirsKept = groups
        .filter((group) => !kept.has(group))
        .flatMap((group) => placer.keptAgainstDelete.get(group) ?? []);
      const strayCellsDropped = result.strayCellsDropped;
      return {
        ...result,
        report: { ...noReport, ...reportOf(combined, theirsKept), strayCellsDropped },
        own: { text: mine.text, retake: mine.retake },
      };
    }
    // An edit that doesn't fit the text now keeps both instead; if that fails too, it's refused.
    const failing = new Set(result.refused.flatMap(({ edit }) => combined[edit]!.groups));
    const more = groups.filter((group) => failing.has(group) && !kept.has(group));
    if (more.length === 0) {
      return { ok: false, refused: refusalsOf(groups.filter((group) => failing.has(group))) };
    }
    for (const group of more) kept.add(group);
  }
}

/** Each edit in the groups, refused as one that can't be merged. */
function refusalsOf(groups: Group[]): EditRefusal[] {
  return groups
    .flatMap((group) => group.edits)
    .map(({ index }): EditRefusal => ({
      edit: index,
      reason: "changes-other-text",
      message: "It can't be merged with the change made elsewhere.",
    }));
}

function groupsOf(edits: PageEdit[]): Group[] {
  const byTop = new Map<string, Group>();
  const groups: Group[] = [];
  edits.forEach((edit, index) => {
    if (edit.parent === null) {
      groups.push({ edits: [{ index, edit }], top: null });
      return;
    }
    const top = edit.parent.split(".")[0]!;
    let group = byTop.get(top);
    if (group === undefined) {
      group = { edits: [], top };
      byTop.set(top, group);
      groups.push(group);
    }
    group.edits.push({ index, edit });
  });
  return groups;
}

/** How many blocks a placed edit writes. */
const writesOf = (placed: Placed): number => placed.writes ?? placed.edit.blocks.length;

type Combined = Placed & {
  groups: Group[];
  reports: (Placed["report"] & { offset: number })[];
  tables: { offset: number; rows: TableRowReport[] }[];
};

/**
 * Edits that touch under one parent are written as one. A save takes a run's neighbors as fixed,
 * so two inserts at one place would clash.
 */
function combine(placed: (Placed & { group: Group })[]): Combined[] {
  const ordered = [...placed].sort(
    (left, right) =>
      (left.edit.parent ?? "").localeCompare(right.edit.parent ?? "") ||
      left.edit.from - right.edit.from ||
      left.edit.to - right.edit.to,
  );
  const combined: Combined[] = [];
  for (const placed of ordered) {
    const { edit, report, group, rows } = placed;
    const last = combined[combined.length - 1];
    const touches =
      last !== undefined && last.edit.parent === edit.parent && last.edit.to >= edit.from;
    const offset = touches ? writesOf(last) : 0;
    const reports = report === undefined ? [] : [{ ...report, offset }];
    const writes = writesOf(placed);
    const tables = rows === undefined || rows.length === 0 ? [] : [{ offset, rows }];
    if (touches) {
      last.writes = offset + writes;
      last.edit = {
        ...last.edit,
        to: Math.max(last.edit.to, edit.to),
        blocks: [...last.edit.blocks, ...edit.blocks],
      };
      last.groups.push(group);
      last.reports.push(...reports);
      last.tables.push(...tables);
    } else combined.push({ edit, writes, groups: [group], reports, tables });
  }
  return combined;
}

/**
 * The report's keys are the merged text's. `theirsKept` comes in as current keys of blocks kept
 * against my delete.
 */
function reportOf(
  combined: Combined[],
  theirsKept: string[],
): Omit<MergeReport, "fromOutside" | "strayCellsDropped"> {
  const keptBoth: MergeReport["keptBoth"] = [];
  const kept: string[] = [];
  const tableRows: MergeReport["tableRows"] = [];
  /** Where a current block's index under `parent` lands once the edits before it are written. */
  const shifted = (parent: string | null, index: number, self?: Combined) =>
    index +
    combined
      .filter((other) => other !== self && other.edit.parent === parent && other.edit.to <= index)
      .reduce((sum, other) => sum + writesOf(other) - (other.edit.to - other.edit.from), 0);
  const keyIn = (parent: string | null, index: number): string =>
    parent === null ? `b${index}` : `${resultKey(parent)}.${index}`;
  const resultKey = (key: string): string => {
    const parent = parentKeyOf(key);
    return keyIn(parent, shifted(parent, indexOf(key)));
  };
  for (const placed of combined) {
    const { edit, reports, tables } = placed;
    for (const { offset, rows } of tables) {
      tableRows.push({
        table: keyIn(edit.parent, shifted(edit.parent, edit.from, placed) + offset),
        rows,
      });
    }
    for (const report of reports) {
      const at = shifted(edit.parent, edit.from, placed) + report.offset + report.at;
      const mine = Array.from({ length: report.count }, (_, more) => keyIn(edit.parent, at + more));
      if (report.kind === "kept-both" && report.theirs !== null) {
        keptBoth.push({ theirs: [resultKey(report.theirs)], mine });
      } else kept.push(...mine);
    }
  }
  return { keptBoth, kept, keptAgainstDelete: theirsKept.map(resultKey), tableRows };
}
