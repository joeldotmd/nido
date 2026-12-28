import { ChatsLimits } from "../contract/limits";
import {
  MicrophoneError,
  type Microphone,
  type MicrophoneHandlers,
  type MicrophoneProblem,
} from "./mic-capture";

export type DictationTransport = {
  start(): Promise<{ id: string }>;
  sound(id: string, sound: Blob): Promise<{ text: string }>;
  finish(id: string): Promise<{ text: string }>;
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
  /** If dictation fails, the text so far stays available. */
  text: string;
  problem: DictationProblem | null;
};

export type DictationOptions = {
  transport: DictationTransport;
  openMicrophone(handlers: MicrophoneHandlers): Promise<Microphone>;
  onChange(state: DictationState): void;
};

/** At 16 kHz, 30s of 16-bit samples fits under the 1 MB request limit. */
const mostSamples = 30 * ChatsLimits.speechSampleRate;

/** Each start gets a distinct object so late replies from earlier runs can be ignored. */
type Run = {
  mic: Microphone | null;
  session: string | null;
  openedAt: number;
  opening: Promise<void>;
  pieces: Int16Array<ArrayBuffer>[];
  sending: Promise<void> | null;
};

const idle: DictationState = { phase: "idle", text: "", problem: null };

export class Dictation {
  #state = idle;
  #run: Run | null = null;

  constructor(private readonly options: DictationOptions) {}

  get state(): DictationState {
    return this.#state;
  }

  async start(): Promise<void> {
    if (this.#run) return;
    const run: Run = {
      mic: null,
      session: null,
      openedAt: 0,
      opening: Promise.resolve(),
      pieces: [],
      sending: null,
    };
    this.#run = run;
    this.#set({ phase: "asking", text: "", problem: null });
    run.opening = this.#openSession(run);
    await Promise.all([this.#openMicrophone(run), run.opening]);
  }

  /** Waits for the model if needed and returns the text through the last recorded sample. */
  async stop(): Promise<string> {
    const run = this.#run;
    if (!run || this.#state.phase === "finishing") return this.#state.text;
    // Before the microphone opens, there's no recording to finish.
    if (!run.mic) return this.#end(run, null);
    return this.#finish(run, null);
  }

  async #finish(run: Run, problem: DictationProblem | null): Promise<string> {
    this.#set({ phase: "finishing" });
    await run.mic?.stop();
    await run.opening;
    while (this.#run === run && (run.sending || run.pieces.length > 0)) await this.#send(run);
    if (this.#run !== run || run.session === null) return this.#state.text;
    try {
      const { text } = await this.options.transport.finish(run.session);
      if (this.#run !== run) return this.#state.text;
      run.session = null;
      this.#add(text);
      return this.#end(run, problem);
    } catch (error) {
      return this.#end(run, { kind: "server", error });
    }
  }

  /** Discards both the recording and the text so far. */
  cancel(): void {
    if (!this.#run) return;
    this.#end(this.#run, null);
    this.#set(idle);
  }

  async #openMicrophone(run: Run): Promise<void> {
    try {
      const mic = await this.options.openMicrophone({
        onSound: (piece) => this.#hear(run, piece),
        onLost: () => {
          if (this.#run !== run || this.#state.phase === "finishing") return;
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
        const { text } = await this.options.transport.sound(session, new Blob(take(run.pieces)));
        if (this.#run === run) this.#add(text);
      }
    } catch (error) {
      if (this.#run === run) this.#end(run, { kind: "server", error });
    }
  }

  #add(text: string): void {
    if (text) this.#set({ text: [this.#state.text, text].filter(Boolean).join(" ") });
  }

  #end(run: Run, problem: DictationProblem | null): string {
    this.#run = null;
    void run.mic?.stop();
    if (run.session !== null) void this.#forget(run.session);
    this.#set({ phase: "idle", problem });
    return this.#state.text;
  }

  async #forget(id: string): Promise<void> {
    await this.options.transport.cancel(id).catch(() => {});
  }

  #set(change: Partial<DictationState>): void {
    this.#state = { ...this.#state, ...change };
    this.options.onChange(this.#state);
  }
}

/** Combine queued pieces into one request, leaving any excess for the next one. */
function take(pieces: Int16Array<ArrayBuffer>[]): Int16Array<ArrayBuffer>[] {
  let samples = 0;
  const fits = pieces.findIndex(({ length }) => (samples += length) > mostSamples);
  return pieces.splice(0, fits === -1 ? pieces.length : Math.max(fits, 1));
}
