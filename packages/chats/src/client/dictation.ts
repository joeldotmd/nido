import { ChatsLimits } from "../contract/limits";
import type { DictatedText } from "../contract/speech";
import {
  MicrophoneError,
  type Microphone,
  type MicrophoneHandlers,
  type MicrophoneProblem,
} from "./mic-capture";

export type DictationTransport = {
  start(): Promise<{ id: string }>;
  sound(id: string, sound: Blob): Promise<DictatedText>;
  finish(id: string): Promise<DictatedText>;
  cancel(id: string): Promise<unknown>;
};

export type DictationProblem =
  | { kind: "microphone"; problem: MicrophoneProblem }
  | { kind: "microphone-lost" }
  /** More than 30s of sound is waiting for transcription. */
  | { kind: "too-slow" }
  | { kind: "server"; error: unknown };

export type DictationState = {
  /** While asking, we wait for microphone access. While starting, we record as the model loads. */
  phase: "idle" | "asking" | "starting" | "listening" | "finishing";
  /** Final words so far. Empty again when dictation ends. */
  text: string;
  /** Words the next reply can replace or clear. */
  tail: string;
  /** The current transcription request has taken more than 1s. */
  late: boolean;
  problem: DictationProblem | null;
};

export type DictationOptions = {
  transport: DictationTransport;
  /** Check the page before loading the model so an unsupported page never starts a session. */
  microphoneProblem(): MicrophoneProblem | null;
  openMicrophone(handlers: MicrophoneHandlers): Promise<Microphone>;
  onChange(state: DictationState): void;
  /**
   * Pass the visible words to the draft once, including any still dimmed when dictation ends.
   * Skip this callback if there are no words or the user discards the dictation.
   */
  onEnd(text: string): void;
};

/** At 16 kHz, 30s of 16-bit samples fits under the 1 MB request limit. */
const mostSamples = 30 * ChatsLimits.speechSampleRate;
const lateMs = 1_000;

/** Each start gets a distinct object so late replies from earlier runs can be ignored. */
type Run = {
  mic: Microphone | null;
  session: string | null;
  openedAt: number;
  opening: Promise<void>;
  pieces: Int16Array<ArrayBuffer>[];
  sending: Promise<void> | null;
  /** Stop dictating, Send, and a microphone disconnect share one wait for the last words. */
  ending: Promise<string | null> | null;
};

const idle: DictationState = { phase: "idle", text: "", tail: "", late: false, problem: null };

export class Dictation {
  #state = idle;
  #run: Run | null = null;

  constructor(private readonly options: DictationOptions) {}

  get state(): DictationState {
    return this.#state;
  }

  /** Microphone level from 0 (silence) to 1 (loudest). */
  level(): number {
    return this.#run?.mic?.level() ?? 0;
  }

