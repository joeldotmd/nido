// The service counts matches and the page highlights them using the same comparison.

// Removing every combining mark would make distinct letters such as か and が match.
const accents = /[\u0300-\u036f]/g;

/** Normalize `text` for case-insensitive and accent-insensitive searches. */
export function foldText(text: string): string {
  return text
    .normalize("NFD")
    .replace(accents, "")
    .normalize("NFC")
    .toLowerCase()
    .replaceAll("ς", "σ");
}

// Folding Korean Jamo separately prevents NFC from joining them into syllables.
// Search would then miss matches it counted when folding the whole row.
const letters =
  /(?:[\u1100-\u1112][\u1161-\u1175][\u11a8-\u11c2]?|[\uac00-\ud7a3][\u11a8-\u11c2]|\P{M})\p{M}*|\p{M}+/gu;

/**
 * Map each UTF-16 unit in the folded text back to the start of its original letter.
 * The extra entry at the end lets a highlight include trailing accents on the last letter.
 */
function foldWithPlaces(text: string): { folded: string; places: number[] } {
  let folded = "";
  const places: number[] = [];
  for (const { 0: letter, index } of text.matchAll(letters)) {
    // Most letters are plain ASCII. Normalizing each of those made long replies slow to search.
    const plain = letter.length === 1 && letter < "\u0080";
    const piece = plain ? letter.toLowerCase() : foldText(letter);
    folded += piece;
    for (let at = 0; at < piece.length; at += 1) places.push(index);
  }
  places.push(text.length);
  return { folded, places };
}

/** Return the original offsets of nonoverlapping matches of `words` in `text`. */
export function textMatches(text: string, words: string): { from: number; to: number }[] {
  const wanted = foldText(words);
  if (wanted === "" || !foldText(text).includes(wanted)) return [];
  const { folded, places } = foldWithPlaces(text);
  const found: { from: number; to: number }[] = [];
  for (
    let at = folded.indexOf(wanted);
    at !== -1;
    at = folded.indexOf(wanted, at + wanted.length)
  ) {
    const from = places[at] ?? 0;
    const last = places[at + wanted.length - 1] ?? from;
    let next = at + wanted.length;
    while (places[next] === last) next += 1;
    found.push({ from, to: places[next] ?? text.length });
  }
  return found;
}
