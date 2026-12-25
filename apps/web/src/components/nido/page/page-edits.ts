import type { EditBlock, EditBlockData, PageEdit } from "@nido/core/content-contract";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { itemAsTask } from "./list-joins";
import { tableData } from "./table-edit-data";
import {
  childBlocks,
  editBlockData,
  isListItem,
  isSentAsRead,
  keyOf,
  startChildBlocks,
  stringAttribute,
} from "./tiptap-to-page-blocks";
import { sameAsWritten } from "./page-relink";

/**
 * The edits a save sends: what changed in the editor since the start document, which is the Page as
 * read with Core's keys on its blocks.
 */

/**
 * Thrown when a block can't be sent: one sent as read has lost its text, or changed where no edit
 * can go.
 */
export class PageEditsError extends Error {}

/**
 * A block's text as read and the text in front of its first line, while it's still exactly a node
 * Core sent. Undefined otherwise.
 */
export type WrittenAs = (node: ProseMirrorNode) => { text: string; front: string } | undefined;

/** What every run of a save reads besides its own blocks. */
type Saving = {
  writtenAs: WrittenAs;
  /** Keys more than one block in the editor holds: a copy's. */
  heldTwice: ReadonlySet<string>;
  /** A start block anywhere in the start document, by its key. */
  startBlock: (key: string) => ProseMirrorNode | undefined;
  /** Where each edit's blocks go too, in the same order, for leaving an edit out. */
  spans: EditSpan[] | undefined;
};

/**
 * Whether `current` is `start` as the file has it. An item that showed its box as text and is a
 * to-do now counts as unchanged, and so does a block whose links only go elsewhere, as after a move
 * (`sameAsWritten`).
 */
const same = (start: ProseMirrorNode, current: ProseMirrorNode) =>
  start === current ||
  start.eq(current) ||
  (current.type.name === "taskItem" && itemAsTask(start)?.eq(current) === true) ||
  sameAsWritten(start, current);

/** `key` and the keys of the blocks it's inside: "b1.2.0", "b1.2", "b1". */
function keyAndAbove(key: string): string[] {
  const parts = key.split(".");
  return parts.map((_part, index) => parts.slice(0, parts.length - index).join("."));
}

/**
 * A node's blocks in the editor. A paragraph that shows nothing counts only while it's still its
 * start block, unchanged: one Core counts, such as `[](x)`. One emptied by typing doesn't.
 */
export function editorBlocks(
  node: ProseMirrorNode,
  startOf: (key: string) => ProseMirrorNode | undefined,
): ProseMirrorNode[] {
  const seen = new Set<string>();
  return childBlocks(node, (paragraph) => {
    const key = keyOf(paragraph);
    if (key === null || seen.has(key)) return false;
    seen.add(key);
    const start = startOf(key);
    return start !== undefined && same(start, paragraph);
  });
}

/**
 * One edit's place: the start blocks it replaces and the editor's blocks that replace them.
 * `before` and `after` are the editor's blocks around them, which place an edit that only removes.
 */
export type EditSpan = {
  start: ProseMirrorNode[];
  current: ProseMirrorNode[];
  before: ProseMirrorNode | null;
  after: ProseMirrorNode | null;
};

/** Finds a start block among `blocks` by its key. */
export const amongBlocks = (blocks: ProseMirrorNode[]) => (key: string) =>
  blocks.find((block) => keyOf(block) === key);

/**
 * Tracks which start blocks one edit keeps or continues. A kept block brings everything inside it;
 * a continued one only itself. Each start block is used once, by the first block in the editor with
 * its key, so after a split the first part continues it.
 */
class Run {
  private readonly blocks = new Map<string, ProseMirrorNode>();
  private readonly kept = new Set<string>();
  private readonly continued = new Set<string>();
  /** Every continued key and the keys above it. */
  private readonly aboveContinued = new Set<string>();

