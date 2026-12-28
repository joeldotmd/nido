import { ChatsLimits } from "../../contract/limits";

export const sampleRate = ChatsLimits.speechSampleRate;
/** Samples the voice detector reads at a time (32ms). */
export const windowSize = 512;
const windows = (seconds: number) => Math.round((seconds * sampleRate) / windowSize);
/** The detector can lag by 250ms. Keep the start of the first word. */
const windowsBefore = windows(0.5);
/** Force a cut after 10s even if the speaker never pauses. */
const longestWindows = windows(10);
/** Look for a quiet place to cut in the final 1s of audio. */
const cutWindows = windows(1);

/** Reports whether someone is speaking after processing this window. */
export type VoiceDetector = (window: Float32Array) => boolean;

export class Segments {
  #part = new Float32Array(0);
  #open: Float32Array[] = [];
  #speaking = false;

  constructor(private readonly detect: VoiceDetector) {}

  /** Returns only the pieces completed by these samples. */
  add(sound: Float32Array): Float32Array[] {
    const closed: Float32Array[] = [];
    const samples = joined([this.#part, sound]);
    const whole = samples.length - (samples.length % windowSize);
    this.#part = samples.slice(whole);
    for (let at = 0; at < whole; at += windowSize) {
      const window = samples.slice(at, at + windowSize);
      const spoke = this.#speaking;
      this.#speaking = this.detect(window);
      this.#open.push(window);
      if (spoke && !this.#speaking) closed.push(joined(this.#open.splice(0)));
      else if (!this.#speaking) this.#open.splice(0, this.#open.length - windowsBefore);
      else if (this.#open.length >= longestWindows) closed.push(this.#cut());
    }
    return closed;
  }

  /** Returns the remaining piece, or null if nobody was speaking. */
  finish(): Float32Array | null {
    const open = joined([...this.#open.splice(0), this.#part]);
    this.#part = new Float32Array(0);
    const spoke = this.#speaking;
    this.#speaking = false;
    return spoke ? open : null;
  }

  /** Split after the quietest window and keep the rest for the next piece. */
  #cut(): Float32Array {
    let quietest = this.#open.length - 1;
    for (let at = this.#open.length - cutWindows; at < this.#open.length; at += 1) {
      if (loudness(this.#open[at]) < loudness(this.#open[quietest])) quietest = at;
    }
    return joined(this.#open.splice(0, quietest + 1));
  }
}

function loudness(window: Float32Array | undefined): number {
  return window?.reduce((total, sample) => total + sample * sample, 0) ?? 0;
}

function joined(parts: readonly Float32Array[]): Float32Array<ArrayBuffer> {
  const all = new Float32Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}
