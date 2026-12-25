/**
 * Places each edit by the rules at the top of `merge-page-edits.ts`, and falls back to keeping
 * both versions when a group can't be placed safely.
 */

import type { EditBlock, PageBlock, PageEdit } from "../content-contract.js";
import { NIDO_MARKDOWN_STYLE } from "../page-edit/markdown-style.js";
import { mergeTable, type TableRowReport } from "../tables/table-merge.js";
import { mergeBlock } from "./block-merge.js";
import type { KeepBoth } from "./keep-both.js";
import { indexOf, parentKeyOf, type MergePlaces } from "./merge-places.js";
import type { MergePageEditsOptions } from "./merge-page-edits.js";

/** An edit placed on the current text, and what to report once it's written. */
export type Placed = {
  edit: PageEdit;
  /** How many blocks the edit writes, when that isn't `edit.blocks.length` (exact text). */
  writes?: number;
  /**
   * My blocks are the `count` blocks the edit writes from block `at`. `theirs`, when there is one,
   * is the block right before them.
   */
  report?: { kind: "kept-both" | "kept"; theirs: string | null; at: number; count: number };
  /** For a table merged row by row, written as the edit's one block: what happened to its rows. */
  rows?: TableRowReport[];
};

class Unplaced extends Error {}

/** A save's edits, grouped by the top-level start block they're in; a top-level edit is alone. */
export type Group = { edits: { index: number; edit: PageEdit }[]; top: string | null };

/** Places a save's edits on the current text. */
export class Placer {
  constructor(
    private readonly places: MergePlaces,
    private readonly startText: string,
    private readonly currentText: string,
    private readonly options: MergePageEditsOptions,
    private readonly keeper: KeepBoth,
  ) {}

  /** Blocks I deleted that stay because they changed elsewhere, by current key, for each group. */
  readonly keptAgainstDelete = new Map<Group, string[]>();
  private theirsKept: string[] = [];

  /** Places each edit by `mergePageEdits`' rules, or keeps both for the group when one can't be. */
  placeOrKeepBoth(group: Group): (Placed & { group: Group })[] {
    this.theirsKept = [];
    this.keptAgainstDelete.delete(group);
    try {
      const placed = group.edits.flatMap(({ edit }) =>
        this.place(edit).map((one) => ({ ...one, group })),
      );
      if (this.theirsKept.length > 0) this.keptAgainstDelete.set(group, this.theirsKept);
      return placed;
    } catch (error) {
      if (!(error instanceof Unplaced)) throw error;
      return this.keeper.keepBoth(group);
    }
  }

  private place(edit: PageEdit): Placed[] {
    return (
      this.intact(edit) ??
      this.onePiece(edit) ??
      this.blockByBlock(edit) ??
      this.deleteOnly(edit) ??
      (() => {
        throw new Unplaced();
      })()
    );
  }

  private startRun(edit: PageEdit): PageBlock[] {
    return this.places.childrenOf(this.places.start, edit.parent).slice(edit.from, edit.to);
  }

  /** My blocks with their start keys turned into current ones. */
  private mapBlocks(blocks: EditBlock[]): EditBlock[] {
    return blocks.map((block): EditBlock => {
      switch (block.kind) {
        case "keep":
          return { kind: "keep", key: this.places.map(block.key)!.key };
        case "exact":
          return block;
        case "new":
          return {
            ...block,
            continues: block.continues === null ? null : this.places.map(block.continues)!.key,
            children: this.mapBlocks(block.children),
          };
      }
    });
  }

  /**
   * Every block of the place must be unchanged and where it was. A block I rewrite or delete must
   * also have nothing new inside it. A block I keep whole is copied as it is now, so what came in
   * stays.
   */
  private intact(edit: PageEdit): Placed[] | null {
    const { places } = this;
    const run = this.startRun(edit);
    if (!run.every((block) => places.isIntact(block))) return null;
    const keptWhole = new Set(
      edit.blocks.flatMap((block) => (block.kind === "keep" ? [block.key] : [])),
    );
    const holdsSame = (block: PageBlock) => {
      const now = places.map(block.key);
      return now !== null && places.holdsSame(block, now);
    };
    if (!run.every((block) => keptWhole.has(block.key) || holdsSame(block))) return null;
    const parent = places.mapParent(edit.parent);
    if (parent === null) return null;
    const siblings = places.childrenOf(places.current, parent.key);
    const indexIn = (block: PageBlock): number | null => {
      const now = places.map(block.key);
      return now !== null && parentKeyOf(now.key) === parent.key ? indexOf(now.key) : null;
    };
    let from: number;
    let to: number;
    if (run.length > 0) {
      const indexes = run.map(indexIn);
      if (indexes.some((index, at) => index === null || index !== indexes[0]! + at)) return null;
      from = indexes[0]!;
      to = from + run.length;
    } else {
      const startSiblings = places.childrenOf(places.start, edit.parent);
      const before = startSiblings[edit.from - 1];
      const after = startSiblings[edit.from];
      const beforeAt = before === undefined ? null : indexIn(before);
      const afterAt = after === undefined ? null : indexIn(after);
      if (beforeAt !== null) from = beforeAt + 1;
      else if (afterAt !== null) from = afterAt;
      else if (before === undefined && after === undefined) from = siblings.length;
      else return null;
      to = from;
    }
    return [{ edit: { parent: parent.key, from, to, blocks: this.mapBlocks(edit.blocks) } }];
  }