  constructor(
    roots: ProseMirrorNode[],
    private readonly saving: Saving,
  ) {
    const index = (node: ProseMirrorNode) => {
      const key = keyOf(node);
      if (key !== null) this.blocks.set(key, node);
      node.forEach(index);
    };
    roots.forEach(index);
  }

  private insideKept(key: string) {
    return keyAndAbove(key).some((above) => this.kept.has(above));
  }

  /** `node` as a kept start block, if it is one this run may keep. */
  keep(node: ProseMirrorNode): EditBlock | null {
    const key = keyOf(node);
    const start = key === null ? undefined : this.blocks.get(key);
    if (key === null || start === undefined || !same(start, node)) return null;
    if (this.insideKept(key) || this.aboveContinued.has(key)) return null;
    this.kept.add(key);
    return { kind: "keep", key };
  }

  /** The start block `node` continues, if this run has it and hasn't used it. */
  continues(node: ProseMirrorNode): string | null {
    const key = keyOf(node);
    if (key === null || !this.blocks.has(key)) return null;
    if (this.continued.has(key) || this.insideKept(key)) return null;
    this.continued.add(key);
    for (const above of keyAndAbove(key)) this.aboveContinued.add(above);
    return key;
  }

  block(node: ProseMirrorNode): EditBlock {
    const kept = this.keep(node);
    if (kept !== null) return kept;
    // When undo brings back a block whose delete was saved, it goes as it was read, ID line
    // included, if it's still as Core sent it. Never a copy, whose ID line would be written twice,
    // nor a list item, which Core doesn't take as text.
    const key = keyOf(node);
    if (key !== null && !this.saving.heldTwice.has(key) && !isListItem(node)) {
      const written = this.saving.writtenAs(node);
      if (written) return { kind: "exact", ...written };
    }
    if (isSentAsRead(node)) return this.exact(node);
    const continues = this.continues(node);
    // A table keeps the cells of the start table it continues.
    const data =
      node.type.name === "table"
        ? tableData(node, continues === null ? null : (this.blocks.get(continues) ?? null))
        : editBlockData(node);
    if (data === null) return this.exact(node);
    return {
      kind: "new",
      data: continues === null ? withReadFrom(node, data) : data,
      continues,
      children: editorBlocks(node, (key) => this.blocks.get(key)).map((child) => this.block(child)),
    };
  }

  /** A block sent as it was read that isn't in the start document here: its text as read. */
  private exact(node: ProseMirrorNode): EditBlock {
    const text = stringAttribute(node, "exact");
    const front = stringAttribute(node, "front");
    if (text === null || front === null || !isSentAsRead(node)) {
      throw new PageEditsError(`A ${node.type.name} block can't be sent: its text is gone.`);
    }
    // If a block sent as read differs from its start block, its text as read would drop the
    // difference, so it isn't sent. Only the start block it was read as counts: a block pasted from
    // another Page can carry a key this Page uses for another block.
    const key = keyOf(node);
    const start = key === null ? undefined : this.saving.startBlock(key);
    const readAs = start?.type === node.type && stringAttribute(start, "exact") === text;
    if (start !== undefined && readAs && !same(start, node)) {
      throw new PageEditsError(`A changed ${node.type.name} block can't be sent from here.`);
    }
    return { kind: "exact", text, front };
  }
}

/**
 * A closed fence that continues nothing, such as a copy, goes as its whole text, because Core keeps
 * a fence's lines only for the block it continues. It goes without the ID line (a copy gets no ID)
 * and without a quote's or list's marks, which Core writes for the place. Both fence lines get one
 * colon more than the body's longest line of colons, up to three spaces in, so no body line can end
 * the fence.
 */
export function fencedAsRead(
  data: Extract<EditBlockData, { type: "source" }>,
  read: string,
): EditBlockData {
  if (data.name === null) return data;
  return { type: "source", text: fencedText(data.text, read, data.name), name: null };
}

