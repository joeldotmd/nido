/**
 * Places my edits on the current text. Where nobody else changed a place, my edit applies as it
 * is. One block changed on both sides is merged word by word, a table row by row; if they clash,
 * both stay, mine right after theirs. Blocks next to each other that were all replaced outside are
 * never merged: each of mine stays right after the block that's surely its other version, or where
 * it was when that isn't sure. A block I changed that's gone outside stays where it was. A block I
 * deleted that changed outside stays, and is reported. When in doubt, keep both: never guess and
 * never drop an edit, mine or theirs. Reads and writes no file.
 */

import type { EditBlock, MergeReport, PageBlock, PageEdit } from "../content-contract.js";
import {
  applyPageEdits,
  type ApplyPageEditsOptions,
  type EditRefusal,
  type RetakeStretch,
  withoutFilledTableCells,
} from "../page-edit/apply-page-edits.js";
import { isOrdered } from "../page-edit/block-writer.js";
import { NIDO_MARKDOWN_STYLE } from "../page-edit/markdown-style.js";
import { readDocument, type StartDocument } from "../page-edit/start-document.js";
import type { TableRowReport } from "../tables/table-merge.js";
import { Placer, type Group, type Placed } from "./edit-placer.js";
import { KeepBoth, KeepBothError } from "./keep-both.js";
import type { WrittenEdit } from "./kept-before.js";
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
      /** Edits applied to the current file, used to locate earlier pairs. */
      written: WrittenEdit[];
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
    // An exact block may be read as more than one, so how many it writes isn't known.
    const written = edits.map((edit) => ({
      edit,
      writes: edit.blocks.some((block) => block.kind === "exact") ? null : edit.blocks.length,
    }));
    return {
      ...mine,
      report: { ...noReport, strayCellsDropped: mine.strayCellsDropped },
      written,
    };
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
      const layouts = layoutsOf(combined, current, options);
      return {
        ...result,
        report: {
          ...noReport,
          ...reportOf(
            combined,
            layouts,
            theirsKept,
            current,
            readDocument(result.text, options.parser),
          ),
          strayCellsDropped,
        },
        // An exact block the editor sent may be read as more than one, as when nothing merges.
        written: combined.map((placed) => ({
          edit: placed.edit,
          writes:
            layouts.get(placed)?.top ??
            placed.writes ??
            (placed.edit.blocks.some((block) => block.kind === "exact")
              ? null
              : placed.edit.blocks.length),
        })),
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

/** Whether block `from` of `before` and block `to` of `after` hold the same words, by kind. */
export function sameContent(
  before: StartDocument,
  from: string,
  after: StartDocument,
  to: string,
): boolean {
  const was = before.byKey.get(from);
  const now = after.byKey.get(to);
  if (was === undefined || now === undefined || was.data.type !== now.data.type) return false;
  // A wider list marker adds indentation to later lines. Ignore that spacing when comparing the
  // two blocks, for example when item 9 becomes item 10.
  const words = (document: StartDocument, block: typeof was) =>
    document.text
      .slice(block.contentRange.start, block.contentRange.end)
      .replace(/\n[ \t]+/gu, "\n");
  return words(before, was) === words(after, now);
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
/**
 * Markdown joins adjacent lists with the same marker unless an ID comment separates them. Track
 * where each written block ends up so a joined list contributes items to its neighbor instead of
 * shifting later block keys. Count exact text as the blocks it parses into. If an edit joins the
 * lists on both sides, skip its layout and let the final check verify each pair.
 */
type Slot =
  | { at: "top"; index: number }
  | { at: "before" | "after"; item: number }
  | { at: "mine"; top: number; item: number };
type Layout = {
  /** Where each block the edit writes lands; a list joined to another lands as its items. */
  slots: Slot[][];
  /** How many blocks it adds where it is. */
  top: number;
  before: PageBlock | null;
  /** The list of the current text after the edit that takes the edit's last list. */
  after: { list: PageBlock; items: number } | null;
};
/** A block an edit writes: its list marker and items when it's a list, and whether it has an ID. */
type Unit = { marker: string | null; items: number; id: boolean };

function unitsOf(block: EditBlock, current: StartDocument, options: MergePageEditsOptions): Unit[] {
  const style = options.style ?? NIDO_MARKDOWN_STYLE;
  const ofBlock = (page: PageBlock): Unit => ({
    marker: page.data.type === "list" ? page.data.marker : null,
    items: page.children.length,
    id: page.id !== null,
  });
  switch (block.kind) {
    case "keep": {
      const kept = current.byKey.get(block.key);
      return kept === undefined ? [] : [ofBlock(kept)];
    }
    case "exact":
      return readDocument(block.text, options.parser).blocks.map(ofBlock);
    case "new": {
      const continued = block.continues === null ? undefined : current.byKey.get(block.continues);
      if (block.data.type !== "list") return [{ marker: null, items: 0, id: false }];
      const own =
        continued?.data.type === "list" && isOrdered(continued.data.marker) === block.data.ordered
          ? continued.data.marker
          : block.data.ordered
            ? style.ordered
            : style.bullet;
      return [{ marker: own, items: block.children.length, id: (continued?.id ?? null) !== null }];
    }
  }
}

function layoutsOf(
  combined: Combined[],
  current: StartDocument,
  options: MergePageEditsOptions,
): Map<Combined, Layout> {
  const layouts = new Map<Combined, Layout>();
  for (const placed of combined) {
    const { parent, from, to, blocks } = placed.edit;
    const siblings = parent === null ? current.blocks : current.byKey.get(parent)?.children;
    if (siblings === undefined) continue;
    const units = blocks.flatMap((block) => unitsOf(block, current, options));
    const before = siblings[from - 1];
    const after = siblings[to];
    const slots: Slot[][] = [];
    let top = 0;
    let joined = false;
    // The list the next unit with its marker joins, and how many items it has by then.
    let open: { target: "before" | number; marker: string; items: number } | null =
      before?.data.type === "list"
        ? { target: "before", marker: before.data.marker, items: before.children.length }
        : null;
    for (const unit of units) {
      if (unit.marker !== null && !unit.id && open !== null && open.marker === unit.marker) {
        const { target, items } = open;
        slots.push(
          Array.from({ length: unit.items }, (_, item): Slot =>
            target === "before"
              ? { at: "before", item: items + item }
              : { at: "mine", top: target, item: items + item },
          ),
        );
        open.items += unit.items;
        joined = true;
        continue;
      }
      slots.push([{ at: "top", index: top }]);
      open = unit.marker === null ? null : { target: top, marker: unit.marker, items: unit.items };
      top++;
    }
    let taken: Layout["after"] = null;
    if (
      open !== null &&
      units.length > 0 &&
      after?.data.type === "list" &&
      after.id === null &&
      after.data.marker === open.marker
    ) {
      if (open.target === "before") continue;
      // My last list, with the lists joined to it, goes in at the start of the list after.
      const mine = open.target;
      for (const unitSlots of slots) {
        unitSlots.forEach((slot, index) => {
          if (slot.at === "top" && slot.index === mine) unitSlots[index] = { at: "after", item: 0 };
          else if (slot.at === "mine" && slot.top === mine) {
            unitSlots[index] = { at: "after", item: slot.item };
          }
        });
      }
      top--;
      taken = { list: after, items: open.items };
    }
    if (!joined && taken === null) continue;
    layouts.set(placed, { slots, top, before: before ?? null, after: taken });
  }
  return layouts;
}

function reportOf(
  combined: Combined[],
  layouts: Map<Combined, Layout>,
  theirsKept: string[],
  current: StartDocument,
  written: StartDocument,
): Omit<MergeReport, "fromOutside" | "strayCellsDropped"> {
  const keptBoth: MergeReport["keptBoth"] = [];
  const kept: string[] = [];
  const tableRows: MergeReport["tableRows"] = [];
  let unmarked = 0;
  /** How many blocks an edit adds where it is: a list that joins another adds none there. */
  const writesHere = (placed: Combined) => layouts.get(placed)?.top ?? writesOf(placed);
  /** Where a current block's index under `parent` lands once the edits before it are written. */
  const shifted = (parent: string | null, index: number, self?: Combined) =>
    index +
    combined
      .filter((other) => other !== self && other.edit.parent === parent && other.edit.to <= index)
      .reduce((sum, other) => sum + writesHere(other) - (other.edit.to - other.edit.from), 0) +
    // Items put in at the start of a list push its own items down.
    [...layouts.values()]
      .filter((layout) => layout.after?.list.key === parent)
      .reduce((sum, layout) => sum + layout.after!.items, 0);
  const keyIn = (parent: string | null, index: number): string =>
    parent === null ? `b${index}` : `${resultKey(parent)}.${index}`;
  const resultKey = (key: string): string => {
    const parent = parentKeyOf(key);
    return keyIn(parent, shifted(parent, indexOf(key)));
  };
  for (const placed of combined) {
    const { edit, reports, tables } = placed;
    const layout = layouts.get(placed);
    const start = shifted(edit.parent, edit.from, placed);
    /** The keys of the edit's block at `index` once written: a joined list's are its items. */
    const keysOf = (index: number): string[] => {
      if (layout === undefined) return [keyIn(edit.parent, start + index)];
      return (layout.slots[index] ?? []).map((slot) => {
        switch (slot.at) {
          case "top":
            return keyIn(edit.parent, start + slot.index);
          case "mine":
            return `${keyIn(edit.parent, start + slot.top)}.${slot.item}`;
          case "before":
            return `${resultKey(layout.before!.key)}.${slot.item}`;
          case "after":
            return `${resultKey(layout.after!.list.key)}.${slot.item}`;
        }
      });
    };
    for (const { offset, rows } of tables) {
      tableRows.push({ table: keysOf(offset)[0]!, rows });
    }
    for (const report of reports) {
      const at = report.offset + report.at;
      const mine = Array.from({ length: report.count }, (_, more) => keysOf(at + more)).flat();
      if (report.kind === "kept-both" && report.theirs !== null) {
        const theirs = resultKey(report.theirs);
        // Before offering a choice, check that the other version still has the expected content
        // and that every block in the editor's version exists at its reported key.
        if (
          sameContent(current, report.theirs, written, theirs) &&
          mine.every((key) => written.byKey.has(key))
        ) {
          keptBoth.push({ theirs: [theirs], mine });
        } else {
          // Include this pair in the message without marking blocks at unreliable positions.
          unmarked++;
        }
      } else kept.push(...mine);
    }
  }
  const report: Omit<MergeReport, "fromOutside" | "strayCellsDropped"> = {
    keptBoth,
    kept,
    keptAgainstDelete: theirsKept.map(resultKey),
    tableRows,
  };
  if (unmarked > 0) report.keptBothUnmarked = unmarked;
  return report;
}
