/**
 * Edits that turn `a` into `b`: inserting, deleting or replacing a character, or swapping two
 * next to each other (`pagse` is one edit from `pages`).
 */
export function editDistance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      }
      rows[i]![j] = best;
    }
  }
  return rows[a.length]![b.length]!;
}

/**
 * Close enough to suggest: at most two edits, and no more than a third of the shorter of the two,
 * so `lst` finds `list` but `remove` doesn't find `move`.
 */
function isClose(distance: number, typed: string, name: string): boolean {
  return distance <= Math.min(2, Math.floor(Math.min(typed.length, name.length) / 3));
}

/**
 * Close by spelling, but the opposite of what was meant: someone typing `remove` wants to delete
 * something, never `recover`.
 */
const NEVER_SUGGESTED: ReadonlyMap<string, readonly string[]> = new Map([["remove", ["recover"]]]);

/** Only the first words can name a command; the rest are its paths and names. */
const COMMAND_WORDS = 3;

/**
 * The command `words` most likely meant, from `names` (such as `list` or `catalog refresh`), or
 * undefined when none is close (`isClose`): a mistyped first word (or first two, for `catalog
 * refresh`), or a later word that names a command exactly, as in `nido content list`.
 * `create:page` reads as `create page`. On a tie, the longer, more specific
 * name wins (`create page` over `create`).
 */
export function closestCommand(words: string[], names: readonly string[]): string | undefined {
  const typed = words
    .slice(0, COMMAND_WORDS)
    .map((word) => word.toLowerCase().replace(/[:_]/g, " "));
  const [first = "", second] = typed;
  let best: { name: string; distance: number } | undefined;
  for (const attempt of second === undefined ? [first] : [first, `${first} ${second}`]) {
    for (const name of names) {
      if (NEVER_SUGGESTED.get(attempt)?.includes(name)) continue;
      const distance = editDistance(attempt, name);
      if (!isClose(distance, attempt, name)) continue;
      const better =
        !best ||
        distance < best.distance ||
        (distance === best.distance && name.length > best.name.length);
      if (better) best = { name, distance };
    }
  }
  // A one-edit fix of the first word comes first; then a command named exactly by later words,
  // the longest first (`create page` over `create`); then a two-edit fix, so `content list`
  // suggests `list`, not `convert`.
  if (best && best.distance <= 1) return best.name;
  for (let start = 1; start < typed.length; start++) {
    const rest = typed.slice(start).join(" ");
    const named = names
      .filter((name) => rest === name || rest.startsWith(`${name} `))
      .sort((a, b) => b.length - a.length)[0];
    if (named) return named;
  }
  return best?.name;
}

/**
 * Pass every word after `nido` in `words`. The error line shows the unknown command, the closest
 * match if one is close enough and where to find all commands. A known rename in `oldNames` takes
 * precedence over `closestCommand`.
 */
export function unknownCommandMessage(
  unknown: string,
  words: string[],
  names: readonly string[],
  oldNames: ReadonlyMap<string, string> = new Map(),
): string {
  const suggestion =
    oldNames.get(unknown) ?? closestCommand(words.length > 0 ? words : [unknown], names);
  return [
    `Unable to run \`nido ${unknown}\`: there's no such command.`,
    ...(suggestion ? [`Did you mean \`nido ${suggestion}\`?`] : []),
    "Run `nido --help` to see all commands.",
  ].join(" ");
}
