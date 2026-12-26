import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { LIST_TYPES } from "./page-schema";
import { bringPairIntoView, clearRoom } from "./pair-scroll";

/**
 * Both versions saved: where the same words changed here and elsewhere, Core keeps theirs, and mine
 * right after it (`MergeReport.keptBoth`). Each side gets a band and a tag, and the pair a toast
 * (`kept-pair-toasts.ts`) whose buttons remove one side through a normal edit. Editing or removing
 * either side, or closing the toast, drops the pair. The cursor's pair comes first, then from the
 * top down. The front pair, or the one a toast is pointed at, is scrolled into view, and gets a
 * border when two or more show.
 */

export type Side = "theirs" | "mine";

/** A pair, by the places of its blocks now. */
export type KeptPair = { id: number; theirs: number[]; mine: number[] };

type Mark = { pair: number; side: Side; content: Fragment };

type State = {
  decorations: DecorationSet;
  /** The pairs, front first. */
  order: number[];
  /** The pair a toast is pointed at, if any. */
  pointed: number | null;
  /** The pair that has the border now: none while fewer than two show. */
  asked: number | null;
};

export const keptPairsKey = new PluginKey<State>("nidoKeptPairs");

type Meta =
  { mark: { theirs: number[]; mine: number[] }[] } | { drop: number } | { ask: number | null };

const isPlaces = (value: unknown): value is number[] =>
  Array.isArray(value) && value.every((at) => typeof at === "number");

function metaOf(transaction: Transaction): Meta | null {
  const meta: unknown = transaction.getMeta(keptPairsKey);
  if (typeof meta !== "object" || meta === null) return null;
  if ("drop" in meta && typeof meta.drop === "number") return { drop: meta.drop };
  if ("ask" in meta && (meta.ask === null || typeof meta.ask === "number")) {
    return { ask: meta.ask };
  }
  if ("mark" in meta && Array.isArray(meta.mark)) {
    const pairs: { theirs: number[]; mine: number[] }[] = [];
    for (const value of meta.mark) {
      const pair: unknown = value;
      if (typeof pair !== "object" || pair === null) continue;
      if ("theirs" in pair && "mine" in pair && isPlaces(pair.theirs) && isPlaces(pair.mine)) {
        pairs.push({ theirs: pair.theirs, mine: pair.mine });
      }
    }
    return { mark: pairs };
  }
  return null;
}

const isMark = (spec: unknown): spec is Mark =>
  typeof spec === "object" &&
  spec !== null &&
  "pair" in spec &&
  typeof spec.pair === "number" &&
  "side" in spec &&
  (spec.side === "theirs" || spec.side === "mine");

/** Each mark of `decorations` with its place, in the order of the Page. */
function marksIn(decorations: DecorationSet): { from: number; to: number; mark: Mark }[] {
  return decorations
    .find()
    .flatMap((decoration) => {
      const spec: unknown = decoration.spec;
      return isMark(spec) ? [{ from: decoration.from, to: decoration.to, mark: spec }] : [];
    })
    .sort((a, b) => a.from - b.from);
}

/** The band on one block, its classes saying which side it is and whether its pair is asked. */
const band = (from: number, to: number, mark: Mark, asked: number | null) =>
  Decoration.node(
    from,
    to,
    {
      class: `nido-kept nido-kept-${mark.side}${mark.pair === asked ? " nido-kept-asked" : ""}`,
    },
    mark,
  );

let pairs = 0;

