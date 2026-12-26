import type {
  EditBlock,
  EditRefusalReason,
  KeptBefore,
  KeptBeforeLimits,
  MergeReport,
  PageDocument,
  PageEdit,
  PageSaveAnswer,
  PageSaveBody,
  RetakeStretch,
  TextChange,
} from "@nido/core/content-contract";
import type { Node as ProseMirrorNode, Schema } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { PartialSave, type SaveStart } from "../save-queue";
import { listsAsWritten } from "./list-joins";
import { amongBlocks, editorBlocks, pageEditsSince, type EditSpan } from "./page-edits";
import { keyOf, startChildBlocks } from "./tiptap-to-page-blocks";

/**
 * Keys are positions in the start document ("b3.1"), so a save that adds, removes or moves blocks
 * counts them again. Each count gets a generation in front (`2~b3.1`), and a key of an older one
 * matches nothing, so a block undo brings back can't take the key of the block now in its place.
 * Core gets the key without its generation.
 */

const GENERATION = "~";

/** `key` as the start document of `generation` writes it. */
export const withGeneration = (key: string, generation: number) =>
  generation === 0 ? key : `${generation}${GENERATION}${key}`;

/** The generation a key was counted in: 0 for one Core gave. */
export function generationOf(key: string): number {
  const at = key.indexOf(GENERATION);
  return at < 0 ? 0 : Number(key.slice(0, at));
}

/** The key as Core knows it. */
export const coreKey = (key: string) => key.slice(key.indexOf(GENERATION) + 1);

function coreBlock(block: EditBlock): EditBlock {
  switch (block.kind) {
    case "keep":
      return { kind: "keep", key: coreKey(block.key) };
    case "new":
      return {
        ...block,
        continues: block.continues === null ? null : coreKey(block.continues),
        children: block.children.map(coreBlock),
      };
    case "exact":
      return block;
  }
}

/** The edits with Core's keys. */
export const coreEdits = (edits: PageEdit[]): PageEdit[] =>
  edits.map((edit) => ({
    ...edit,
    parent: edit.parent === null ? null : coreKey(edit.parent),
    blocks: edit.blocks.map(coreBlock),
  }));

/** How a save moved the keys: from the generation it was made in to the next. */
export type Renamed = {
  from: number;
  to: number;
  /** The new key of each block of the sent document, by the node itself. */
  byNode: WeakMap<ProseMirrorNode, string>;
  /** The new key of each block of the sent document, by its key there: for a block changed since. */
  byKey: Map<string, string>;
  /**
   * Nodes that carry a key but aren't blocks Core has, such as an empty paragraph Enter split off.
   * They lose the key.
   */
  uncounted: WeakSet<ProseMirrorNode>;
  /**
   * Blocks Core reads differently now: the sent blocks they replace, and Core's. By node, not by
   * key, because a block split off another carries its key until a save counts it.
   */
  taken: { sent: ProseMirrorNode[]; blocks: ProseMirrorNode[] }[];
};

/** The file a Page's unsaved edits start from: as read, or as the last save left it. */
export type PageStart = SaveStart & {
  nestId: string;
  path: string;
  /** The Page's ID, which finds the file after a rename. */
  id: string;
  /** The starting text and byte order mark used to merge the next edit. */
  text: string;
  bom: boolean;
  /** The editor's document at `revision`, its keys counted in `generation`. */
  doc: ProseMirrorNode;
  generation: number;
  /** The last few renames that led here, oldest first, for edits made on an older start. */
  renames: Renamed[];
  /** What this start's save brought that the editor shows from Core: none for a start as read. */
  answer: {
    /**
     * The revision written to disk. After a merge, the next save can start from a different
     * revision that includes only the editor’s changes.
     */
    revision: string;
    fromOutside: boolean;
    /** Blocks the merge kept against an edit elsewhere, by key in the saved file: shown highlighted. */
    kept: string[];
    /** Where both versions stay, theirs and mine, by key in the saved file: marked as a pair. */
    keptBoth: { theirs: string[]; mine: string[] }[];
    /** Tables merged row by row, by key in the saved file, with what happened to their rows. */
    tableRows: MergeReport["tableRows"];
    /**
     * Total pairs we couldn't locate across these saves. One message reports them together.
     */
    keptBeforeUnplaced: number;
    /** Of that total, only these pairs are known to be in this revision. */
    keptBothUnmarked: number;
  } | null;
  /**
   * The text each block was read from, kept from every read, so a block undo brings back after its
   * delete was saved goes back as that text.
   */
  written: Written;
  /** The blocks Core refused, as the editor still holds them: left out of saves until they change. */
  held: Held;
};

/**
 * One refused edit: the editor's blocks it had, and the start blocks it replaced (none when it only
 * added blocks). Each is a set because a block gets a new node whenever keys are counted again.
 */