  /** I changed one block's own text: merged with theirs, or placed by what happened to it. */
  private onePiece(edit: PageEdit): Placed[] | null {
    const { places } = this;
    const [block, ...more] = this.startRun(edit);
    const [mine, ...others] = edit.blocks;
    if (block === undefined || more.length > 0 || others.length > 0) return null;
    if (mine?.kind !== "new" || mine.continues !== block.key) return null;
    if (mine.data.type !== block.data.type) return null;
    const result = places.resultOf(block);
    if (result === undefined) return null;
    // An item's blocks are kept as they are; only its own text is mine.
    const keepsChildren =
      mine.children.length === block.children.length &&
      mine.children.every(
        (child, at) => child.kind === "keep" && child.key === block.children[at]!.key,
      );
    if (!keepsChildren) return null;

    switch (result.status) {
      case "unchanged":
      case "changed-outside": {
        // Moving items within or across lists changes list structure. Keep both versions of the
        // whole list.
        if (
          result.status === "unchanged" &&
          result.moved &&
          places.isInList(block, result.current)
        ) {
          return null;
        }
        const now = places.currentBlockOf(result.current)!;
        const parent = parentKeyOf(now.key);
        const at = indexOf(now.key);
        if (result.status === "changed-outside" && mine.data.type === "table") {
          const merged = this.mergedTable(block, now, mine.data);
          if (merged !== null) {
            return [
              {
                edit: {
                  parent,
                  from: at,
                  to: at + 1,
                  blocks: [{ kind: "new", data: merged.data, continues: now.key, children: [] }],
                },
                rows: merged.rows,
              },
            ];
          }
        }
        const data =
          result.status === "unchanged"
            ? mine.data
            : mergeBlock(
                { data: block.data, source: this.startText },
                { data: now.data, source: this.currentText },
                mine.data,
                { parser: this.options.parser, style: this.options.style ?? NIDO_MARKDOWN_STYLE },
              );
        if (data === null) {
          // Same words changed on both sides: theirs stays, mine right after it.
          return [
            {
              edit: {
                parent,
                from: at + 1,
                to: at + 1,
                blocks: [{ ...mine, continues: null, children: [] }],
              },
              report: { kind: "kept-both", theirs: now.key, at: 0, count: 1 },
            },
          ];
        }
        // Their blocks inside the item stay as they are now.
        const children = now.children.map((child): EditBlock => ({ kind: "keep", key: child.key }));
        return [
          {
            edit: {
              parent,
              from: at,
              to: at + 1,
              blocks: [{ kind: "new", data, continues: now.key, children }],
            },
          },
        ];
      }
      case "deleted-outside":
      case "cant-place": {
        // The block in its place is surely its other version, though not certainly: both stay,
        // never merged, mine right after it.
        if (result.status === "cant-place" && result.inItsPlace !== undefined) {
          const now = places.currentBlockOf(result.inItsPlace)!;
          const at = indexOf(now.key) + 1;
          return [
            {
              edit: {
                parent: parentKeyOf(now.key),
                from: at,
                to: at,
                blocks: [{ ...mine, continues: null, children: [] }],
              },
              report: { kind: "kept-both", theirs: now.key, at: 0, count: 1 },
            },
          ];
        }
        const placed = this.whereItWas(block, result.after);
        if (placed === null) return null;
        const alone: EditBlock = { ...mine, continues: null, children: [] };
        const blocks: EditBlock[] =
          placed.wrap === null
            ? [alone]
            : [{ kind: "new", data: placed.wrap, continues: null, children: [alone] }];
        return [
          {
            edit: { parent: placed.parent, from: placed.at, to: placed.at, blocks },
            report: { kind: "kept", theirs: null, at: 0, count: 1 },
          },
        ];
      }
    }
  }

