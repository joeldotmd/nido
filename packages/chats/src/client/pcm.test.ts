import { expect, test } from "bun:test";
import { SpeechSound } from "./pcm";

function convert(rate: number, samples: Float32Array, block = 128): Int16Array[] {
  const pieces: Int16Array[] = [];
  const sound = new SpeechSound(rate, 16_000, 4_000, (piece) => pieces.push(piece));
  for (let at = 0; at < samples.length; at += block) sound.add(samples.subarray(at, at + block));
  sound.flush();
  return pieces;
}
const tone = (rate: number) =>
  Float32Array.from({ length: rate }, (_, at) => Math.sin((2 * Math.PI * 300 * at) / rate));

test.each([16_000, 44_100, 48_000, 96_000, 8_000])(
  "resamples audio from %p Hz to 16 kHz in 250ms pieces",
  (rate) => {
    const pieces = convert(rate, tone(rate));
    const lengths = pieces.map(({ length }) => length);
    expect(lengths.slice(0, 3)).toEqual([4_000, 4_000, 4_000]);
    expect(lengths[3]).toBeWithin(3_998, 4_001);
    // A 300 Hz tone crosses zero going up about 300 times in 1s.
    const all = pieces.flatMap((piece) => [...piece]);
    const rises = all.filter((sample, at) => at > 0 && all[at - 1]! < 0 && sample >= 0).length;
    expect(rises).toBeWithin(298, 302);
    expect(Math.max(...all)).toBeGreaterThan(30_000);
  },
);

test("clips samples outside the input range", () => {
  expect([...convert(16_000, Float32Array.of(2, -2, 0))[0]!]).toEqual([32_767, -32_767, 0]);
});