type HeldGroup = {
  nodes: Set<ProseMirrorNode>[];
  start: Set<ProseMirrorNode>[];
  /** For an edit that only removed blocks, the editor's blocks right above and below it. */
  before: Set<ProseMirrorNode> | null;
  after: Set<ProseMirrorNode> | null;
  reason: RefusedBlock["reason"];
};

/**
 * Blocks Core refused, as the editor still holds them. A save leaves a refused edit out by putting
 * back exactly the start blocks it replaced, so what's typed beside it saves on its own. Nodes are
 * matched, not keys, because a block Enter split off carries its neighbor's key. An edit whose
 * blocks or start blocks can't all be found as they were is no longer held, and the next save tries
 * it as typed. Ctrl/⌘+S tries them all.
 */
export class Held {
  #groups: HeldGroup[] = [];

  /**
   * `nodes` are the editor's blocks the refused edit had, in place of `start`'s. An edit that only
   * removed blocks is held by the blocks beside it, `before` and `after`, so its start blocks can
   * go back between them.
   */
  hold(
    nodes: ProseMirrorNode[],
    start: ProseMirrorNode[],
    reason: RefusedBlock["reason"],
    {
      before = null,
      after = null,
    }: { before?: ProseMirrorNode | null; after?: ProseMirrorNode | null } = {},
  ): void {
    if (nodes.length === 0 && (start.length === 0 || (before === null && after === null))) return;
    const anchor = (node: ProseMirrorNode | null) => (node === null ? null : new Set([node]));
    this.#groups.push({
      nodes: nodes.map((node) => new Set([node])),
      start: start.map((node) => new Set([node])),
      before: nodes.length === 0 ? anchor(before) : null,
      after: nodes.length === 0 ? anchor(after) : null,
      reason,
    });
  }

  get size(): number {
    return this.#groups.length;
  }

  clear(): void {
    this.#groups = [];
  }

  /** The held edits, for `withoutHeld`. */
  get groups(): readonly HeldGroup[] {
    return this.#groups;
  }

  /** Keeps only `kept`: the others are no longer held, and the next save tries them again. */
  keepOnly(kept: ReadonlySet<HeldGroup>): void {
    this.#groups = this.#groups.filter((group) => kept.has(group));
  }

  /**
   * After `transform` gives blocks new keys, each held node in `before` is also known by the node
   * now at its place, when that's the same block. `before` is the document at step `since`, so
   * only the steps after it map it.
   */
  carry(before: ProseMirrorNode, transform: Transform, since = 0): void {
    if (this.#groups.length === 0) return;
    const slots = this.#groups.flatMap((group) => [
      ...group.nodes,
      ...group.start,
      ...(group.before ? [group.before] : []),
      ...(group.after ? [group.after] : []),
    ]);
    const wanted = new Set(slots.flatMap((slot) => [...slot]));
    const after = new Map<ProseMirrorNode, ProseMirrorNode>();
    const mapping = transform.mapping.slice(since);
    before.descendants((node, position) => {
      if (!wanted.has(node)) return true;
      const mapped = mapping.mapResult(position, 1);
      const now = mapped.deleted ? null : transform.doc.nodeAt(mapped.pos);
      if (now && now.type === node.type && now.content.eq(node.content)) after.set(node, now);
      return true;
    });
    for (const slot of slots) {
      for (const node of [...slot]) {
        const now = after.get(node);
        if (now) slot.add(now);
      }
    }
  }
}

/** The text a block was read from, and what stood in front of its first line. */
type Source = { text: string; front: string };

/**
 * Block nodes as Core sent them, with the text each was read from. A block is found by its node or,
 * when undo rebuilt it as a new object, by a sent node it equals in all but its key.
 */
export class Written {
  readonly #byNode = new WeakMap<ProseMirrorNode, Source>();
  readonly #byText = new Map<string, { node: ProseMirrorNode; source: Source }[]>();

  /**
   * Each source keeps one entry, the node Core sent, so the entries don't grow with saves. A block
   * given a new key is found by its node, and one undo rebuilt by that entry.
   */
  set(node: ProseMirrorNode, source: Source): void {
    this.#byNode.set(node, source);
    const sent = this.#byText.get(node.textContent) ?? [];
    if (sent.some((entry) => entry.source === source)) return;
    sent.push({ node, source });
    this.#byText.set(node.textContent, sent);
  }

  /** The text `node` itself was read from, without looking for an equal node. */
  known(node: ProseMirrorNode): Source | undefined {
    return this.#byNode.get(node);
  }

