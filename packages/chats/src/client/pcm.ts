/** Averages input samples at the new rate and emits fixed-size pieces of signed 16-bit PCM. */
export class SpeechSound {
  readonly #ratio: number;
  /** Weighted sum and total weight for the output sample in progress. */
  #sum = 0;
  #weight = 0;
  #piece: Int16Array<ArrayBuffer>;
  #filled = 0;

  constructor(
    inputRate: number,
    outputRate: number,
    private readonly pieceSamples: number,
    private readonly onPiece: (piece: Int16Array<ArrayBuffer>) => void,
  ) {
    this.#ratio = inputRate / outputRate;
    this.#piece = new Int16Array(pieceSamples);
  }

  add(samples: Float32Array): void {
    for (const sample of samples) {
      // An input sample can straddle the boundary between two output samples.
      let left = 1;
      while (this.#weight + left >= this.#ratio) {
        const used = this.#ratio - this.#weight;
        this.#push((this.#sum + sample * used) / this.#ratio);
        left -= used;
        this.#sum = 0;
        this.#weight = 0;
      }
      this.#sum += sample * left;
      this.#weight += left;
    }
  }

  /** Emits the last partial piece, if any. */
  flush(): void {
    if (this.#filled > 0) this.onPiece(this.#piece.slice(0, this.#filled));
    this.#filled = 0;
  }

  #push(sample: number): void {
    this.#piece[this.#filled] = Math.round(Math.max(-1, Math.min(1, sample)) * 32_767);
    this.#filled += 1;
    if (this.#filled < this.pieceSamples) return;
    this.onPiece(this.#piece);
    this.#piece = new Int16Array(this.pieceSamples);
    this.#filled = 0;
  }
}
