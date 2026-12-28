import { ChatsRequestError, type ChatsRequestErrorCode } from "../threads/request-error";
import type { Decode } from "./process-messages";
import { SpeechError, type SpeechErrorKind, type SpeechProcess } from "./speech-process";
import type { SpeechText } from "./speech-process";

/** A closed tab can stop sending sound without canceling the dictation. */
const silenceMs = 60_000;

const errorCodes: Record<SpeechErrorKind, ChatsRequestErrorCode> = {
  "not-installed": "speech-model-not-installed",
  "not-enough-memory": "not-enough-memory",
  stopped: "dictation-stopped",
  failed: "transcription-failed",
};

export type DictationsOptions = {
  process: Pick<SpeechProcess, "open" | "listen" | "finish" | "drop">;
  keepDecodes(modelId: string, decodes: readonly Decode[]): Promise<void>;
  /** Time between sound requests before an abandoned dictation expires. */
  silenceMs?: number;
};

/** All chats in a Home share the active speech model. */
export class Dictations {
  readonly #open = new Map<string, ReturnType<typeof setTimeout> | undefined>();

  constructor(private readonly options: DictationsOptions) {}

  /** Waits for the active model to load before returning the dictation ID. */
  async start(): Promise<string> {
    const id = crypto.randomUUID();
    await answered(this.options.process.open(id));
    this.#open.set(id, undefined);
    this.#wait(id);
    return id;
  }

  async listen(id: string, sound: Uint8Array): Promise<string> {
    this.#pause(id);
    const text = await this.#text(id, this.options.process.listen(id, sound));
    this.#wait(id);
    return text;
  }

  /** Decodes any speech left after the last pause and closes the dictation. */
  async finish(id: string): Promise<string> {
    this.#pause(id);
    this.#open.delete(id);
    return this.#text(id, this.options.process.finish(id));
  }

  async cancel(id: string): Promise<void> {
    if (!this.#open.has(id)) return;
    this.#pause(id);
    this.#open.delete(id);
    await this.options.process.drop(id).catch(() => {});
  }

  close(): void {
    for (const timer of this.#open.values()) clearTimeout(timer);
    this.#open.clear();
  }

  async #text(id: string, asked: Promise<SpeechText>): Promise<string> {
    try {
      const { text, decodes, modelId } = await answered(asked);
      // A failed write to state.json mustn't cost the caller the transcript.
      void this.options.keepDecodes(modelId, decodes).catch(() => {});
      return text;
    } catch (error) {
      this.#open.delete(id);
      throw error;
    }
  }

  #pause(id: string): void {
    if (!this.#open.has(id)) throw requestError(new SpeechError("stopped"));
    clearTimeout(this.#open.get(id));
  }

  #wait(id: string): void {
    if (!this.#open.has(id)) return;
    clearTimeout(this.#open.get(id));
    const timer = setTimeout(() => void this.cancel(id), this.options.silenceMs ?? silenceMs);
    timer.unref();
    this.#open.set(id, timer);
  }
}

function requestError(error: SpeechError): ChatsRequestError {
  return new ChatsRequestError(errorCodes[error.kind], error.message);
}

async function answered<Answer>(asked: Promise<Answer>): Promise<Answer> {
  try {
    return await asked;
  } catch (error) {
    throw error instanceof SpeechError ? requestError(error) : error;
  }
}
