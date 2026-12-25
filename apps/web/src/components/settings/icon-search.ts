// Searching the generated icon index (`index.json`) for the icon picker. Pure, so it's unit-tested.
import { ICON_LIBRARIES, type IconLibraryId } from "@nido/core/icon-roles";
import { isIconIndex, type IconIndex, type IconIndexEntry } from "@nido/ui";

/**
 * 0 exact name, 1 name words, 2 whole tags, 3 tag prefixes, 4 synonyms.
 */
export type IconRank = 0 | 1 | 2 | 3 | 4;
export type IconMatch = { entry: IconIndexEntry; rank: IconRank };

/** The index, or undefined when `value` isn't one. */
export function parseIconIndex(value: unknown): IconIndex | undefined {
  return isIconIndex(value) ? value : undefined;
}

/** Lower-case words, split on anything that isn't a letter or digit. */
export function queryWords(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

// The index is the same object for a picker's lifetime, so its synonym lookup is built once.
const synonymLookups = new WeakMap<IconIndex, Map<string, string[]>>();

function synonymsOf(index: IconIndex): Map<string, string[]> {
  let lookup = synonymLookups.get(index);
  if (!lookup) {
    lookup = new Map(index.synonyms.flatMap((group) => group.map((word) => [word, group])));
    synonymLookups.set(index, lookup);
  }
  return lookup;
}

// Names and tags match by prefix, a whole tag before a prefix of one. A synonym matches only as a
// whole word.
function wordRank(entry: IconIndexEntry, word: string, synonyms: Map<string, string[]>) {
  if (entry.words.some((candidate) => candidate.startsWith(word))) return 1;
  if (entry.tags?.includes(word)) return 2;
  if (entry.tags?.some((candidate) => candidate.startsWith(word))) return 3;
  const group = synonyms.get(word);
  const viaSynonym = group?.some(
    (synonym) =>
      synonym !== word && (entry.words.includes(synonym) || entry.tags?.includes(synonym)),
  );
  return viaSynonym ? 4 : undefined;
}

function entryRank(
  entry: IconIndexEntry,
  words: string[],
  phrase: string,
  synonyms: Map<string, string[]>,
): IconRank | undefined {
  if (entry.names.includes(phrase)) return 0;
  let rank: IconRank = 1;
  for (const word of words) {
    const match = wordRank(entry, word, synonyms);
    if (match === undefined) return undefined;
    if (match > rank) rank = match;
  }
  return rank;
}

const collator = new Intl.Collator("en", { numeric: true });

function compareEntries(a: IconIndexEntry, b: IconIndexEntry): number {
  return (
    ICON_LIBRARIES.indexOf(a.library) - ICON_LIBRARIES.indexOf(b.library) ||
    collator.compare(a.name, b.name)
  );
}

/** Every entry matching all query words, best rank first, then by library and name. */
export function searchIcons(index: IconIndex, query: string, library?: IconLibraryId): IconMatch[] {
  const words = queryWords(query);
  if (words.length === 0) return [];
  const phrase = words.join(" ");
  const synonyms = synonymsOf(index);
  const matches: IconMatch[] = [];
  for (const entry of index.icons) {
    if (library && entry.library !== library) continue;
    const rank = entryRank(entry, words, phrase, synonyms);
    if (rank !== undefined) matches.push({ entry, rank });
  }
  return matches.sort((a, b) => a.rank - b.rank || compareEntries(a.entry, b.entry));
}

/**
 * Icons for a role's keywords. Each match adds a score for how it matched, from 5 for an exact name
 * down to 1 for a synonym.
 */
export function suggestIcons(
  index: IconIndex,
  keywords: readonly string[],
  library?: IconLibraryId,
  limit = 24,
): IconIndexEntry[] {
  const scores = new Map<IconIndexEntry, number>();
  for (const keyword of keywords) {
    for (const { entry, rank } of searchIcons(index, keyword, library)) {
      scores.set(entry, (scores.get(entry) ?? 0) + 5 - rank);
    }
  }
  return [...scores]
    .sort(([a, sa], [b, sb]) => sb - sa || compareEntries(a, b))
    .slice(0, limit)
    .map(([entry]) => entry);
}
