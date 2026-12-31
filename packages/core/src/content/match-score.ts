/** Each entry in `has` corresponds to one distinct query word. */
export type TextWords = { has: readonly boolean[]; length: number };

/** BM25 uses k1 to limit the effect of repeated words and b to adjust for text length. */
const REPEATS = 1.2;
const LENGTH = 0.75;

/** Further matches have little effect on the score. */
export const MOST_COUNTED = 20;

export class SearchedTexts {
  readonly #filesWith: number[];
  #files = 0;
  #length = 0;

  constructor(words: number) {
    this.#filesWith = Array.from({ length: words }, () => 0);
  }

  add({ has, length }: TextWords): void {
    this.#files += 1;
    this.#length += length;
    for (const [word, found] of has.entries()) {
      if (found) this.#filesWith[word] = (this.#filesWith[word] ?? 0) + 1;
    }
  }

  /**
   * Add all texts first. BM25 needs the average length and the number of files with each word.
   */
  score(counts: readonly number[], length: number): number {
    const average = this.#length / this.#files || 1;
    let score = 0;
    for (const [word, count] of counts.entries()) {
      if (count === 0) continue;
      const files = this.#filesWith[word] ?? 0;
      const rarity = Math.log(1 + (this.#files - files + 0.5) / (files + 0.5));
      const forLength = REPEATS * (1 - LENGTH + (LENGTH * length) / average);
      score += (rarity * count * (REPEATS + 1)) / (count + forLength);
    }
    return score;
  }
}
