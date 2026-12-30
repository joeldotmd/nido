import { expect, test } from "bun:test";
import { fastEnough, LiveWords, speedOf } from "./live-words";
import { sampleRate, Segments } from "./segments";
import type { SpokenWord } from "./transcript";

const said =
  "ask not what your country can do for you ask what you can do for your country and then sit down for a while so that everyone else in the room gets a turn to say what they think about it before we all go home for the night and come back in the morning to start over again with a fresh pair of eyes".split(
    " ",
  );
const wordSeconds = 0.4;
const pieceSamples = sampleRate / 2;
/** Each sample encodes its position so the decoder can recognize a slice after a cut. */
const sound = Float32Array.from(
  { length: said.length * wordSeconds * sampleRate },
  (_, at) => (at + 1) / 10_000_000,
);

/** Vary the newest words to simulate a model revising the end of a piece. */
function heardWords(samples: Float32Array): SpokenWord[] {
  const from = Math.round((samples[0] ?? 0) * 10_000_000) - 1;
  const to = from + samples.length;
  return said.flatMap((text, at) => {
    const start = at * wordSeconds * sampleRate;
    if (start < from || start >= to) return [];
    const unsure = to - start < 0.8 * sampleRate;
    return { text: unsure ? `${text}${to % 7}` : text, start: (start - from) / sampleRate };
  });
}

async function dictate(hear = heardWords, wantsTail = () => true) {
  const lengths: number[] = [];
  const live = new LiveWords(new Segments(() => true), async (samples) => {
    lengths.push(samples.length / sampleRate);
    const words = hear(samples);
    return { text: words.map(({ text }) => text).join(" "), words, whole: true };
  });
  const texts: string[] = [];
  const tails: string[] = [];
  for (let at = 0; at < sound.length; at += pieceSamples) {
    const { text, tail } = await live.hear(sound.slice(at, at + pieceSamples), wantsTail);
    if (text) texts.push(text);
    tails.push(tail);
  }
  return { texts, tails, lengths, last: await live.finish() };
}

test("finalizes words without losing or repeating them during continuous speech", async () => {
  const { texts, tails, lengths, last } = await dictate();
  expect(texts.length).toBeGreaterThan(2);
  const words = [...texts, last].join(" ").split(" ");
  // The last two words never get enough audio after them to settle.
  expect(words.slice(0, -2)).toEqual(said.slice(0, -2));
  expect(words).toHaveLength(said.length);
  expect(Math.max(...lengths)).toBeLessThan(7);
  expect(tails.every((tail) => tail !== "")).toBe(true);
  expect(last).toBe(tails.at(-1)!);
});

/**
 * A drawn-out “um” leaves a gap between word starts. The piece cut at the 10s limit
 * can then look incomplete even though the extra words in the preview belong to the next piece.
 */
test.each([1.2, 2])("writes each word once when “um” lasts %ps", async (umSeconds) => {
  const startOf = (at: number) => at * wordSeconds + (at < 2 ? 0 : umSeconds);
  const speech = Float32Array.from(
    { length: startOf(said.length) * sampleRate },
    (_, at) => (at + 1) / 10_000_000,
  );
  const live = new LiveWords(new Segments(() => true), async (samples) => {
    const from = (Math.round((samples[0] ?? 0) * 10_000_000) - 1) / sampleRate;
    const seconds = samples.length / sampleRate;
    const words = said
      .map((text, at) => ({ text, start: startOf(at) - from }))
      .filter(({ start }) => start >= 0 && start < seconds);
    const starts = [0, ...words.map(({ start }) => start), seconds];
    const whole = starts.every((start, at) => start - (starts[at - 1] ?? 0) <= 1.5);
    return { text: words.map(({ text }) => text).join(" "), words, whole };
  });
  const texts: string[] = [];
  for (let at = 0; at < speech.length; at += pieceSamples) {
    texts.push((await live.hear(speech.slice(at, at + pieceSamples), () => true)).text);
  }
  texts.push(await live.finish());
  expect(texts.filter(Boolean).join(" ").split(" ")).toEqual(said);
});

test("preserves capitalization across cuts", async () => {
  const { texts, last } = await dictate((samples) =>
    heardWords(samples).map(({ text, start }, at) => ({
      text: at === 0 ? text.slice(0, 1).toUpperCase() + text.slice(1) : text,
      start,
    })),
  );
  expect([...texts, last].join(" ").match(/[A-Z]/g)).toEqual(["A"]);
});

test("rejects cuts that lose the next word", async () => {
  let failed = 0;
  const { texts, last } = await dictate((samples) => {
    const words = heardWords(samples);
    // Simulate a missing first word only when decoding the rest after a cut.
    const rest = samples.length < 3 * sampleRate && (samples[0] ?? 0) > 0.0001;
    if (!rest || failed >= 2) return words;
    failed += 1;
    return words.slice(1);
  });
  expect(failed).toBe(2);
  const words = [...texts, last].join(" ").split(" ");
  expect(words.slice(0, -2)).toEqual(said.slice(0, -2));
});

test("keeps the longer tail through a pause when later decodes miss words", async () => {
  let calls = 0;
  const live = new LiveWords(new Segments((window) => (window[0] ?? 0) > 0), async () => {
    calls += 1;
    return calls === 1
      ? { text: "Read my notes", words: [], whole: true }
      : { text: "Read", words: [], whole: false };
  });
  const speech = new Float32Array(pieceSamples).fill(0.5);
  expect(await live.hear(speech, () => true)).toEqual({ text: "", tail: "Read my notes" });
  expect(await live.hear(speech, () => true)).toEqual({ text: "", tail: "Read my notes" });
  const paused = await live.hear(new Float32Array(pieceSamples), () => true);
  expect(paused).toEqual({ text: "Read my notes", tail: "" });
});

test("decodes only finished pieces when previews are off", async () => {
  const { texts, tails, lengths } = await dictate(heardWords, () => false);
  expect(new Set(tails)).toEqual(new Set([""]));
  expect(lengths).toHaveLength(texts.length + 1);
});

test("requires a median decode time under 1s for up to five recent pieces", () => {
  const timed = (...times: number[]) => times.map((ms) => ({ soundMs: 1_000, ms }));
  expect(fastEnough([])).toBe(false);
  expect(fastEnough(timed(999))).toBe(true);
  expect(fastEnough(timed(1_000))).toBe(false);
  expect(fastEnough(timed(400, 3_000, 500, 2_000, 600))).toBe(true);
  expect(fastEnough(timed(400, 400, 400, 1_100, 1_200, 1_300, 500, 600))).toBe(false);
  // Long pieces can be slow even when short ones are fast enough.
  const grown = [1_000, 2_000, 6_000, 7_000, 8_000].map((ms) => ({ soundMs: ms, ms: ms / 5 }));
  expect(fastEnough(grown)).toBe(false);
  expect(fastEnough(grown, 2_500)).toBe(true);
  expect(fastEnough(grown, 500)).toBe(false);
});

test.each([
  ["live", 600, 3_000],
  ["pauses", 2_500, 3_000],
  ["slow", 9_000, 3_000],
] as const)("reports a model as %s if it takes %dms for %dms of sound", (kind, ms, soundMs) => {
  const decodes = [
    { soundMs, ms },
    { soundMs, ms },
    { soundMs, ms: ms * 2 },
  ];
  const quick = kind === "pauses" ? decodes.slice(0, 2) : decodes;
  expect(speedOf(quick)).toEqual({ kind, sentenceMs: ms });
  expect(speedOf([])).toBeNull();
});
