import { joinWords } from "../../contract/join-words";
import type { SpeechSpeed } from "../../contract/speech";
import type { Decode } from "./process-messages";
import { quietestWindow, sampleRate, windowSize, type Segments } from "./segments";
import { longestGapSeconds, type SpokenWord, type PieceTranscript } from "./transcript";

export type Heard = { text: string; tail: string };

const fastEnoughMs = 1_000;
const decodesCounted = 5;

/** Prefer the last five timings for pieces no longer than this one. Fall back to all lengths. */
export function fastEnough(decodes: readonly Decode[], soundMs = Infinity): boolean {
  const upTo = decodes.filter((decode) => decode.soundMs <= soundMs);
  const times = (upTo.length > 0 ? upTo : decodes).slice(-decodesCounted).map(({ ms }) => ms);
  const median = times.toSorted((one, other) => one - other)[Math.floor(times.length / 2)];
  return median !== undefined && median < fastEnoughMs;
}

const confirmAfterSeconds = 6;
/** The model can invent words in the last 1s of unfinished speech. */
const unsureSeconds = 1;
/** The same word can shift slightly between decodes. */
const sameStartSeconds = 0.25;
const cutSeconds = 0.3;

/** Use the decodes saved on this computer to judge speed and report the median decode time. */
export function speedOf(decodes: readonly Decode[]): SpeechSpeed | null {
  const times = decodes.map(({ ms }) => ms).toSorted((one, other) => one - other);
  const sentenceMs = times[Math.floor(times.length / 2)];
  if (sentenceMs === undefined) return null;
  const total = (of: "ms" | "soundMs") => decodes.reduce((sum, decode) => sum + decode[of], 0);
  const behind = total("ms") > total("soundMs");
  return {
    kind: fastEnough(decodes) ? "live" : behind ? "slow" : "pauses",
    sentenceMs: Math.round(sentenceMs),
  };
}

/** Tracks one dictation. Only the tail can change as more sound arrives. */
export class LiveWords {
  #last: SpokenWord[] = [];
  /** The first word after the cut, as it appeared before the split. */
  #next: string | null = null;
  #tail = "";
  /** Stop can reuse this text if no more samples have arrived. */
  #decoded: { samples: number; text: string } | null = null;

  constructor(
    private readonly segments: Segments,
    private readonly decode: (samples: Float32Array) => Promise<PieceTranscript>,
  ) {}

  /** Returns newly confirmed words and the current tail. */
  async hear(sound: Float32Array, wantsTail: (soundMs: number) => boolean): Promise<Heard> {
    const texts: string[] = [];
    for (const piece of this.segments.add(sound)) texts.push(await this.#close(piece));
    const open = this.segments.open();
    if (open === null || !wantsTail((open.length / sampleRate) * 1_000)) {
      // Keep the preview between updates only if it belongs to the same piece.
      if (open === null || texts.length > 0) this.#tail = "";
    } else texts.push(await this.#follow(open));
    return { text: joined(texts), tail: this.#tail };
  }

  async finish(): Promise<string> {
    const last = this.segments.finish();
    return last === null ? "" : this.#close(last);
  }

  async #close(piece: Float32Array): Promise<string> {
    // At the 10s limit, the cut can fall before the preview ends. Reusing a preview
    // that extends past the cut would repeat words from the next piece.
    const known =
      this.#decoded !== null && this.#decoded.samples <= piece.length ? this.#decoded : null;
    let text = known?.text ?? "";
    if (known?.samples !== piece.length) {
      const heard = await this.decode(piece);
      // A shorter result with a gap may have lost words already shown.
      if (heard.whole || heard.text.length > text.length) text = this.#read(heard.text);
    }
    this.#last = [];
    this.#next = null;
    this.#decoded = null;
    this.#tail = "";
    return text;
  }

  /** Returns only the words we can make final before the speaker pauses. */
  async #follow(open: Float32Array): Promise<string> {
    let heard = await this.decode(open);
    let samples = open.length;
    // Keep the last preview if this decode appears to have skipped words.
    if (!heard.whole && heard.text.length < this.#tail.length) return "";
    let confirmed = "";
    const at = agreedWords(this.#last, heard.words, open.length / sampleRate);
    const next = heard.words[at];
    if (at > 0 && next) {
      const from = Math.max(0, next.start - cutSeconds) * sampleRate;
      const cut = quietestWindow(open, from, next.start * sampleRate);
      const rest = await this.decode(open.slice(cut));
      // A quiet spot can fall inside a word. Check that the next word survived.
      if (cut > 0 && bare(rest.words[0]?.text) === bare(next.text)) {
        confirmed = this.#read(joined(heard.words.slice(0, at).map(({ text }) => text)));
        this.segments.drop(cut);
        this.#next = next.text;
        heard = rest;
        samples -= cut;
      }
    }
    this.#last = heard.words;
    this.#tail = this.#read(heard.text);
    this.#decoded = { samples, text: this.#tail };
    return confirmed;
  }

  /** Restore the original case because the model capitalizes each new piece. */
  #read(text: string): string {
    const next = this.#next;
    const first = /^\S*/.exec(text)?.[0] ?? "";
    if (next === null || bare(first) !== bare(next)) return text;
    return next.slice(0, 1) + text.slice(1);
  }
}

/** Count matching words from the start, stopping before a gap or an uncertain ending. */
export function agreedWords(
  last: readonly SpokenWord[],
  words: readonly SpokenWord[],
  seconds: number,
): number {
  if (seconds < confirmAfterSeconds) return 0;
  const stop = words.findIndex((word, at) => {
    const before = last[at];
    const next = words[at + 1];
    return !(
      before?.text === word.text &&
      Math.abs(before.start - word.start) <= sameStartSeconds &&
      next !== undefined &&
      next.start <= seconds - unsureSeconds &&
      next.start - word.start <= longestGapSeconds
    );
  });
  return Math.max(0, stop);
}

const joined = (texts: readonly string[]) => texts.reduce(joinWords, "");

/** A cut can change capitalization and punctuation. */
const bare = (word = "") => word.toLowerCase().replace(/[^\p{L}\p{N}]+$/u, "");
