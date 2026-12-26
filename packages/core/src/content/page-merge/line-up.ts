import { diffArrays } from "diff";
import { pagePieces, type PagePiece } from "./page-pieces.js";

/** What happened outside to one piece of the start text. Indexes are into `PageLineUp.current`. */
export type StartPieceResult =
  /**
   * `moved` means the piece is now in another order, list, list item or quote. Past the limit
   * (`PageLineUp.limitReached`) the order isn't compared, so every match is `moved`.
   */
  | { status: "unchanged"; current: number; moved: boolean }
  /** It was the one piece between two unchanged neighbors, and one piece of its kind replaced it. */
  | { status: "changed-outside"; current: number }
  /**
   * It's gone, and nothing new took its place. `after` is the current piece right before where it
   * was, or null at the top. Past the limit, it's where the nearest earlier start piece that was
   * found is now.
   */
  | { status: "deleted-outside"; after: number | null }
  /**
   * The new pieces in this stretch appear in both `current` and `PageLineUp.added`. When every
   * original piece has a clear match in order, `inItsPlace` identifies its other version.
   * `allSure` checks equal counts. `sureAmongMore` allows extra pieces between matches or at
   * either end.
   */
  | { status: "cant-place"; after: number | null; current: number[]; inItsPlace?: number };

export type PageLineUp = {
  start: PagePiece[];
  current: PagePiece[];
  /** One for each piece of `start`, in the same order. */
  results: StartPieceResult[];
  /** The current pieces that aren't any start piece, including those that are `cant-place`. */
  added: number[];
  /** The comparison gave up at `maxChanges`: the whole text was one changed place. */
  limitReached: boolean;
};

const keyOf = (piece: PagePiece) => `${piece.kind}\u0000${piece.text}`;

/**
 * A count, not a clock, so the same pair always gets the same answer. Past it, the whole text is
 * one changed place.
 */
export const MAX_CHANGES = 2000;

export type LineUpOptions = { maxChanges?: number };

/** For "changed outside", a list item and a task are one kind: ticking a box adds or drops `[ ]`. */
const ruleKind = (piece: PagePiece) => (piece.kind === "task-item" ? "list-item" : piece.kind);

/** A changed place: start pieces that left and current pieces that arrived between two kept ones. */
type Hunk = { start: number[]; current: number[]; at: number };

/**
 * Pieces match by kind and text, first in order, then as moves. Among identical pieces, the match
 * may pick another twin than a person would. A piece is "changed outside" only when it alone left
 * a place and one piece of its kind alone arrived there; a task and a list item are one kind. Past
 * `maxChanges`, identical pieces still match, as moved, and the rest can't be placed, each after
 * the nearest earlier match. Frontmatter is never compared, so writing an ID into it changes
 * nothing here.
 */
export function lineUpPage(
  startText: string,
  currentText: string,
  { maxChanges = MAX_CHANGES }: LineUpOptions = {},
): PageLineUp {
  const start = pagePieces(startText);
  const current = pagePieces(currentText);
  const lined = lineUpKeys(start.map(keyOf), current.map(keyOf), {
    maxChanges,
    sameKind: (from, to) => ruleKind(start[from]!) === ruleKind(current[to]!),
  });
  const { results, reordered } = lined;
  const partner = results.map((result) =>
    result.status === "unchanged" ? result.current : undefined,
  );
  const moved = placesChanged(start, current, results, partner, reordered);
  for (let index = 0; index < start.length; index++) {
    const result = results[index]!;
    if (result.status !== "unchanged" || result.moved) continue;
    results[index] = { ...result, moved: moved(index, result.current) };
  }
  return { start, current, results, added: lined.added, limitReached: lined.limitReached };
}

/** Two sequences lined up by key: what happened to each start item, by the rules of `lineUpPage`. */
export type KeyLineUp = {
  /** One for each start item. `moved` on an unchanged one says only that its order changed. */
  results: StartPieceResult[];
  /** The current items that aren't any start item, including those that are `cant-place`. */
  added: number[];
  /** Start items found again only out of order. */
  reordered: Set<number>;
  limitReached: boolean;
};

/**
 * Matches keys in order first, then as moves, by `lineUpPage`'s rules. An item is "changed
 * outside" only when it alone was replaced by one item alone that `sameKind` accepts.
 */