/** A closed fence's `body` between the first and closing lines it was read with, named `name`, as `fencedAsRead`. */
export function fencedText(body: string, read: string, name: string): string {
  const lines = read.split("\n");
  // The fence's first line follows a block ID's line and carries a quote's or list's marks: take it
  // from its first colon.
  const opening = lines.find((line) => /^[ \t>]*:/u.test(line)) ?? "";
  // With the name it has now, which the picker may have changed.
  const first = opening
    .slice(opening.indexOf(":"))
    .replace(/^(:+)\{[^}]*\}/u, (_, colons: string) => `${colons}{${name}}`);
  const colons = /^:*/u.exec(first)?.[0].length ?? 0;
  const closing = /:+[ \t\r]*$/u.exec(lines.at(-1) ?? "")?.[0] ?? "";
  const most = Math.max(
    0,
    ...body.split("\n").map((line) => /^ {0,3}(:+)[ \t\r]*$/u.exec(line)?.[1]?.length ?? 0),
  );
  const more = ":".repeat(Math.max(0, most + 1 - colons));
  return [more + first, ...(body === "" ? [] : [body]), more + closing].join("\n");
}

/**
 * A callout or named block that continues nothing, such as one undo brings back, goes with the
 * Markdown it was read from, so Core writes it the way it was: in a fence or a quote, with its
 * option lines.
 */
function withReadFrom(node: ProseMirrorNode, data: EditBlockData): EditBlockData {
  const text = stringAttribute(node, "exact");
  const front = stringAttribute(node, "front");
  // A fence the picker made from a code block wasn't read as one: it goes as a plain fence.
  if (data.type === "source" && data.name !== null) {
    return fencedAsRead(data, text ?? `:::{${data.name}}\n:::`);
  }
  if (text === null || front === null) return data;
  if (data.type !== "callout" && data.type !== "colon-fence") return data;
  return { ...data, readFrom: { text, front } };
}

/**
 * Whether only a changed block's blocks changed, so the edit can go inside it. A block that had
 * none is replaced whole, unless it's a callout or named block: Core adds blocks only to those when
 * empty.
 */
function changedInside(start: ProseMirrorNode, current: ProseMirrorNode, startBlocks: number) {
  // A mixed list that has become a to-do list is the same list in the file.
  const toTasks = start.type.name === "bulletList" && current.type.name === "taskList";
  if (start.type !== current.type && !toTasks) return false;
  if (startBlocks === 0 && start.type.name !== "callout" && start.type.name !== "colonFence") {
    return false;
  }
  switch (start.type.name) {
    case "bulletList":
    case "taskList":
    case "blockquote":
      return true;
    case "orderedList":
      return start.attrs.start === current.attrs.start;
    case "callout":
      return start.attrs.kind === current.attrs.kind && sameTitle(start, current);
    case "colonFence":
      return (
        start.attrs.name === current.attrs.name && start.attrs.argument === current.attrs.argument
      );
    default:
      if (!isListItem(start)) return false;
      return (
        start.attrs.checked === current.attrs.checked &&
        start.firstChild !== null &&
        current.firstChild !== null &&
        same(start.firstChild, current.firstChild)
      );
  }
}

/** Whether two callouts have the same title, or none. */
function sameTitle(start: ProseMirrorNode, current: ProseMirrorNode) {
  const titleOf = (node: ProseMirrorNode) =>
    node.firstChild?.type.name === "calloutTitle" ? node.firstChild : null;
  const before = titleOf(start);
  const now = titleOf(current);
  return before === null || now === null ? before === now : same(before, now);
}

/** A block that kept its key and its place among the others, unchanged or changed only inside. */
type Fixed = {
  key: string;
  /** Its place in the start document and in the editor's. */
  place: number;
  index: number;
  fixed: boolean;
  startBlocks: ProseMirrorNode[];
};