  /** How many blocks it holds by their text. */
  get size(): number {
    let size = 0;
    for (const sent of this.#byText.values()) size += sent.length;
    return size;
  }

  /**
   * Undefined when `node` isn't a block as Core sent it. A node undo rebuilt matches the sent one
   * in all but its key; its `range` and block ID count, so a block never takes the text of another
   * that says the same.
   */
  get(node: ProseMirrorNode): Source | undefined {
    const found = this.#byNode.get(node);
    if (found !== undefined) return found;
    return this.#byText.get(node.textContent)?.find(({ node: sent }) => sameButKey(sent, node))
      ?.source;
  }
}

function sameButKey(left: ProseMirrorNode, right: ProseMirrorNode): boolean {
  if (left.type !== right.type || !left.content.eq(right.content)) return false;
  const attributes = (node: ProseMirrorNode) =>
    JSON.stringify(Object.entries(node.attrs).filter(([name]) => name !== "key"));
  return attributes(left) === attributes(right);
}

/** A node's source range as Core gave it, or null. */
function rangeOf(node: ProseMirrorNode): { start: number; end: number } | null {
  const range: unknown = node.attrs.range;
  if (typeof range !== "object" || range === null) return null;
  const start: unknown = "start" in range ? range.start : undefined;
  const end: unknown = "end" in range ? range.end : undefined;
  return typeof start === "number" && typeof end === "number" ? { start, end } : null;
}

/** Adds `doc`'s blocks, read from `text`, to `written`. */
function noteWritten(doc: ProseMirrorNode, text: string, written: Written): Written {
  doc.descendants((node) => {
    const range = keyOf(node) === null ? null : rangeOf(node);
    if (range !== null && range.start < range.end && range.end <= text.length) {
      const front = text.slice(text.lastIndexOf("\n", range.start - 1) + 1, range.start);
      written.set(node, { text: text.slice(range.start, range.end), front });
    }
    return true;
  });
  return written;
}

/** How many renames a start keeps, for edits that went from an older start. */
const KEPT_RENAMES = 16;

/** The start of a Page as Core sent it, its blocks shown in `doc`. */
export function startOf(
  document: PageDocument,
  doc: ProseMirrorNode,
  target: { nestId: string; path: string; id: string },
  written: Written = new Written(),
  held: Held = new Held(),
): PageStart {
  return {
    ...target,
    revision: document.revision,
    text: document.text,
    bom: document.bom,
    doc,
    generation: 0,
    renames: [],
    answer: null,
    written: noteWritten(doc, document.text, written),
    held,
  };
}

/** A start document's blocks by key, at every depth, for telling counted paragraphs apart. */
function blocksByKey(doc: ProseMirrorNode): (key: string) => ProseMirrorNode | undefined {
  const found = new Map<string, ProseMirrorNode>();
  const visit = (node: ProseMirrorNode) =>
    startChildBlocks(node).forEach((block) => {
      const key = keyOf(block);
      if (key !== null && !found.has(key)) found.set(key, block);
      visit(block);
    });
  visit(doc);
  return (key) => found.get(key);
}

/**
 * The keys the sent blocks get after the save: their positions as Core counts them, with the
 * stretches in `retake` taken from `core`. Null when no key moves and nothing is taken, so the
 * start keeps its keys, unless `always`. New keys are of generation `to`.
 */
export function renameKeys(
  sent: ProseMirrorNode,
  start: PageStart,
  retake: RetakeStretch[],
  core: ProseMirrorNode | null,
  { to = start.generation + 1, always = false } = {},
): Renamed | null {
  const startBlock = blocksByKey(start.doc);
  const byNode = new WeakMap<ProseMirrorNode, string>();
  const byKey = new Map<string, string>();
  const taken: Renamed["taken"] = [];
  const coreBlock = core === null ? () => undefined : blocksByKey(core);
  let moved = always || retake.length > 0;

  const count = (node: ProseMirrorNode, parent: string | null) => {
    const blocks = editorBlocks(node, startBlock);
    const stretches = retake
      .filter((stretch) => stretch.parent === parent)
      .sort((left, right) => left.from - right.from);
    // `from` counts in Core's new document; the sent blocks before it shift by what came earlier.
    let shift = 0;
    const replaced: { from: number; to: number; shift: number }[] = [];
    for (const stretch of stretches) {
      const from = stretch.from - shift;
      shift += stretch.to - stretch.from - stretch.sent;
      replaced.push({ from, to: from + stretch.sent, shift });
      const holder = parent === null ? core : (coreBlock(parent) ?? null);
      const coreBlocks = holder === null ? [] : startChildBlocks(holder);
      taken.push({
        sent: blocks.slice(from, from + stretch.sent),
        blocks: coreBlocks.slice(stretch.from, stretch.to).map((block) => inGeneration(block, to)),
      });
    }
    blocks.forEach((block, index) => {
      if (replaced.some((range) => index >= range.from && index < range.to)) return;
      const before = replaced.filter((range) => range.to <= index).at(-1);
      const position = index + (before?.shift ?? 0);
      const key = parent === null ? `b${position}` : `${parent}.${position}`;
      const old = keyOf(block);
      if (old !== withGeneration(key, start.generation)) moved = true;
      const named = withGeneration(key, to);
      byNode.set(block, named);
      if (old !== null && !byKey.has(old)) byKey.set(old, named);
      count(block, key);
    });
  };
  count(sent, null);
  // A keyed node that wasn't counted, such as an empty paragraph Enter split off, loses its key:
  // in a start document, a key means a block Core has.
  const uncounted = new WeakSet<ProseMirrorNode>();
  const takenNodes = new Set(taken.flatMap((stretch) => stretch.sent));
  sent.descendants((node) => {
    if (takenNodes.has(node)) return false;
    if (keyOf(node) !== null && !byNode.has(node)) {
      uncounted.add(node);
      moved = true;
    }
    return true;
  });
  return moved ? { from: start.generation, to, byNode, byKey, uncounted, taken } : null;
}

/** A block of Core's document with its keys counted in `generation`. */
function inGeneration(block: ProseMirrorNode, generation: number): ProseMirrorNode {
  if (block.isText) return block;
  const children: ProseMirrorNode[] = [];
  block.forEach((child) => children.push(inGeneration(child, generation)));
  const key = keyOf(block);
  const attrs =
    key === null ? block.attrs : { ...block.attrs, key: withGeneration(key, generation) };
  return block.type.create(attrs, children, block.marks);
}

/**
 * Applies `renamed` to `transform`'s document. A block gets its new key by its node when the save
 * sent it, or by its old key when it changed since; a key of another generation, or one the save
 * didn't count, goes. Core's blocks replace the ones it reads differently. It's done in steps so
 * the cursor and undo follow, and `written` and `held` follow each block to its new node.
 */
export function relabel(
  transform: Transform,
  renamed: Renamed,
  written?: Written,
  held?: Held,
): void {
  const doc = transform.doc;
  // A transform can already hold an earlier rename's steps: `doc` maps only through the steps
  // after them.
  const since = transform.steps.length;
  const schema: Schema = doc.type.schema;
  const takenNodes = new Map<ProseMirrorNode, number>();
  renamed.taken.forEach((stretch, index) =>
    stretch.sent.forEach((node) => takenNodes.set(node, index)),
  );
  const found = renamed.taken.map(() => ({ from: Infinity, to: -Infinity, count: 0 }));
  const keys: { position: number; key: string | null }[] = [];
  doc.descendants((node, position) => {
    const stretch = takenNodes.get(node);
    if (stretch !== undefined) {
      const range = found[stretch]!;
      range.from = Math.min(range.from, position);
      range.to = Math.max(range.to, position + node.nodeSize);
      range.count++;
      return false;
    }
    const key = keyOf(node);
    if (key === null) {
      // A block new in the sent document gets its first key.
      const named = renamed.byNode.get(node);
      if (named !== undefined) keys.push({ position, key: named });
      return true;
    }
    const named = renamed.uncounted.has(node)
      ? null
      : (renamed.byNode.get(node) ??
        (generationOf(key) === renamed.from ? renamed.byKey.get(key) : undefined) ??
        null);
    if (named !== key) keys.push({ position, key: named });
    return true;
  });
  for (const { position, key } of keys) transform.setNodeAttribute(position, "key", key);
  if (written) carryWritten(doc, transform, written, since);
  held?.carry(doc, transform, since);
  // Take a stretch only where every block sent in it is still there as sent, so later typing
  // stays for the next save. Last to first, so each range's positions hold.
  found
    .map((range, index) => ({ ...range, stretch: renamed.taken[index]! }))
    .filter((range) => range.count > 0 && range.count === range.stretch.sent.length)
    .sort((left, right) => right.from - left.from)
    .forEach((range) =>
      transform.replaceWith(
        range.from,
        range.to,
        range.stretch.blocks.map((block) => schema.nodeFromJSON(block.toJSON())),
      ),
    );
}

/**
 * A block whose key changed is a new node, and so is every block around it. Each block `written`
 * knows in `before` (the document at step `since`) keeps its text under the node now at its place,
 * unless the transform replaced it.
 */
function carryWritten(
  before: ProseMirrorNode,
  transform: Transform,
  written: Written,
  since: number,
): void {
  const mapping = transform.mapping.slice(since);
  before.descendants((node, position) => {
    const as = written.known(node);
    if (as === undefined) return true;
    const mapped = mapping.mapResult(position, 1);
    const now = mapped.deleted ? null : transform.doc.nodeAt(mapped.pos);
    if (now && now.type === node.type && now.content.eq(node.content)) written.set(now, as);
    return true;
  });
}

/** The text with `change` made. */
export const withChange = (text: string, change: TextChange) =>
  text.slice(0, change.from) + change.text + text.slice(change.to);

/** A save Core didn't take, with its answer. Nothing was written. */
export class PageSaveError extends Error {
  override name = "PageSaveError";

