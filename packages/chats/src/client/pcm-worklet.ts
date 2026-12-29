import { ChatsLimits } from "../contract/limits";
import { SpeechSound } from "./pcm";

// TypeScript lacks declarations for these globals on the browser's audio thread.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

const speechRate = ChatsLimits.speechSampleRate;

class SpeechSoundProcessor extends AudioWorkletProcessor {
  #ended = false;
  readonly #sound = new SpeechSound(sampleRate, speechRate, speechRate / 4, (piece) =>
    this.port.postMessage(piece, [piece.buffer]),
  );

  constructor() {
    super();
    // Any message means stop. Send the remaining samples, then null to signal the end.
    this.port.onmessage = () => {
      this.#ended = true;
      this.#sound.flush();
      this.port.postMessage(null);
    };
  }

  process([input]: Float32Array[][]): boolean {
    const channel = input?.[0];
    if (channel && !this.#ended) this.#sound.add(channel);
    return !this.#ended;
  }
}

registerProcessor("nido-speech-sound", SpeechSoundProcessor);