export function lineUpKeys(
  startKeys: string[],
  currentKeys: string[],
  {
    maxChanges = MAX_CHANGES,
    sameKind,
  }: { maxChanges?: number; sameKind: (start: number, current: number) => boolean },
): KeyLineUp {
  const partner: (number | undefined)[] = new Array(startKeys.length);
  const taken = new Array<boolean>(currentKeys.length).fill(false);
  const reordered = new Set<number>();
  const hunks: Hunk[] = [];
  const pair = (from: number, to: number) => {
    partner[from] = to;
    taken[to] = true;
  };

  let a = 0;
  let b = 0;
  let hunk: Hunk | null = null;
  // Past the limit, the whole text is one changed place.
  const compared = diffArrays(startKeys, currentKeys, { maxEditLength: maxChanges });
  const limitReached = !compared;
  const parts = compared ?? [
    { added: false, removed: true, count: startKeys.length, value: startKeys },
    { added: true, removed: false, count: currentKeys.length, value: currentKeys },
  ];
  for (const part of parts) {
    const size = part.count ?? part.value.length;
    if (!part.added && !part.removed) {
      for (let index = 0; index < size; index++) pair(a + index, b + index);
      a += size;
      b += size;
      hunk = null;
      continue;
    }
    if (!hunk) {
      hunk = { start: [], current: [], at: b };
      hunks.push(hunk);
    }
    for (let index = 0; index < size; index++) {
      if (part.removed) hunk.start.push(a++);
      else hunk.current.push(b++);
    }
  }

  // An item that left one place and arrived in another, in order among twins.
  const arrived = new Map<string, number[]>();
  for (const { current: indexes } of hunks) {
    for (const index of indexes) {
      const key = currentKeys[index]!;
      const queue = arrived.get(key);
      if (queue) queue.push(index);
      else arrived.set(key, [index]);
    }
  }
  for (const { start: indexes } of hunks) {
    for (const index of indexes) {
      const to = arrived.get(startKeys[index]!)?.shift();
      if (to === undefined) continue;
      pair(index, to);
      reordered.add(index);
    }
  }

  // Past the limit, one place covers the whole text, so a lost item goes after the nearest earlier
  // start item that was found.
  const foundBefore: (number | null)[] = [];
  if (limitReached) {
    let last: number | null = null;
    for (let index = 0; index < startKeys.length; index++) {
      foundBefore.push(last);
      last = partner[index] ?? last;
    }
  }

  const results: StartPieceResult[] = new Array(startKeys.length);
  for (const { start: left, current: came, at } of hunks) {
    const after = at > 0 ? at - 1 : null;
    const gone = left.filter((index) => partner[index] === undefined);
    const fresh = came.filter((index) => !taken[index]);
    const [one] = gone;
    const [other] = fresh;
    if (
      left.length === 1 &&
      came.length === 1 &&
      one !== undefined &&
      other !== undefined &&
      sameKind(one, other)
    ) {
      results[one] = { status: "changed-outside", current: other };
      taken[other] = true;
      continue;
    }
    // Pair the entire run or none of it. Beyond the limit, position alone tells us nothing.
    const inTurn =
      !limitReached &&
      gone.length === left.length &&
      fresh.length === came.length &&
      gone.length === fresh.length &&
      gone.length <= MAX_SURE_RUN &&
      gone.every((index, order) => sameKind(index, fresh[order]!));
    const sure =
      inTurn &&
      allSure(
        gone.map((index) => startKeys[index]!),
        fresh.map((index) => currentKeys[index]!),
      );
    // With equal counts, matches line up by position. An insertion can shift the matches,
    // so use their actual positions when the new stretch is longer.
    const partners = sure
      ? gone.map((_, order) => order)
      : !limitReached &&
          gone.length === left.length &&
          fresh.length === came.length &&
          gone.length > 0 &&
          gone.length < fresh.length &&
          fresh.length <= MAX_SURE_RUN
        ? sureAmongMore(
            gone.map((index) => startKeys[index]!),
            fresh.map((index) => currentKeys[index]!),
            (from, to) => sameKind(gone[from]!, fresh[to]!),
          )
        : null;
    gone.forEach((index, order) => {
      const place = limitReached ? foundBefore[index]! : after;
      results[index] =
        fresh.length === 0
          ? { status: "deleted-outside", after: place }
          : partners
            ? {
                status: "cant-place",
                after: place,
                current: fresh,
                inItsPlace: fresh[partners[order]!]!,
              }
            : { status: "cant-place", after: place, current: fresh };
    });
  }

  for (let index = 0; index < startKeys.length; index++) {
    const to = partner[index];
    if (to === undefined) continue;
    results[index] = { status: "unchanged", current: to, moved: reordered.has(index) };
  }

  const added = currentKeys.flatMap((_, index) => (taken[index] ? [] : [index]));
  return { results, added, reordered, limitReached };
}