  constructor(readonly answer: PageSaveAnswer) {
    super(`The save was answered "${answer.status}".`);
  }
}

/** A block Core wouldn't take: the editor's blocks the edit had, and why. */
export type RefusedBlock = {
  nodes: ProseMirrorNode[];
  reason: Exclude<EditRefusalReason, "cannot-write">;
};

/** Why part of a save stayed unsaved: the blocks Core refused. Carried by a `PartialSave`. */
export class PageRefusal {
  constructor(readonly refused: RefusedBlock[]) {}
}

/**
 * `doc` with each of `spans` put back as it was in the start document, so a save sends it without
 * those edits. Null when a span's place can't be found.
 */
export function withoutEdits(doc: ProseMirrorNode, spans: EditSpan[]): ProseMirrorNode | null {
  const positions = new Map<ProseMirrorNode, number>();
  doc.descendants((node, position) => {
    positions.set(node, position);
    return true;
  });
  const ranges: { from: number; to: number; start: ProseMirrorNode[] }[] = [];
  for (const span of spans) {
    const first = span.current[0];
    const last = span.current.at(-1);
    if (first !== undefined && last !== undefined) {
      const from = positions.get(first);
      const lastAt = positions.get(last);
      if (from === undefined || lastAt === undefined) return null;
      ranges.push({ from, to: lastAt + last.nodeSize, start: span.start });
      continue;
    }
    // An edit that only removed: the start blocks go back between its neighbors.
    const before = span.before === null ? undefined : positions.get(span.before);
    const after = span.after === null ? undefined : positions.get(span.after);
    const at =
      before !== undefined && span.before !== null
        ? before + span.before.nodeSize
        : (after ?? (span.before === null && span.after === null ? 0 : undefined));
    if (at === undefined) return null;
    ranges.push({ from: at, to: at, start: span.start });
  }
  const transform = new Transform(doc);
  ranges
    .sort((left, right) => right.from - left.from)
    .forEach((range) => transform.replaceWith(range.from, range.to, range.start));
  return transform.doc;
}

/** Every item, or null when one wasn't found. */
function allFound<T>(items: (T | undefined)[]): T[] | null {
  const found = items.filter((item): item is T => item !== undefined);
  return found.length === items.length ? found : null;
}

/**
 * Leaves a held edit out of `doc` only while its blocks are all there, side by side and as they
 * were, and its start blocks are all in `startDoc`, unclaimed. Any other is let go: sent as typed,
 * it can only change those blocks, never drop one. Also answers the blocks left out, with why.
 */
function withoutHeld(
  doc: ProseMirrorNode,
  startDoc: ProseMirrorNode,
  held: Held,
): { doc: ProseMirrorNode; left: RefusedBlock[] } {
  if (held.size === 0) return { doc, left: [] };
  const positions = new Map<ProseMirrorNode, number>();
  doc.descendants((node, position) => {
    if (!positions.has(node)) positions.set(node, position);
    return true;
  });
  const inStart = new Set<ProseMirrorNode>();
  startDoc.descendants((node) => {
    inStart.add(node);
    return true;
  });
  /**
   * Where a held removal's start blocks go back: after the block above it or, when that one
   * changed, before the block below it.
   */
  const removedAt = (group: HeldGroup): number | undefined => {
    const above = group.before && [...group.before].find((node) => positions.has(node));
    const aboveAt = above ? positions.get(above) : undefined;
    if (above && aboveAt !== undefined) return aboveAt + above.nodeSize;
    const below = group.after && [...group.after].find((node) => positions.has(node));
    return below ? positions.get(below) : undefined;
  };
  const kept = new Set<(typeof held.groups)[number]>();
  const claimedStart = new Set<ProseMirrorNode>();
  const ranges: { from: number; to: number; start: ProseMirrorNode[] }[] = [];
  const left: RefusedBlock[] = [];
  for (const group of held.groups) {
    const found = allFound(
      group.nodes.map((slot) => [...slot].find((node) => positions.has(node))),
    );
    const startFound = allFound(
      group.start.map((slot) => [...slot].find((node) => inStart.has(node))),
    );
    const from =
      found === null ? undefined : found.length > 0 ? positions.get(found[0]!) : removedAt(group);
    if (found === null || startFound === null || from === undefined) continue;
    // Side by side, so the run between the first and the last holds nothing else.
    let to = from;
    let together = true;
    for (const node of found) {
      if (positions.get(node) !== to) together = false;
      to += node.nodeSize;
    }
    const overlaps = ranges.some((range) => from < range.to && range.from < to);
    if (!together || overlaps || startFound.some((node) => claimedStart.has(node))) continue;
    startFound.forEach((node) => claimedStart.add(node));
    kept.add(group);
    ranges.push({ from, to, start: startFound });
    left.push({ nodes: found, reason: group.reason });
  }
  held.keepOnly(kept);
  if (ranges.length === 0) return { doc, left };
  const transform = new Transform(doc);
  ranges
    .sort((first, second) => second.from - first.from)
    .forEach((range) => transform.replaceWith(range.from, range.to, range.start));
  return { doc: transform.doc, left };
}

/** How a save reaches Core, and reads the Page again when Core reads part of it differently. */
export type PageSaveIo = {
  send(nestId: string, body: PageSaveBody): Promise<PageSaveAnswer>;
  read(nestId: string, path: string): Promise<PageDocument>;
  /** A Page document as an editor document, in `schema`. */
  toEditor(document: PageDocument, schema: Schema): ProseMirrorNode;
};

/** How often a save goes again when the file keeps changing between Core's read and write. */
const CHANGED_AGAIN_TRIES = 3;
/** How often a save leaves out edits Core refused and goes again. */
const REFUSED_TRIES = 3;

/**
 * `doc`, made on `start`, as it would be on `latest`: the renames since applied in turn. Null when
 * `start` is older than the renames kept.
 */
function onLatest(
  doc: ProseMirrorNode,
  start: PageStart,
  latest: PageStart,
): ProseMirrorNode | null {
  if (start === latest || start.generation === latest.generation) return doc;
  const renames = latest.renames.filter((renamed) => renamed.from >= start.generation);
  if (renames[0]?.from !== start.generation) return null;
  const transform = new Transform(doc);
  renames.forEach((renamed) => relabel(transform, renamed, latest.written, latest.held));
  return transform.doc;
}

/**
 * What a save sends: the start it goes from (`latest`, or `start` when the changes are too old to
 * count forward), the document, and how to count its edits. `leaveOutHeld` leaves out refused
 * blocks nobody changed since, so the blocks beside them save.
 */
function draftSave(
  changes: ProseMirrorNode,
  start: PageStart,
  latest: PageStart,
  { leaveOutHeld }: { leaveOutHeld: boolean },
) {
  const onStart = onLatest(changes, start, latest);
  // Too old to count forward: the edits go from the start they were made on, and Core merges.
  const from = onStart === null ? start : latest;
  // An empty paragraph Core sent and the editor still has as sent is one a save sends.
  let startBlock: ((key: string) => ProseMirrorNode | undefined) | null = null;
  const doc = listsAsWritten(onStart ?? changes, (paragraph) => {
    const key = keyOf(paragraph);
    if (key === null) return false;
    startBlock ??= blocksByKey(from.doc);
    const block = startBlock(key);
    return block !== undefined && (block === paragraph || block.eq(paragraph));
  });
  const none: RefusedBlock[] = [];
  const withoutRefused = leaveOutHeld
    ? withoutHeld(doc, from.doc, latest.held)
    : { doc, left: none };
  const editsOf = (current: ProseMirrorNode) => {
    // Each block goes back as it was read once at most in a save.
    const used = new Set<{ text: string; front: string }>();
    const spans: EditSpan[] = [];
    const edits = coreEdits(
      pageEditsSince(
        from.doc,
        current,
        (node) => {
          const source = latest.written.get(node);
          if (source === undefined || used.has(source)) return undefined;
          used.add(source);
          return source;
        },
        spans,
      ),
    );
    return { edits, spans };
  };
  return { from, sent: withoutRefused.doc, leftOut: withoutRefused.left, editsOf };
}

/**
 * Every unsaved edit, refused blocks included, and the start they go from: a restore sends them
 * all at once.
 */
export function unsavedEdits(
  changes: ProseMirrorNode,
  start: PageStart,
  latest: PageStart,
): { from: PageStart; edits: PageEdit[] } {
  const draft = draftSave(changes, start, latest, { leaveOutHeld: false });
  return { from: draft.from, edits: draft.editsOf(draft.sent).edits };
}

/**
 * Saves `changes`, made on `start`, and answers the start that follows. `latest` is the newest
 * start, for changes made on an older one. Throws `PageSaveError` when Core doesn't take the save,
 * as when it can't write a block; nothing was written then.
 *
 * Other refused edits are left out and the rest goes again, then it throws a `PartialSave` with the
 * start the rest reached and a `PageRefusal`. Refused blocks stay held: later saves leave them out
 * while they're unchanged and still throw a `PartialSave`, until `includeHeld` (Ctrl/⌘+S) tries
 * them again. `saveAnyway` saves a read-only file all the same.
 */
export async function savePage(
  changes: ProseMirrorNode,
  start: PageStart,
  latest: PageStart,
  io: PageSaveIo,
  { saveAnyway = false, includeHeld = false }: { saveAnyway?: boolean; includeHeld?: boolean } = {},
): Promise<PageStart> {
  const held = latest.held;
  if (includeHeld) held.clear();
  const draft = draftSave(changes, start, latest, { leaveOutHeld: true });
  const { from, leftOut } = draft;
  let sent = draft.sent;
  let spans: EditSpan[] = [];
  const editsOf = (current: ProseMirrorNode) => {
    const counted = draft.editsOf(current);
    spans = counted.spans;
    return counted.edits;
  };
  const edits = editsOf(sent);
  if (edits.length === 0) {
    if (leftOut.length > 0) throw new PartialSave(latest, new PageRefusal(leftOut));
    return latest;
  }
  let body: PageSaveBody = { path: from.path, id: from.id, revision: from.revision, edits };
  if (saveAnyway) body = { ...body, saveAnyway: true };
  // Core can’t read the editor’s revision from the merged file. Send its text now because
  // a closing tab may not be able to answer a second request for it.
  if (from.answer !== null && from.answer.revision !== from.revision) {
    body = { ...body, startText: from.text, startBom: from.bom };
  }
  const carried = keptBeforeOf(from.answer);
  if (carried !== null) body = { ...body, keptBefore: carried.keptBefore };
  const refused: RefusedBlock[] = [];
  let changedAgain = 0;
  let refusals = 0;
  let readAgain = false;
  for (;;) {
    const answer = await io.send(from.nestId, body);
    if (answer.status === "saved") {
      const next = await afterSave(sent, from, latest, answer, io, carried);
      const notSaved = [...refused, ...leftOut];
      if (notSaved.length > 0) throw new PartialSave(next, new PageRefusal(notSaved));
      return next;
    }
    if (answer.status === "send-start-text" && body.startText === undefined) {
      body = { ...body, startText: from.text, startBom: from.bom };
    } else if (answer.status === "start-text-mismatch" && !readAgain) {
      // The kept start text doesn't give its revision. Read the file again and send its text if
      // it's still at that revision; otherwise the save fails and the edits stay unsaved.
      readAgain = true;
      const fresh = await io.read(from.nestId, from.path);
      if (fresh.revision !== from.revision) throw new PageSaveError(answer);
      body = { ...body, startText: fresh.text, startBom: fresh.bom };
    } else if (answer.status === "changed-again" && ++changedAgain < CHANGED_AGAIN_TRIES) {
      continue;
    } else if (
      answer.status === "refused" &&
      ++refusals <= REFUSED_TRIES &&
      answer.refused.every((refusal) => refusal.reason !== "cannot-write")
    ) {
      const out = answer.refused.flatMap((refusal) => {
        const span = spans[refusal.edit];
        return span === undefined ? [] : [{ span, reason: refusal.reason }];
      });
      const left = withoutEdits(
        sent,
        out.map(({ span }) => span),
      );
      if (left === null || out.length !== answer.refused.length) throw new PageSaveError(answer);
      for (const { span, reason } of out) {
        if (reason === "cannot-write") continue;
        refused.push({ nodes: span.current, reason });
        held.hold(span.current, span.start, reason, span);
      }
      sent = left;
      const rest = editsOf(sent);
      // Nothing left to send: the file stays as it was.
      if (rest.length === 0) {
        throw new PartialSave(latest, new PageRefusal([...refused, ...leftOut]));
      }
      body = { ...body, edits: rest };
    } else {
      throw new PageSaveError(answer);
    }
  }
}

/** The bounds of what a save carries, as Core's API checks them. */
const KEPT_BEFORE_LIMITS: KeptBeforeLimits = { pairs: 100, keys: 100, keyLength: 64 };

/** What a save carries of its start's pairs, and how many it left out past the bounds. */
type Carried = { keptBefore: KeptBefore; pairs: number; leftOut: number };

const keptBothRows = (rows: MergeReport["tableRows"][number]["rows"]) =>
  rows.filter((row) => row.kind === "kept-both").length;

/**
 * If the editor reads a newer revision, none of the saved positions are reliable. Count the block
 * and row pairs along with any pairs we already couldn't locate.
 */
export function pairsNotMarkable(answer: NonNullable<PageStart["answer"]>): number {
  return (
    answer.keptBoth.length +
    answer.tableRows.reduce((sum, { rows }) => sum + keptBothRows(rows), 0) +
    answer.keptBeforeUnplaced
  );
}

/**
 * Send pairs the editor hasn't shown yet, using the keys from the last saved revision. Core maps
 * those keys to the next revision. Count pairs beyond the request limits as unplaced.
 */
function keptBeforeOf(answer: PageStart["answer"]): Carried | null {
  if (answer === null || (answer.keptBoth.length === 0 && answer.tableRows.length === 0)) {
    return null;
  }
  const fits = (keys: readonly string[]) =>
    keys.length <= KEPT_BEFORE_LIMITS.keys &&
    keys.every((key) => key.length <= KEPT_BEFORE_LIMITS.keyLength);
  const keptBoth = answer.keptBoth
    .filter(({ theirs, mine }) => fits(theirs) && fits(mine))
    .slice(0, KEPT_BEFORE_LIMITS.pairs);
  // Only rows with both versions still need a decision on the next save.
  const tableRows = answer.tableRows
    .map(({ table, rows }) => ({ table, rows: rows.filter((row) => row.kind === "kept-both") }))
    .filter(
      ({ table, rows }) =>
        rows.length > 0 && fits([table]) && rows.length <= KEPT_BEFORE_LIMITS.keys,
    )
    .slice(0, KEPT_BEFORE_LIMITS.pairs);
  const count = (pairs: typeof keptBoth, tables: MergeReport["tableRows"]) =>
    pairs.length + tables.reduce((sum, { rows }) => sum + keptBothRows(rows), 0);
  const pairs = count(keptBoth, tableRows);
  const leftOut = count(answer.keptBoth, answer.tableRows) - pairs;
  if (pairs === 0 && leftOut === 0) return null;
  return {
    keptBefore: { revision: answer.revision, keptBoth, tableRows },
    pairs,
    leftOut,
  };
}

/** Treat a missing or invalid count from the server as zero. */
const countOf = (counted: unknown): number =>
  typeof counted === "number" && Number.isSafeInteger(counted) && counted > 0 ? counted : 0;

/**
 * The pairs not placed after a save: the start's, those left out, and those Core counted. A Core
 * that doesn't answer the count didn't carry them, so all it was sent count.
 */
function unplacedAfter(
  before: PageStart["answer"],
  carried: Carried | null,
  counted: unknown,
): number {
  const earlier = before?.keptBeforeUnplaced ?? 0;
  if (carried === null) return earlier;
  const core =
    typeof counted === "number" && Number.isSafeInteger(counted) && counted >= 0
      ? Math.min(counted, carried.pairs)
      : carried.pairs;
  return earlier + carried.leftOut + core;
}

async function afterSave(
  sent: ProseMirrorNode,
  from: PageStart,
  latest: PageStart,
  answer: Extract<PageSaveAnswer, { status: "saved" }>,
  io: PageSaveIo,
  carried: Carried | null,
): Promise<PageStart> {
  // Keep the next edit relative to the blocks the editor sent until the queue drains and
  // we read the merged file. Fall back to the file if the server omits `own` or a required document.
  const own =
    answer.own !== undefined &&
    (answer.own.retake.length === 0 || answer.own.document !== undefined)
      ? answer.own
      : undefined;
  const retake = own?.retake ?? answer.retake;
  const core =
    retake.length === 0
      ? null
      : io.toEditor(own?.document ?? (await io.read(answer.nestId, answer.path)), sent.type.schema);
  // Edits from an older start count anew past the newest generation, so no key repeats one.
  const renamed = renameKeys(sent, from, retake, core, {
    to: latest.generation + 1,
    always: from !== latest && from.generation !== latest.generation,
  });
  let doc = sent;
  if (renamed !== null) {
    const transform = new Transform(sent);
    relabel(transform, renamed, latest.written, latest.held);
    doc = transform.doc;
  }
  const keptBothUnmarked = countOf(answer.report.keptBothUnmarked);
  return {
    nestId: answer.nestId,
    path: answer.path,
    id: from.id,
    revision: own?.revision ?? answer.revision,
    text: withChange(from.text, own?.change ?? answer.change),
    bom: from.bom,
    doc,
    generation: renamed?.to ?? latest.generation,
    renames: renamed === null ? latest.renames : [...latest.renames, renamed].slice(-KEPT_RENAMES),
    answer: {
      revision: answer.revision,
      fromOutside: answer.report.fromOutside,
      kept: [...answer.report.kept, ...answer.report.keptAgainstDelete],
      keptBoth: answer.report.keptBoth,
      tableRows: answer.report.tableRows,
      keptBothUnmarked,
      keptBeforeUnplaced:
        unplacedAfter(from.answer, carried, answer.report.keptBeforeUnplaced) + keptBothUnmarked,
    },
    written: latest.written,
    held: latest.held,
  };
}