  async start(): Promise<void> {
    if (this.#run) return;
    const problem = this.options.microphoneProblem();
    if (problem) return this.#set({ ...idle, problem: { kind: "microphone", problem } });
    const run: Run = {
      mic: null,
      session: null,
      openedAt: 0,
      opening: Promise.resolve(),
      pieces: [],
      sending: null,
      ending: null,
    };
    this.#run = run;
    this.#set({ ...idle, phase: "asking" });
    run.opening = this.#openSession(run);
    await Promise.all([this.#openMicrophone(run), run.opening]);
  }

  /**
   * Waits for the model and returns the text through the last recorded sample.
   * If dictation is already ending, returns the same pending result.
   * Returns null on failure or discard, or when idle.
   */
  async stop(): Promise<string | null> {
    const run = this.#run;
    if (!run) return null;
    if (run.ending) return run.ending;
    // Before the microphone opens, there's no recording to finish.
    if (!run.mic) return this.#end(run, null);
    return this.#finish(run, null);
  }

  #finish(run: Run, problem: DictationProblem | null): Promise<string | null> {
    return (run.ending ??= this.#lastWords(run, problem));
  }

  async #lastWords(run: Run, problem: DictationProblem | null): Promise<string | null> {
    this.#set({ phase: "finishing" });
    await run.mic?.stop();
    await run.opening;
    while (this.#run === run && (run.sending || run.pieces.length > 0)) await this.#send(run);
    if (this.#run !== run || run.session === null) return null;
    try {
      const heard = await this.#answer(run, this.options.transport.finish(run.session));
      if (this.#run !== run) return null;
      run.session = null;
      this.#add(heard);
      return this.#end(run, problem);
    } catch (error) {
      if (this.#run === run) this.#end(run, { kind: "server", error });
      return null;
    }
  }

  /** Discards both the recording and the text so far. */
  cancel(): void {
    if (!this.#run) return;
    this.#state = idle;
    this.#end(this.#run, null);
  }

  async #openMicrophone(run: Run): Promise<void> {
    try {
      const mic = await this.options.openMicrophone({
        onSound: (piece) => this.#hear(run, piece),
        onLost: () => {
          if (this.#run !== run || run.ending) return;
          // Transcribe the words since the last pause before reporting the disconnect.
          if (run.mic) void this.#finish(run, { kind: "microphone-lost" });
          else this.#end(run, { kind: "microphone-lost" });
        },
      });
      if (this.#run !== run) return void mic.stop();
      run.mic = mic;
      // The session can expire while the browser asks for microphone access.
      // Reopen it after half the timeout so there's time to send the first sound.
      if (run.session !== null && Date.now() - run.openedAt > ChatsLimits.speechSilenceMs / 2) {
        void this.#forget(run.session);
        run.session = null;
        run.opening = this.#openSession(run);
      }
      this.#set({ phase: run.session === null ? "starting" : "listening" });
    } catch (error) {
      if (this.#run !== run) return;
      const problem = error instanceof MicrophoneError ? error.problem : "failed";
      this.#end(run, { kind: "microphone", problem });
    }
  }

  async #openSession(run: Run): Promise<void> {
    try {
      const { id } = await this.options.transport.start();
      if (this.#run !== run) return this.#forget(id);
      run.session = id;
      run.openedAt = Date.now();
      if (this.#state.phase === "starting") this.#set({ phase: "listening" });
      void this.#send(run);
    } catch (error) {
      if (this.#run === run) this.#end(run, { kind: "server", error });
    }
  }

  #hear(run: Run, piece: Int16Array<ArrayBuffer>): void {
    if (this.#run !== run) return;
    run.pieces.push(piece);
    // Loading can take time even when the model can keep up with speech.
    const waiting = run.pieces.reduce((total, { length }) => total + length, 0);
    if (run.session !== null && waiting > mostSamples)
      return void this.#end(run, { kind: "too-slow" });
    void this.#send(run);
  }

  /** Only one request can send sound at a time so the server hears it in order. */
  #send(run: Run): Promise<void> {
    if (run.session === null) return Promise.resolve();
    run.sending ??= this.#sendAll(run, run.session).finally(() => (run.sending = null));
    return run.sending;
  }

  async #sendAll(run: Run, session: string): Promise<void> {
    try {
      while (this.#run === run && run.pieces.length > 0) {
        const sound = new Blob(take(run.pieces));
        const heard = await this.#answer(run, this.options.transport.sound(session, sound));
        if (this.#run === run) this.#add(heard);
      }
    } catch (error) {
      if (this.#run === run) this.#end(run, { kind: "server", error });
    }
  }

  async #answer(run: Run, answer: Promise<DictatedText>): Promise<DictatedText> {
    const timer = setTimeout(() => {
      if (this.#run === run) this.#set({ late: true });
    }, lateMs);
    try {
      return await answer;
    } finally {
      clearTimeout(timer);
      if (this.#run === run && this.#state.late) this.#set({ late: false });
    }
  }

  #add({ text, tail }: DictatedText): void {
    if (text === "" && tail === this.#state.tail) return;
    this.#set({ text: joinWords(this.#state.text, text), tail });
  }

  #end(run: Run, problem: DictationProblem | null): string {
    this.#run = null;
    void run.mic?.stop();
    if (run.session !== null) void this.#forget(run.session);
    // The last reply normally clears the tail. If dictation ends early, keep what the user saw.
    const text = joinWords(this.#state.text, this.#state.tail);
    if (text) this.options.onEnd(text);
    this.#set({ ...idle, problem });
    return text;
  }

  async #forget(id: string): Promise<void> {
    await this.options.transport.cancel(id).catch(() => {});
  }

  #set(change: Partial<DictationState>): void {
    this.#state = { ...this.#state, ...change };
    this.options.onChange(this.#state);
  }
}

/**
 * Use the same spacing in the preview and the draft. Add a space between nonempty parts unless
 * the first already ends in whitespace.
 */
export function joinWords(before: string, words: string): string {
  return before === "" || words === "" || /\s$/.test(before)
    ? before + words
    : `${before} ${words}`;
}

/** Combine queued pieces into one request, leaving any excess for the next one. */
function take(pieces: Int16Array<ArrayBuffer>[]): Int16Array<ArrayBuffer>[] {
  let samples = 0;
  const fits = pieces.findIndex(({ length }) => (samples += length) > mostSamples);
  return pieces.splice(0, fits === -1 ? pieces.length : Math.max(fits, 1));
}