/** The longest run of neighbors whose matches are weighed; past it, none is named. */
const MAX_SURE_RUN = 20;

const wordsOf = (key: string) => key.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Count shared words in order. Return zero as soon as reaching `atLeast` becomes impossible. */
function wordsAlike(left: string[], right: string[], atLeast: number): number {
  const parts = diffArrays(left, right, {
    maxEditLength: left.length + right.length - 2 * atLeast,
  });
  if (parts === undefined) return 0;
  return parts
    .filter((part) => !part.added && !part.removed)
    .reduce((sum, part) => sum + (part.count ?? part.value.length), 0);
}

/**
 * Each pair must share at least half the longer one's words, and no other pairing in the run may
 * come as close. It's all or none: pairing part of a run could put my blocks out of order.
 */
function allSure(left: string[], right: string[]): boolean {
  const leftWords = left.map(wordsOf);
  const rightWords = right.map(wordsOf);
  const own: number[] = [];
  for (const [order, words] of leftWords.entries()) {
    const other = rightWords[order]!;
    const half = Math.ceil(Math.max(words.length, other.length) / 2);
    const score = half === 0 ? 0 : wordsAlike(words, other, half);
    if (score === 0) return false;
    own.push(score);
  }
  // Another pairing only has to fall short of the lower of the two scores it's weighed against.
  return leftWords.every((words, row) =>
    rightWords.every(
      (other, column) =>
        row === column || wordsAlike(words, other, Math.min(own[row]!, own[column]!)) === 0,
    ),
  );
}

/**
 * Return the new index of each original piece, in order. Each needs exactly one candidate
 * of the same kind that shares at least half the longer version's words in order. Return null
 * for the whole stretch if any match is missing, ambiguous, out of order, or tied or beaten
 * by another pairing.
 */
function sureAmongMore(
  left: string[],
  right: string[],
  sameKind: (left: number, right: number) => boolean,
): number[] | null {
  // Only the pieces' own words: their kind, in the key, would be a word alike in every pair.
  const textWords = (key: string) => wordsOf(key.slice(key.indexOf("\u0000") + 1));
  const leftWords = left.map(textWords);
  const rightWords = right.map(textWords);
  const partners: number[] = [];
  const own: number[] = [];
  for (const [row, words] of leftWords.entries()) {
    let partner: number | null = null;
    let score = 0;
    for (const [column, other] of rightWords.entries()) {
      if (!sameKind(row, column)) continue;
      const half = Math.ceil(Math.max(words.length, other.length) / 2);
      const alike = half === 0 ? 0 : wordsAlike(words, other, half);
      if (alike === 0) continue;
      if (partner !== null) return null;
      partner = column;
      score = alike;
    }
    if (partner === null || partner <= (partners[partners.length - 1] ?? -1)) return null;
    partners.push(partner);
    own.push(score);
  }
  const ownOf = (column: number) => {
    const row = partners.indexOf(column);
    return row < 0 ? Infinity : own[row]!;
  };
  return leftWords.every((words, row) =>
    rightWords.every(
      (other, column) =>
        column === partners[row] ||
        wordsAlike(words, other, Math.min(own[row]!, ownOf(column))) === 0,
    ),
  )
    ? partners
    : null;
}

/**
 * Anchor each start list to the current list that holds its first piece that stayed in place, even
 * one changed outside. That tells when a piece moved to another list, list item or quote.
 */
function placesChanged(
  start: PagePiece[],
  current: PagePiece[],
  results: StartPieceResult[],
  partner: (number | undefined)[],
  reordered: Set<number>,
): (from: number, to: number) => boolean {
  const match = (index: number) => {
    const result = results[index];
    return result?.status === "changed-outside" ? result.current : partner[index];
  };
  const lists = new Map<number, number | null>();
  for (let index = 0; index < start.length; index++) {
    const list = start[index]!.list;
    const to = match(index);
    if (list === null || to === undefined || reordered.has(index) || lists.has(list)) continue;
    lists.set(list, current[to]!.list);
  }
  return (from, to) => {
    const was = start[from]!;
    const now = current[to]!;
    const sameParent = was.parent === null ? now.parent === null : match(was.parent) === now.parent;
    const sameList = was.list === null ? now.list === null : lists.get(was.list) === now.list;
    return !sameParent || !sameList || was.containers.join("/") !== now.containers.join("/");
  };
}