  /**
   * I changed blocks next to each other, each continuing the start block in its place. Place each
   * one on its own, and skip the ones I kept whole.
   */
  private blockByBlock(edit: PageEdit): Placed[] | null {
    const run = this.startRun(edit);
    if (run.length < 2 || edit.blocks.length !== run.length) return null;
    const placed: Placed[] = [];
    for (const [at, mine] of edit.blocks.entries()) {
      const key = run[at]!.key;
      if (mine.kind === "keep" && mine.key === key) continue;
      if (mine.kind !== "new" || mine.continues !== key) return null;
      const one = { parent: edit.parent, from: edit.from + at, to: edit.from + at + 1 };
      const each = { ...one, blocks: [mine] };
      const done = this.intact(each) ?? this.onePiece(each);
      if (done === null) return null;
      placed.push(...done);
    }
    return placed;
  }

  /** A table changed on both sides, merged row by row; null when both tables stay. */
  private mergedTable(
    block: PageBlock,
    now: PageBlock,
    mine: Extract<EditBlock, { kind: "new" }>["data"] & { type: "table" },
  ) {
    const start = this.places.start.tableParts(block);
    const theirs = this.places.current.tableParts(now);
    if (start === null || theirs === null) return null;
    return mergeTable(start, theirs, mine, {
      parser: this.options.parser,
      style: this.options.style ?? NIDO_MARKDOWN_STYLE,
      maxChanges: this.options.maxChanges,
    });
  }

  /**
   * Puts a start block that's gone back after the current piece `after`, inside its start parent
   * when that's still there. A list item left outside any list gets a list of its own.
   */
  private whereItWas(
    block: PageBlock,
    after: number | null,
  ): {
    parent: string | null;
    at: number;
    wrap: Extract<EditBlock, { kind: "new" }>["data"] | null;
  } | null {
    const { places } = this;
    const isItem = block.data.type === "list-item";
    const startParentKey = parentKeyOf(block.key);
    const startParent = startParentKey === null ? null : places.start.byKey.get(startParentKey)!;
    const parent = places.mapParent(startParentKey);
    const previous = after === null ? null : (places.currentBlockOf(after) ?? null);
    const wrap =
      startParent?.data.type === "list"
        ? {
            type: "list" as const,
            ordered: startParent.data.ordered,
            start: startParent.data.start,
          }
        : null;
    if (parent !== null) {
      if (previous === null) return { parent: parent.key, at: 0, wrap: null };
      // The child of the parent that holds the piece before, if it's inside the parent.
      for (let key: string | null = previous.key; key !== null; key = parentKeyOf(key)) {
        if (key === parent.key) return { parent: parent.key, at: 0, wrap: null };
        if (parentKeyOf(key) === parent.key) {
          return { parent: parent.key, at: indexOf(key) + 1, wrap: null };
        }
      }
    }
    if (previous === null) return { parent: null, at: 0, wrap: isItem ? wrap : null };
    // Out of the lists the piece before is in, to a place that takes this kind of block.
    let outer = previous;
    if (isItem && outer.data.type === "list-item") {
      return { parent: parentKeyOf(outer.key), at: indexOf(outer.key) + 1, wrap: null };
    }
    while (outer.data.type === "list-item") {
      outer = places.current.byKey.get(parentKeyOf(outer.key)!)!;
    }
    return {
      parent: parentKeyOf(outer.key),
      at: indexOf(outer.key) + 1,
      wrap: isItem ? wrap : null,
    };
  }

  /**
   * Delete only the blocks that are unchanged. Blocks added outside stay, and a block changed
   * outside stays and is reported in `keptAgainstDelete`.
   */
  private deleteOnly(edit: PageEdit): Placed[] | null {
    if (edit.blocks.length > 0) return null;
    const { places } = this;
    const gone: PageBlock[] = [];
    const visit = (block: PageBlock) => {
      const now = places.map(block.key);
      if (now === null) return;
      const isContainer = places.resultOf(block) === undefined;
      // A block moved elsewhere goes too, wherever it is now: it's the one I deleted.
      if (places.isIntact(block, "moved-too") && places.holdsSame(block, now)) gone.push(now);
      else if (isContainer) block.children.forEach(visit);
      // Changed elsewhere: theirs stays, and the answer says so.
      else this.theirsKept.push(now.key);
    };
    this.startRun(edit).forEach(visit);
    // Runs of neighbors under one parent are one edit each.
    const sorted = gone.sort((left, right) => left.range.start - right.range.start);
    const placed: Placed[] = [];
    for (const block of sorted) {
      const parent = parentKeyOf(block.key);
      const at = indexOf(block.key);
      const last = placed[placed.length - 1]?.edit;
      if (last !== undefined && last.parent === parent && last.to === at) last.to = at + 1;
      else placed.push({ edit: { parent, from: at, to: at + 1, blocks: [] } });
    }
    return placed;
  }
}
