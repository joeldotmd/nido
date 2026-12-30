import { sampleRate } from "./segments";

/** Start time is in seconds from the beginning of the piece. */
export type SpokenWord = { text: string; start: number };
export type Transcript = { text: string; words: SpokenWord[] };
/** A gap in word starts suggests the model skipped part of the speech. */
export type PieceTranscript = Transcript & { whole: boolean };

export const longestGapSeconds = 1.5;
const paddingSeconds = 0.5;

/**
 * Parakeet can skip words or return nothing when a piece starts or ends mid-word.
 * Add silence at both ends, then retry without it if words still seem to be missing.
 */
export async function transcribe(
  samples: Float32Array,
  decode: (samples: Float32Array) => Promise<Transcript>,
): Promise<PieceTranscript> {
  const seconds = samples.length / sampleRate;
  const padding = paddingSeconds * sampleRate;
  const padded = new Float32Array(samples.length + 2 * padding);
  padded.set(samples, padding);
  const { text, words } = await decode(padded);
  const first = {
    text,
    words: words.map((word) => ({ ...word, start: Math.max(0, word.start - paddingSeconds) })),
  };
  if (!hasGap(first, seconds)) return { ...first, whole: true };
  const second = await decode(samples);
  const best = second.text.length > first.text.length ? second : first;
  return { ...best, whole: !hasGap(best, seconds) };
}

/** Check both ends too. A model can return text without word timings. */
function hasGap({ text, words }: Transcript, seconds: number): boolean {
  if (words.length === 0) return text === "" && seconds > longestGapSeconds;
  const starts = [0, ...words.map(({ start }) => start), seconds];
  return starts.some((start, at) => start - (starts[at - 1] ?? 0) > longestGapSeconds);
}

/** A leading space starts a word. Without every timestamp we can't safely cut the audio. */
export function spokenWords(
  tokens: readonly string[],
  timestamps: readonly number[],
): SpokenWord[] {
  const words: SpokenWord[] = [];
  for (const [at, token] of tokens.entries()) {
    const start = timestamps[at];
    if (start === undefined) return [];
    const word = words.at(-1);
    if (word && !token.startsWith(" ")) word.text += token;
    else words.push({ text: token.trimStart(), start });
  }
  return words;
}
