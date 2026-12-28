import { createRequire } from "node:module";
import path from "node:path";
import { z } from "zod";
import type { SpeechModelEntry } from "./catalog";

// Chats installs sherpa-onnx on demand, so its types are unavailable at build time. Describe only
// the methods we use and validate each transcription.

type Recognizer = {
  createStream(): { acceptWaveform(sound: { samples: Float32Array; sampleRate: number }): void };
  decodeAsync(stream: unknown): Promise<unknown>;
};
type Runtime = {
  OfflineRecognizer: { createAsync(config: unknown): Promise<Recognizer> };
};

/** Chats sends mono audio at 16 kHz. */
export const sampleRate = 16_000;

const ResultSchema = z.object({ text: z.string() });

/** Load this package only in the speech process because it runs native code. */
export function loadRuntime(folder: string, main: string): Runtime {
  return createRequire(path.join(folder, "package.json"))(main) as Runtime;
}

/** Loads the model once and returns a function that transcribes one clip per call. */
export async function loadModel(
  runtime: Runtime,
  { load }: Pick<SpeechModelEntry, "load">,
  folder: string,
): Promise<(samples: Float32Array) => Promise<string>> {
  const at = (file: string) => path.join(folder, file);
  const recognizer = await runtime.OfflineRecognizer.createAsync({
    featConfig: { sampleRate, featureDim: 80 },
    modelConfig: {
      [load.kind]: {
        encoder: at(load.encoder),
        decoder: at(load.decoder),
        joiner: at(load.joiner),
      },
      tokens: at(load.tokens),
      modelType: load.modelType,
      numThreads: 2,
      provider: "cpu",
      debug: 0,
    },
  });
  return async (samples) => {
    const stream = recognizer.createStream();
    stream.acceptWaveform({ samples, sampleRate });
    return ResultSchema.parse(await recognizer.decodeAsync(stream)).text.trim();
  };
}
