import { describe, expect, it } from "vitest";
import { barHeights, fitsWaveform, peaksOf, WAVEFORM_MAX_BYTES } from "./waveform-peaks";

describe("fitsWaveform", () => {
  const MB = 1_048_576;

  it("takes files up to 50 MB and up to the limit's length", () => {
    expect(WAVEFORM_MAX_BYTES).toBe(50 * MB);
    expect(fitsWaveform(50 * MB, 1200, 1200)).toBe(true);
    expect(fitsWaveform(4 * MB, 60, 1200)).toBe(true);
  });

  it("leaves out a file over 50 MB, however short, before its length is known", () => {
    expect(fitsWaveform(50 * MB + 1, 60, 1200)).toBe(false);
    expect(fitsWaveform(200 * MB, null, 1200)).toBe(false);
  });

  it("leaves out a file longer than the limit, however small", () => {
    expect(fitsWaveform(MB, 1201, 1200)).toBe(false);
  });

  it("waits for the length, and goes by length alone without a size", () => {
    expect(fitsWaveform(MB, null, 1200)).toBe(true);
    expect(fitsWaveform(null, 60, 1200)).toBe(true);
    expect(fitsWaveform(null, 1201, 1200)).toBe(false);
  });
});

describe("peaksOf", () => {
  it("keeps each stretch's loudest sample, scaled so the loudest is 1", () => {
    const channel = Float32Array.from([0.1, -0.2, 0.5, 0.25, 0, -0.1]);
    expect(peaksOf([channel], 3)).toEqual([0.4, 1, 0.2].map((value) => expect.closeTo(value, 5)));
  });

  it("takes the louder channel in each stretch", () => {
    const left = Float32Array.from([0.5, 0, 0, 0]);
    const right = Float32Array.from([0, 0, 0, -0.25]);
    expect(peaksOf([left, right], 2)).toEqual([1, 0.5]);
  });

  it("keeps a peak per sample when there are fewer samples than peaks", () => {
    expect(peaksOf([Float32Array.from([0.5, 0.25])], 10)).toEqual([1, 0.5]);
  });

  it("leaves silence at 0, and nothing for no sound", () => {
    expect(peaksOf([new Float32Array(4)], 2)).toEqual([0, 0]);
    expect(peaksOf([], 2)).toEqual([]);
  });
});

describe("barHeights", () => {
  it("gives each bar the loudest peak under it", () => {
    expect(barHeights([0.1, 0.4, 1, 0.2, 0.3, 0.5], 3)).toEqual([0.4, 1, 0.5]);
  });

  it("repeats peaks when there are more bars than peaks", () => {
    expect(barHeights([0.5, 1], 4)).toEqual([0.5, 0.5, 1, 1]);
  });

  it("draws flat bars without peaks, and no bars without room", () => {
    expect(barHeights([], 3)).toEqual([0, 0, 0]);
    expect(barHeights([1], 0)).toEqual([]);
  });
});
