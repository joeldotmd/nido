import { expect, test } from "bun:test";
import { sampleRate, Segments, windowSize } from "./segments";

const heard = (window: Float32Array) => window.some((sample) => sample >= 0.5);
const segments = () => new Segments(heard);
const speech = (seconds: number, level = 0.5) =>
  new Float32Array(Math.round(seconds * sampleRate)).fill(level);
const silence = (seconds: number) => speech(seconds, 0);
const seconds = (piece: Float32Array | null | undefined) => (piece?.length ?? 0) / sampleRate;

test("cuts at a pause and includes 500ms before speech starts", () => {
  const cut = segments();
  expect(cut.add(silence(3))).toEqual([]);
  expect(cut.add(speech(2))).toEqual([]);
  const closed = cut.add(silence(1));
  expect(closed).toHaveLength(1);
  expect(seconds(closed[0])).toBeWithin(2.4, 2.65);
  expect(cut.finish()).toBeNull();
});

test("cuts at the same points regardless of input size", () => {
  const sound = new Float32Array([...silence(1), ...speech(1.3), ...silence(1), ...speech(0.7)]);
  const inPieces = (size: number) => {
    const cut = segments();
    const closed: (Float32Array | null)[] = [];
    for (let at = 0; at < sound.length; at += size)
      closed.push(...cut.add(sound.slice(at, at + size)));
    return [...closed, cut.finish()].map((piece) => piece?.length);
  };
  expect(inPieces(4_000)).toEqual(inPieces(sound.length));
  expect(inPieces(777)).toEqual(inPieces(sound.length));
  expect(inPieces(4_000)).toHaveLength(2);
});

test("cuts continuous speech at the quietest window near 10s without losing samples", () => {
  const cut = segments();
  const sound = speech(25);
  // The quieter window still counts as speech, so it won't trigger a pause.
  const dip = Math.floor((9.5 * sampleRate) / windowSize) * windowSize;
  sound.fill(0.6);
  sound.fill(0.5, dip, dip + windowSize);
  const closed = cut.add(sound);
  expect(closed).toHaveLength(2);
  expect(closed[0]).toHaveLength(dip + windowSize);
  for (const piece of closed) expect(seconds(piece)).toBeWithin(9, 10.1);
  const rest = cut.finish();
  expect([...closed, rest].reduce((total, piece) => total + (piece?.length ?? 0), 0)).toBe(
    sound.length,
  );
});

test("returns the last piece once, including the final partial window", () => {
  const cut = segments();
  cut.add(speech(1));
  expect(cut.finish()).toHaveLength(sampleRate);
  expect(cut.finish()).toBeNull();
});