/**
 * The longest run of `candidates` whose start places go up: the blocks that kept their order. A
 * block moved past others falls outside it.
 */
function inOrder<T extends { place: number }>(candidates: T[]): T[] {
  /** `tails[length - 1]`: the candidate ending the best run of that length so far. */
  const tails: number[] = [];
  const before: number[] = [];
  candidates.forEach(({ place }, index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (candidates[tails[middle]!]!.place < place) low = middle + 1;
      else high = middle;
    }
    before[index] = low > 0 ? tails[low - 1]! : -1;
    tails[low] = index;
  });
  const chosen: T[] = [];
  for (let index = tails[tails.length - 1] ?? -1; index >= 0; index = before[index]!) {
    chosen.unshift(candidates[index]!);
  }
  return chosen;
}

/**
 * Adds the edits under `parent` that turn `start`'s blocks into `current`'s. Blocks that keep their
 * key and order are fixed points: what's between two becomes one edit, and a fixed point changed
 * only inside gets its own edits. A block moved, indented or outdented takes the fixed points it
 * passed into its edit, so all of them can be kept.
 */
function editsUnder(
  parent: string | null,
  start: ProseMirrorNode[],
  current: ProseMirrorNode[],
  edits: PageEdit[],
  saving: Saving,
): void {
  let from = 0;
  let at = 0;
  while (from < start.length && at < current.length && same(start[from]!, current[at]!)) {
    from++;
    at++;
  }
  let to = start.length;
  let end = current.length;
  while (to > from && end > at && same(start[to - 1]!, current[end - 1]!)) {
    to--;
    end--;
  }

  const places = new Map<string, number>();
  for (let index = from; index < to; index++) {
    const key = keyOf(start[index]!);
    if (key !== null && !places.has(key)) places.set(key, index);
  }
  // As in a run, the first block in the editor that carries a key is the one that may keep it.
  const candidates: Fixed[] = [];
  const seen = new Set<string>();
  const copies = new Set<number>();
  for (let index = at; index < end; index++) {
    const node = current[index]!;
    const key = keyOf(node);
    const place = key === null ? undefined : places.get(key);
    if (key === null || place === undefined) continue;
    if (seen.has(key)) {
      copies.add(index);
      continue;
    }
    seen.add(key);
    const startNode = start[place]!;
    const startBlocks = startChildBlocks(startNode);
    const fixed = same(startNode, node);
    if (fixed || changedInside(startNode, node, startBlocks.length)) {
      candidates.push({ key, place, index, fixed, startBlocks });
    }
  }
  const fixedPoints = inOrder(candidates);

  // The slots run gap 0, fixed point 0, gap 1, and so on to the last gap. A block that holds a
  // start block from another slot, by its own key or one inside it, joins every slot from its own
  // to that one.
  const gapOfPlace = (place: number) => {
    let gap = 0;
    while (gap < fixedPoints.length && fixedPoints[gap]!.place < place) gap++;
    return gap;
  };
  const fixedSlots = new Map(fixedPoints.map((point, index) => [point.place, 2 * index + 1]));
  const slotOfPlace = (place: number) => fixedSlots.get(place) ?? 2 * gapOfPlace(place);
  /** The place of the start block at this level that `key` is, or is inside. */
  const ownerOf = (key: string) => {
    for (const above of keyAndAbove(key)) {
      const place = places.get(above);
      if (place !== undefined) return place;
    }
    return undefined;
  };
  // A key two blocks here hold is a copy's. It joins nothing, or the copy would take the key from
  // the block it was copied from.
  const holders = new Map<string, number>();
  const copied = new Set<string>();
  current.forEach((node, index) => {
    const hold = (inner: ProseMirrorNode) => {
      const key = keyOf(inner);
      const holder = key === null ? undefined : holders.get(key);
      if (key !== null && holder === undefined) holders.set(key, index);
      if (key !== null && holder !== undefined && holder !== index) copied.add(key);
      inner.forEach(hold);
    };
    hold(node);
  });
  const joins = new Array<number>(2 * fixedPoints.length + 2).fill(0);
  let gap = 0;
  for (let index = at; index < end; index++) {
    while (gap < fixedPoints.length && fixedPoints[gap]!.index < index) gap++;
    const point = fixedPoints[gap]?.index === index ? fixedPoints[gap] : undefined;
    // An unchanged block holds only its own.
    if (point?.fixed === true) continue;
    const slot = point === undefined ? 2 * gap : 2 * gap + 1;
    const visit = (node: ProseMirrorNode, top: boolean) => {
      const key = keyOf(node);
      // A block here may carry its own key; any other key two blocks hold is a copy's.
      if (key !== null && copied.has(key) && (!top || !places.has(key))) return;
      const owner = key === null ? undefined : ownerOf(key);
      const other = owner === undefined ? slot : slotOfPlace(owner);
      if (other !== slot) {
        joins[Math.min(slot, other)]!++;
        joins[Math.max(slot, other) + 1]!--;
      }
      node.forEach((child) => visit(child, false));
    };
    // A block that repeats a key goes by what it holds: a copy's blocks are all held twice, but the
    // second part of a split list holds the items after the split.
    if (copies.has(index)) current[index]!.forEach((child) => visit(child, false));
    else visit(current[index]!, true);
  }
  let joined = 0;
  const inEdit = joins.map((change) => (joined += change) > 0);

  const replace = (runEnd: number, currentEnd: number) => {
    if (from === runEnd && at === currentEnd) return;
    const run = new Run(start.slice(from, runEnd), saving);
    const blocks = current.slice(at, currentEnd).map((node) => run.block(node));
    edits.push({ parent, from, to: runEnd, blocks });
    saving.spans?.push({
      start: start.slice(from, runEnd),
      current: current.slice(at, currentEnd),
      before: current[at - 1] ?? null,
      after: current[currentEnd] ?? null,
    });
  };
  fixedPoints.forEach((point, index) => {
    if (inEdit[2 * index + 1]) return;
    replace(point.place, point.index);
    if (!point.fixed) {
      const blocks = editorBlocks(current[point.index]!, amongBlocks(point.startBlocks));
      editsUnder(point.key, point.startBlocks, blocks, edits, saving);
    }
    from = point.place + 1;
    at = point.index + 1;
  });
  replace(to, end);
}

