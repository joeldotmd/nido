import { ChatsLimits } from "../../contract/limits";
import type { DictatedText } from "../../contract/speech";
import { ChatsRequestError, type ChatsRequestErrorCode } from "../threads/request-error";
import type { Decode } from "./process-messages";
import { SpeechError, type SpeechErrorKind, type SpeechProcess } from "./speech-process";
import type { SpeechText } from "./speech-process";

const errorCodes: Record<SpeechErrorKind, ChatsRequestErrorCode> = {
  "not-installed": "speech-model-not-installed",
  "not-enough-memory": "not-enough-memory",
  stopped: "dictation-stopped",
  failed: "transcription-failed",
};

/**
 * Each dictation uses memory in the speech process. Count starts toward the limit
 * so a runaway client can't exhaust that memory with simultaneous requests.
 */
const mostOpen = 8;

export type DictationsOptions = {
  process: Pick<SpeechProcess, "open" | "listen" | "finish" | "drop">;
  keepDecodes(modelId: string, decodes: readonly Decode[]): Promise<void>;
  /** Time between sound requests before an abandoned dictation expires. */
  silenceMs?: number;
};

/** All chats in a Home share the active speech model. */
export class Dictations {
  readonly #open = new Map<string, ReturnType<typeof setTimeout> | undefined>();
  #starting = 0;

  constructor(private readonly options: DictationsOptions) {}

  /** Waits for the active model to load before returning the dictation ID. */
  async start(): Promise<string> {
    if (this.#open.size + this.#starting >= mostOpen) {
      throw new ChatsRequestError("too-many-dictations", "Too many dictations.");
    }
    const id = crypto.randomUUID();
    this.#starting += 1;
    try {
      await answered(this.options.process.open(id));
      this.#open.set(id, undefined);
    } finally {
      this.#starting -= 1;
    }
    this.#wait(id);
    return id;
  }

  async listen(id: string, sound: Uint8Array): Promise<DictatedText> {
    this.#pause(id);
    const answer = await this.#text(id, this.options.process.listen(id, sound));
    this.#wait(id);
    return answer;
  }

  /** Closes the dictation and returns any remaining words as final text. */
  async finish(id: string): Promise<DictatedText> {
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

  async #text(id: string, asked: Promise<SpeechText>): Promise<DictatedText> {
    try {
      const { text, tail, decodes, modelId } = await answered(asked);
      // A failed write to state.json mustn't cost the caller the transcript.
      void this.options.keepDecodes(modelId, decodes).catch(() => {});
      return { text, tail };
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
    const timer = setTimeout(
      () => void this.cancel(id),
      this.options.silenceMs ?? ChatsLimits.speechSilenceMs,
    );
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
