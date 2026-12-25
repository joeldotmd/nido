import { eastAsianWidth } from "get-east-asian-width";

/** Printable ASCII only: each character is one column. */
const PLAIN = /^[\x20-\x7e]*$/u;
/** An emoji as it's drawn, joined ones (a family, a flag) as one. */
const EMOJI = /\p{RGI_Emoji}/gv;

/** Control characters, combining accents and variation selectors take no column of their own. */
function takesNoColumn(codePoint: number): boolean {
  return (
    codePoint <= 0x1f ||
    (codePoint >= 0x7f && codePoint <= 0x9f) ||
    (codePoint >= 0x300 && codePoint <= 0x36f) ||
    (codePoint >= 0xfe00 && codePoint <= 0xfe0f)
  );
}

/**
 * Estimates how many columns `text` takes in a fixed-width font. Wide characters and joined emoji
 * count as two, combining accents as none. Editors and fonts differ on a few characters.
 */
export function textWidth(text: string): number {
  if (PLAIN.test(text)) return text.length;
  let width = 0;
  const rest = text.replace(EMOJI, () => {
    width += 2;
    return "";
  });
  for (const character of rest) {
    const codePoint = character.codePointAt(0)!;
    if (!takesNoColumn(codePoint)) width += eastAsianWidth(codePoint);
  }
  return width;
}
