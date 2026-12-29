/** A known length, rounded up to 4 characters: close to the real width, without telling it. */
export const roundLength = (length: number) => Math.max(4, Math.ceil(length / 4) * 4);

/**
 * Use FNV-1a to get a stable number for placeholder widths and storage keys without saving the
 * original text.
 */
export function hashText(text: string): number {
  let state = 2166136261;
  for (let index = 0; index < text.length; index++) {
    state = Math.imul(state ^ text.charCodeAt(index), 16777619);
  }
  return state;
}

/**
 * Whole numbers from `min` to `max`, the same every time for the same `seed`, so placeholders keep
 * their widths from one render, and one load, to the next.
 */
export function seededLengths(seed: string, count: number, min: number, max: number): number[] {
  // FNV-1a for the seed, then mulberry32: small, and plenty for placeholder widths.
  let state = hashText(seed);
  return Array.from({ length: count }, () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    const unit = ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    return min + Math.floor(unit * (max - min + 1));
  });
}

/** The window's height: placeholders fill it, never more, whatever the scroll. */
export const windowHeight = () => window.innerHeight;

/** How many `rowHeight` rows fill the window, plus one for the row cut at the bottom. */
export const rowsThatFit = (rowHeight: number) => Math.ceil(windowHeight() / rowHeight) + 1;
