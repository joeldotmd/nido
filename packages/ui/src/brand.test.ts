import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "bun:test";
import { BRAND_INK } from "./brand";

const css = readFileSync(path.join(import.meta.dirname, "tokens.css"), "utf8");

/** A gray in OKLCH as hex: its relative luminance is the lightness cubed. */
function grayHex(lightness: number) {
  const linear = lightness ** 3;
  const srgb = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
  const channel = Math.round(srgb * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
  return `#${channel.repeat(3)}`;
}

describe("Nido Ink", () => {
  it("is the same color in tokens.css and brand.ts", () => {
    const lightness = /--brand-ink: oklch\(([\d.]+) 0 0\);/.exec(css)?.[1];
    expect(lightness).toBeDefined();
    expect(grayHex(Number(lightness))).toBe(BRAND_INK);
  });
});