/**
 * The edits that turn the start document into the current one. They don't depend on each other, so
 * a save can leave one out. `writtenAs` gives the exact text of a block from elsewhere that's still
 * as Core sent it. With `spans`, each edit's blocks go there too, in the same order.
 */
export function pageEditsSince(
  start: ProseMirrorNode,
  current: ProseMirrorNode,
  writtenAs: WrittenAs = () => undefined,
  spans?: EditSpan[],
): PageEdit[] {
  if (start === current) return [];
  const edits: PageEdit[] = [];
  const startBlocks = startChildBlocks(start);
  const held = new Set<string>();
  const heldTwice = new Set<string>();
  current.descendants((node) => {
    const key = keyOf(node);
    if (key !== null) {
      if (held.has(key)) heldTwice.add(key);
      held.add(key);
    }
    return true;
  });
  let byKey: Map<string, ProseMirrorNode> | undefined;
  const startBlock = (key: string) => {
    if (byKey === undefined) {
      const found = new Map<string, ProseMirrorNode>();
      start.descendants((node) => {
        const nodeKey = keyOf(node);
        if (nodeKey !== null && !found.has(nodeKey)) found.set(nodeKey, node);
        return true;
      });
      byKey = found;
    }
    return byKey.get(key);
  };
  editsUnder(null, startBlocks, editorBlocks(current, amongBlocks(startBlocks)), edits, {
    writtenAs,
    heldTwice,
    startBlock,
    spans,
  });
  return edits;
}
