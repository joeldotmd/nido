/**
 * These scripts use no spaces between words. Include their punctuation so we don't add
 * a space when both sides of a join use these scripts.
 */
const unspaced = String.raw`[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}\p{sc=Tibetan}\u3000-\u303f\uff01-\uff60]`;
const unspacedEnd = new RegExp(`${unspaced}$`, "u");
const unspacedStart = new RegExp(`^${unspaced}`, "u");

/**
 * Use the same spacing in the preview and the draft. Add a space between nonempty parts unless
 * the first already ends in whitespace.
 */
export function joinWords(before: string, words: string): string {
  const close =
    before === "" ||
    words === "" ||
    /\s$/.test(before) ||
    (unspacedEnd.test(before) && unspacedStart.test(words));
  return close ? before + words : `${before} ${words}`;
}
