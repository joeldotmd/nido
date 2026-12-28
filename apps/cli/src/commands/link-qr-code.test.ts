import { afterEach, describe, expect, test } from "bun:test";
import { configureCliColor } from "../ui/style.js";
import { linkQrCode } from "./link-qr-code.js";

const LINK = `https://nido.example.com/signin#${"aZ0-_".repeat(9).slice(0, 43)}`;
const EDGE = 2;

afterEach(() => configureCliColor("never"));

/** Reconstruct the grid without the border. Each dark square is true. */
function squaresIn(drawn: string, inkIsDark: boolean): boolean[][] {
  // eslint-disable-next-line no-control-regex
  const lines = drawn.replace(/\x1b\[[\d;]*m/g, "").split("\n");
  const size = lines[0]!.length;
  const rows = lines.flatMap((line) =>
    ["▀", "▄"].map((half) =>
      [...line].map((char) => (char === "█" || char === half) === inkIsDark),
    ),
  );
  return rows.slice(EDGE, size - EDGE).map((row) => row.slice(EDGE, size - EDGE));
}

/** Reads byte data from QR versions 2–5 with error correction level L, which use one block. */
function read(squares: boolean[][]): string {
  const size = squares.length;
  const dark = (x: number, y: number) => squares[y]![x]!;
  const mask = [2, 3, 4].reduce((bits, x) => bits * 2 + Number(dark(x, 8)), 0) ^ 0b101;
  const flips = [
    (x: number, y: number) => (x + y) % 2,
    (_x: number, y: number) => y % 2,
    (x: number) => x % 3,
    (x: number, y: number) => (x + y) % 3,
    (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
    (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3),
    (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2,
    (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2,
  ][mask]!;
  const pattern = (x: number, y: number) =>
    x === 6 ||
    y === 6 ||
    (x < 9 && (y < 9 || y >= size - 8)) ||
    (x >= size - 8 && y < 9) ||
    (Math.abs(x - (size - 7)) < 3 && Math.abs(y - (size - 7)) < 3);
  const bits: number[] = [];
  let up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const y = up ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (!pattern(x, y)) bits.push(Number(dark(x, y) !== (flips(x, y) === 0)));
      }
    }
    up = !up;
  }
  const number = (from: number, length: number) =>
    Number.parseInt(bits.slice(from, from + length).join(""), 2);
  expect(number(0, 4)).toBe(0b0100);
  const bytes = Array.from({ length: number(4, 8) }, (_, i) => number(12 + i * 8, 8));
  return new TextDecoder().decode(Uint8Array.from(bytes));
}

describe("linkQrCode", () => {
  test("encodes the same link in color and on a dark monochrome terminal", () => {
    configureCliColor("always");
    const drawn = linkQrCode(LINK, 80)!;
    expect(read(squaresIn(drawn, true))).toBe(LINK);
    for (const line of drawn.split("\n")) expect(line).toStartWith("\x1b[38;5;16;48;5;231m");
    configureCliColor("never");
    expect(read(squaresIn(linkQrCode(LINK, 80)!, false))).toBe(LINK);
  });

  test("omits the QR code only when it would wrap", () => {
    const width = linkQrCode(LINK, 80)!.split("\n")[0]!.length;
    expect(linkQrCode(LINK, width)).not.toBeNull();
    expect(linkQrCode(LINK, width - 1)).toBeNull();
  });
});
