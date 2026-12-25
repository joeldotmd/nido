export type ImageIconFrame = {
  /** Width and height of the drawn image, including bleed. */
  image: number | string;
  /** Left and top offset of the image from the layout box's top-left corner. */
  offset: number | string;
};

/**
 * The artwork extends `bleed` × its drawn size past the layout box on each side. Fixed-size artwork
 * is drawn at its own pixel size from the box's top-left, not scaled. The layout box never changes
 * size.
 */
export function getImageIconFrame(
  size: number | string,
  bleed = 0,
  fixedSize?: number,
): ImageIconFrame {
  const drawn = fixedSize ?? size;
  if (typeof drawn === "number") {
    // Round away floating-point noise so whole-pixel margins stay whole (18 px × 1/3 = 6 px).
    const pad = Math.round(drawn * bleed * 1e6) / 1e6;
    return { image: drawn + 2 * pad, offset: pad ? -pad : 0 };
  }
  if (bleed === 0) return { image: drawn, offset: 0 };
  return { image: `calc(${drawn} * ${1 + 2 * bleed})`, offset: `calc(${drawn} * ${-bleed})` };
}