function apply(transaction: Transaction, previous: State): State {
  const { doc } = transaction;
  let marks = marksIn(previous.decorations.map(transaction.mapping, doc));
  let { order, pointed } = previous;
  const meta = metaOf(transaction);

  if (meta && "mark" in meta) {
    const added: { id: number; first: number; cursor: boolean }[] = [];
    const { from } = transaction.selection;
    for (const { theirs, mine } of meta.mark) {
      const id = ++pairs;
      const sides: [Side, number[]][] = [
        ["theirs", theirs],
        ["mine", mine],
      ];
      const placed: typeof marks = [];
      for (const [side, places] of sides) {
        for (const at of places) {
          const node = doc.nodeAt(at);
          if (node === null || !node.isBlock) continue;
          placed.push({
            from: at,
            to: at + node.nodeSize,
            mark: { pair: id, side, content: node.content },
          });
        }
      }
      if (!placed.some(({ mark }) => mark.side === "theirs")) continue;
      if (!placed.some(({ mark }) => mark.side === "mine")) continue;
      marks.push(...placed);
      added.push({
        id,
        first: Math.min(...placed.map((place) => place.from)),
        cursor: placed.some((place) => place.from <= from && from <= place.to),
      });
    }
    // New pairs go in front of those already shown, as their toasts do: the pair with the cursor
    // first, then from the top down.
    added.sort((a, b) => Number(b.cursor) - Number(a.cursor) || a.first - b.first);
    order = [...added.map(({ id }) => id), ...order];
  }

  // A pair goes when either side is edited or removed elsewhere than by a save's own keys.
  const gone = new Set<number>();
  if (meta && "drop" in meta) gone.add(meta.drop);
  if (transaction.docChanged) {
    for (const { from, mark } of marks) {
      const node: ProseMirrorNode | null = doc.nodeAt(from);
      if (node === null || !node.content.eq(mark.content)) gone.add(mark.pair);
    }
  }
  const sides = new Map<number, Set<Side>>();
  for (const { mark } of marks) {
    const found = sides.get(mark.pair) ?? new Set<Side>();
    found.add(mark.side);
    sides.set(mark.pair, found);
  }
  for (const id of order) if (sides.get(id)?.size !== 2) gone.add(id);
  if (gone.size > 0) {
    marks = marks.filter(({ mark }) => !gone.has(mark.pair));
    order = order.filter((id) => !gone.has(id));
  }

  if (meta && "ask" in meta) pointed = meta.ask;
  if (pointed !== null && !order.includes(pointed)) pointed = null;
  const asked = order.length < 2 ? null : (pointed ?? order[0] ?? null);

  const unchanged =
    !transaction.docChanged && meta === null && gone.size === 0 && asked === previous.asked;
  if (unchanged) return previous;
  const decorations = DecorationSet.create(
    doc,
    marks.map(({ from, to, mark }) => band(from, to, mark, asked)),
  );
  return { decorations, order, pointed, asked };
}

/** Marks the pairs a save kept, by the places of their blocks in `transaction`'s document. */
export const markPairs = (
  transaction: Transaction,
  places: { theirs: number[]; mine: number[] }[],
): Transaction =>
  places.length === 0
    ? transaction
    : transaction.setMeta(keptPairsKey, { mark: places } satisfies Meta);

/** Drops a pair's marks, as closing its toast does. */
export const dropPair = (transaction: Transaction, id: number): Transaction =>
  transaction.setMeta(keptPairsKey, { drop: id } satisfies Meta).setMeta("addToHistory", false);

/** Gives the border to the pair a toast is pointed at, or back to the front one with null. */
export const askPair = (transaction: Transaction, id: number | null): Transaction =>
  transaction.setMeta(keptPairsKey, { ask: id } satisfies Meta).setMeta("addToHistory", false);

/** The pairs, front first, by the places of their blocks now. */
export function pairsOf(state: EditorState): KeptPair[] {
  const current = keptPairsKey.getState(state);
  if (!current) return [];
  const byPair = new Map<number, KeptPair>();
  for (const id of current.order) byPair.set(id, { id, theirs: [], mine: [] });
  for (const { from, mark } of marksIn(current.decorations)) {
    byPair.get(mark.pair)?.[mark.side].push(from);
  }
  return [...byPair.values()];
}

const ITEMS = new Set(["listItem", "taskItem"]);

/** A block as plain data, without the attributes that follow its place in the file. */
const wordsOf = (block: ProseMirrorNode) =>
  JSON.stringify(block.toJSON(), (name, value: unknown) =>
    name === "key" || name === "range" ? undefined : value,
  );

/** An item's own line, as plain data: what tells two items apart in a list. */
const lineOf = (item: ProseMirrorNode) => (item.firstChild ? wordsOf(item.firstChild) : "");

/**
 * Returns `kept` with what's under `other` that it lacks. Items match by their own line, once each,
 * and merge the same way, so an item `other` has twice stays twice. Everything unmatched is added
 * after what `kept` has, and nothing `kept` holds goes.
 */
