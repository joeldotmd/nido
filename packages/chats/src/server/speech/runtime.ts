import { createRequire } from "node:module";
import path from "node:path";
import { z } from "zod";
import type { SpeechModelEntry } from "./catalog";
import { sampleRate, windowSize, type VoiceDetector } from "./segments";
import { spokenWords, type Transcript } from "./transcript";

// Chats installs sherpa-onnx on demand, so its types are unavailable at build time. Describe only
// the methods we use and validate each transcription.

type Recognizer = {
  createStream(): { acceptWaveform(sound: { samples: Float32Array; sampleRate: number }): void };
  decodeAsync(stream: unknown): Promise<unknown>;
};
type Vad = {
  acceptWaveform(samples: Float32Array): void;
  isDetected(): boolean;
  isEmpty(): boolean;
  pop(): void;
};
type Runtime = {
  Vad: new (config: unknown, bufferSeconds: number) => Vad;
  OfflineRecognizer: { createAsync(config: unknown): Promise<Recognizer> };
};

const ResultSchema = z.object({
  text: z.string(),
  tokens: z.array(z.string()),
  timestamps: z.array(z.number()),
});

/** Load this package only in the speech process because it runs native code. */
export function loadRuntime(folder: string, main: string): Runtime {
  return createRequire(path.join(folder, "package.json"))(main) as Runtime;
}

/** Loads the model once and returns a function that transcribes one clip per call. */
export async function loadModel(
  runtime: Runtime,
  { load }: Pick<SpeechModelEntry, "load">,
  folder: string,
): Promise<(samples: Float32Array) => Promise<Transcript>> {
  const at = (file: string) => path.join(folder, file);
  const recognizer = await runtime.OfflineRecognizer.createAsync({
    featConfig: { sampleRate, featureDim: 80 },
    modelConfig: {
      ...(load.kind === "transducer"
        ? {
            transducer: {
              encoder: at(load.encoder),
              decoder: at(load.decoder),
              joiner: at(load.joiner),
            },
            modelType: load.modelType,
          }
        : // Omit the language so Whisper detects it for each clip.
          // sherpa-onnx recommends 300 tail padding frames for multilingual models.
          // The default takes longer.
          { whisper: { encoder: at(load.encoder), decoder: at(load.decoder), tailPaddings: 300 } }),
      tokens: at(load.tokens),
      numThreads: 2,
      provider: "cpu",
      debug: 0,
    },
  });
  return async (samples) => {
    const stream = recognizer.createStream();
    stream.acceptWaveform({ samples, sampleRate });
    const { text, tokens, timestamps } = ResultSchema.parse(await recognizer.decodeAsync(stream));
    return { text: text.trim(), words: spokenWords(tokens, timestamps) };
  };
}

export function loadDetector(runtime: Runtime, folder: string, file: string): () => VoiceDetector {
  const config = {
    sileroVad: {
      model: path.join(folder, file),
      threshold: 0.5,
      minSpeechDuration: 0.25,
      minSilenceDuration: 0.5,
      // After 8s of speech, the detector also accepts pauses shorter than 500ms.
      maxSpeechDuration: 8,
      windowSize,
    },
    sampleRate,
    numThreads: 1,
    debug: false,
  };
  return () => {
    // Each detector tracks one stream of speech, so each dictation needs its own.
    const vad = new runtime.Vad(config, 60);
    return (samples) => {
      vad.acceptWaveform(samples);
      // We only need the speech flag. The detector would otherwise retain every finished segment.
      while (!vad.isEmpty()) vad.pop();
      return vad.isDetected();
    };
  };
}
