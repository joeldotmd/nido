import { encode } from "uqr";
import { isCliColorEnabled } from "../ui/style.js";

// Cameras need a blank border. Two squares instead of the standard four fit more windows.
const EDGE = 2;
const BLACK_ON_WHITE = "\x1b[38;5;16;48;5;231m";
const RESET = "\x1b[0m";

/**
 * Each terminal line holds two rows of squares. Return null if the code would wrap.
 * Some cameras need black on white. Without color, assume a dark background
 * and fill the light squares.
 */
export function linkQrCode(link: string, columns = 80): string | null {
  const { data, size } = encode(link, { ecc: "L", border: EDGE });
  if (size > columns) return null;
  const color = isCliColorEnabled();
  const inked = (x: number, y: number) => (data[y]?.[x] ?? false) === color;
  const lines: string[] = [];
  for (let y = 0; y < size; y += 2) {
    const line = Array.from({ length: size }, (_, x) => {
      const [top, bottom] = [inked(x, y), inked(x, y + 1)];
      if (top) return bottom ? "█" : "▀";
      return bottom ? "▄" : " ";
    }).join("");
    lines.push(color ? `${BLACK_ON_WHITE}${line}${RESET}` : line);
  }
  return lines.join("\n");
}
