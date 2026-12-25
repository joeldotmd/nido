/** Keeps both: theirs as it is now, and mine as I wrote it, right after it at the top level. */

import type { ListMarker, PageBlock, PageEdit } from "../content-contract.js";
import { applyPageEdits } from "../page-edit/apply-page-edits.js";
import { isOrdered } from "../page-edit/block-writer.js";
import { markerOf as itemMarkerOf, markerStart } from "../page-edit/list-items.js";
import { readDocument } from "../page-edit/start-document.js";
import type { Group, Placed } from "./edit-placer.js";
import { indexOf, type MergePlaces } from "./merge-places.js";
import type { MergePageEditsOptions } from "./merge-page-edits.js";

/** My edits can't be written on the start text, or they delete the whole place. */
export class KeepBothError extends Error {
  constructor(readonly group: Group) {
    super("The edits can't be written on the start text");
    this.name = "KeepBothError";
  }
}

/** The item marker written at `at`, such as `-` or `3.`, or null. */
function itemMarkerAt(text: string, at: number): string | null {
  const lineEnd = text.indexOf("\n", at);
  return itemMarkerOf(text.slice(at, lineEnd < 0 ? undefined : lineEnd))?.text ?? null;
}

export class KeepBoth {
  constructor(
    private readonly places: MergePlaces,
    private readonly startText: string,
    private readonly options: MergePageEditsOptions,
  ) {}

  private startRun(edit: PageEdit): PageBlock[] {
    return this.places.childrenOf(this.places.start, edit.parent).slice(edit.from, edit.to);
  }

  /**
   * Writes my whole top-level block right after theirs, since only the top level takes a block as
   * written. Throws `KeepBothError` when my edits can't be written or delete the whole place, so
   * they're refused rather than dropped.
   */
  keepBoth(group: Group): (Placed & { group: Group })[] {
    const { places } = this;
    const edits = group.edits.map(({ edit }) => edit);
    const written = applyPageEdits(this.startText, edits, this.options);
    if (!written.ok) throw new KeepBothError(group);
    const grown = written.text.length - this.startText.length;
    const run = this.region(group);
    const mine = written.text.slice(run.start, run.end + grown).trim();
    // Where theirs is now: after the last of its pieces still there, else where it was.
    let at = 0;
    let theirs: string | null = null;
    for (const result of run.results) {
      if (result.status === "unchanged" || result.status === "changed-outside") {
        const top = places.topOf(places.currentBlockOf(result.current)!);
        at = Math.max(at, indexOf(top.key) + 1);
        if (run.holdsPieces) theirs = top.key;
      } else if (result.after !== null) {
        at = Math.max(at, indexOf(places.topOf(places.currentBlockOf(result.after)!).key) + 1);
      }
    }
    // My edits deleted the whole place. Keeping nothing beside theirs would drop the delete
    // unnoticed, so it's refused.
    if (mine === "") throw new KeepBothError(group);
    const apart = this.keptApart(mine, places.current.blocks[at - 1], places.current.blocks[at]);
    const count = readDocument(apart, this.options.parser).blocks.length;
    return [
      {
        edit: {
          parent: null,
          from: at,
          to: at,
          blocks: [{ kind: "exact", text: apart, front: "" }],
        },
        writes: count,
        report: { kind: theirs === null ? "kept" : "kept-both", theirs, at: 0, count },
        group,
      },
    ];
  }

  /**
   * Gives my first or last list another marker when it would touch a list with the same marker, so
   * the two kept lists stay two lists.
   */
  private keptApart(
    mine: string,
    before: PageBlock | undefined,
    after: PageBlock | undefined,
  ): string {
    const markerOf = (block: PageBlock | undefined) =>
      block?.data.type === "list" ? block.data.marker : null;
    const { blocks } = readDocument(mine, this.options.parser);
    const first = blocks[0];
    const last = blocks[blocks.length - 1];
    let text = mine;
    // The last first, so the first's offsets stay right.
    for (const list of [...new Set([last, first])]) {
      if (list?.data.type !== "list") continue;
      const own = list.data.marker;
      const around = [
        list === first ? markerOf(before) : null,
        list === last ? markerOf(after) : null,
      ];
      if (!around.includes(own)) continue;
      const family: ListMarker[] = isOrdered(own) ? [".", ")"] : ["-", "*", "+"];
      const other = family.find((marker) => marker !== own && !around.includes(marker));
      if (other === undefined) continue;
      for (const item of [...list.children].reverse()) {
        const at = markerStart(text, item);
        const written = itemMarkerAt(text, at);
        if (written === null) continue;
        const end = at + written.length;
        text = `${text.slice(0, end - 1)}${other}${text.slice(end)}`;
      }
    }
    return text;
  }

  /** The stretch of the start text a group writes, and what happened to the pieces in it. */
  private region(group: Group) {
    const { places } = this;
    const { start } = places;
    let from: number;
    let to: number;
    if (group.top !== null) {
      const top = start.byKey.get(group.top)!;
      from = top.range.start;
      to = top.range.end;
    } else {
      const { edit } = group.edits[0]!;
      const run = this.startRun(edit);
      const before = start.blocks[edit.from - 1];
      from = run[0]?.range.start ?? before?.range.end ?? start.bodyStart;
      to = run[run.length - 1]?.range.end ?? from;
    }
    const inside = places.lineUp.start
      .map((piece, index) => ({ piece, index }))
      .filter(({ piece }) => piece.range.start >= from && piece.range.end <= to);
    const before = places.lineUp.start.findLastIndex((piece) => piece.range.end <= from);
    const results =
      inside.length > 0
        ? inside.map(({ index }) => places.lineUp.results[index]!)
        : before < 0
          ? []
          : [places.lineUp.results[before]!];
    return { start: from, end: to, results, holdsPieces: inside.length > 0 };
  }
}