function withUnder(kept: ProseMirrorNode, other: ProseMirrorNode): ProseMirrorNode {
  const children: ProseMirrorNode[] = [];
  kept.forEach((child) => children.push(child));
  /** The kept item's lists' items, by their list and place in it, not yet matched. */
  const free: { list: number; at: number }[] = [];
  children.forEach((child, list) => {
    if (LIST_TYPES.includes(child.type.name)) {
      child.forEach((_entry, _offset, at) => free.push({ list, at }));
    }
  });
  const items = (list: number) => {
    const entries: ProseMirrorNode[] = [];
    children[list]!.forEach((entry) => entries.push(entry));
    return entries;
  };
  other.forEach((child, _offset, index) => {
    if (index === 0) return;
    if (!LIST_TYPES.includes(child.type.name)) {
      if (!children.some((own) => wordsOf(own) === wordsOf(child))) children.push(child);
      return;
    }
    const missing: ProseMirrorNode[] = [];
    child.forEach((entry) => {
      const found = free.findIndex(
        ({ list, at }) =>
          children[list]!.type === child.type && lineOf(items(list)[at]!) === lineOf(entry),
      );
      if (found === -1) {
        missing.push(entry);
        return;
      }
      const { list, at } = free[found]!;
      free.splice(found, 1);
      const entries = items(list);
      entries[at] = withUnder(entries[at]!, entry);
      children[list] = children[list]!.copy(Fragment.from(entries));
    });
    if (missing.length === 0) return;
    // Into the kept item's own list of that kind when it has one, else as a list of its own.
    const last = children.length > 1 ? children.length - 1 : -1;
    if (last > 0 && children[last]!.type === child.type) {
      children[last] = children[last]!.copy(Fragment.from([...items(last), ...missing]));
    } else {
      children.push(child.copy(Fragment.from(missing)));
    }
  });
  return kept.copy(Fragment.from(children));
}

/**
 * Keeps one side by removing the other's blocks, as an edit that saves and undoes like any other.
 * What's under a removed list item goes to the kept item (`withUnder`), so words neither side
 * changed aren't lost. Null when the pair is gone.
 */
export function keepEdit(state: EditorState, id: number, keep: Side): Transaction | null {
  const pair = pairsOf(state).find((shown) => shown.id === id);
  if (!pair) return null;
  const { doc } = state;
  const other = keep === "mine" ? pair.theirs : pair.mine;
  const transaction = state.tr;
  const target = (keep === "mine" ? pair.mine : pair.theirs)
    .map((at) => ({ at, node: doc.nodeAt(at) }))
    .find(({ node }) => node !== null && ITEMS.has(node.type.name));
  if (target?.node) {
    let kept = target.node;
    for (const at of other) {
      const node = doc.nodeAt(at);
      if (node !== null && ITEMS.has(node.type.name)) kept = withUnder(kept, node);
    }
    if (kept !== target.node) {
      transaction.replaceWith(target.at, target.at + target.node.nodeSize, kept);
    }
  }
  for (const at of [...other].sort((a, b) => b - a)) {
    const node = doc.nodeAt(at);
    if (node === null) continue;
    transaction.delete(transaction.mapping.map(at), transaction.mapping.map(at + node.nodeSize));
  }
  return transaction;
}

/**
 * `bringIntoView` asks where the pair's blocks are as it works, because edits can move them
 * meanwhile. A test can pass its own.
 */
export const keptPairs = ({
  bringIntoView = bringPairIntoView,
}: { bringIntoView?: (view: EditorView, places: () => number[]) => void } = {}) =>
  new Plugin<State>({
    key: keptPairsKey,
    state: {
      init: () => ({ decorations: DecorationSet.empty, order: [], pointed: null, asked: null }),
      apply,
    },
    view: () => ({
      update: (view, previous) => {
        const now = keptPairsKey.getState(view.state);
        const before = keptPairsKey.getState(previous);
        const front = now?.pointed ?? now?.order[0] ?? null;
        const was = before?.pointed ?? before?.order[0] ?? null;
        if (front !== null && front !== was) {
          const pair = pairsOf(view.state).find((shown) => shown.id === front);
          if (pair)
            bringIntoView(view, () => {
              const now = pairsOf(view.state).find((shown) => shown.id === front);
              return now ? [...now.theirs, ...now.mine].sort((a, b) => a - b) : [];
            });
        }
        if (now?.order.length === 0 && before?.order.length !== 0) clearRoom(view);
      },
    }),
    props: {
      decorations: (state) => keptPairsKey.getState(state)?.decorations,
    },
  });
