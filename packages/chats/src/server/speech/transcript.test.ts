import { expect, test } from "bun:test";
import { sampleRate } from "./segments";
import { spokenWords, transcribe, type Transcript } from "./transcript";

const words = (...starts: number[]) => starts.map((start) => ({ text: "word", start }));

async function heard(seconds: number, ...answers: Transcript[]) {
  const lengths: number[] = [];
  const transcript = await transcribe(new Float32Array(seconds * sampleRate), async (samples) => {
    lengths.push(samples.length / sampleRate);
    return answers.shift()!;
  });
  return { transcript, lengths };
}

test("adds silence at both ends and keeps word starts relative to the original audio", async () => {
  const { transcript, lengths } = await heard(2, { text: "word word", words: words(0.4, 1.5) });
  expect(lengths).toEqual([3]);
  expect(transcript).toEqual({ text: "word word", words: words(0, 1), whole: true });
});

test("retries without silence after a gap and keeps the longer text", async () => {
  const whole = { text: "word word word", words: words(0, 1, 2) };
  expect(await heard(3, { text: "", words: [] }, whole)).toEqual({
    transcript: { ...whole, whole: true },
    lengths: [4, 3],
  });
  const start = { text: "word", words: words(0.5) };
  expect(await heard(3, start, { text: "", words: [] })).toEqual({
    transcript: { text: "word", words: words(0), whole: false },
    lengths: [4, 3],
  });
});

test("skips the retry for a short piece with no text", async () => {
  const { lengths } = await heard(1, { text: "", words: [] });
  expect(lengths).toEqual([2]);
});

test("joins tokens into words and discards incomplete timings", () => {
  expect(spokenWords([" A", "sk", " not", ",", " what"], [0, 0.24, 0.4, 0.6, 0.64])).toEqual([
    { text: "Ask", start: 0 },
    { text: "not,", start: 0.4 },
    { text: "what", start: 0.64 },
  ]);
  expect(spokenWords([" Ask"], [])).toEqual([]);
});
