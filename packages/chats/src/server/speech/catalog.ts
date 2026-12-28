// Pin each URL to a revision and verify its hash so upstream changes cannot replace the files.

/** Each download has an expected size and SHA-256 hash. */
export type SpeechFile = { name: string; url: string; bytes: number; sha256: string };

export type SpeechModelEntry = {
  name: string;
  maker: string;
  license: string;
  /** Attribution required by the license, if any. */
  credit: string | null;
  /** Minimum available memory in bytes when the system reports it. */
  memoryBytes: number;
  languages: readonly string[];
  /** Model format and filenames expected by the runtime. */
  load: {
    kind: "transducer";
    modelType: string;
    encoder: string;
    decoder: string;
    joiner: string;
    tokens: string;
  };
  /** Measured time in seconds to transcribe a short sentence on each tested platform. */
  sentenceSeconds: Readonly<Partial<Record<`${string}-${string}`, number>>>;
  /** Published word error rate as a percentage, with the test and source, if available. */
  accuracy: { wordErrorRate: number; test: string; source: string } | null;
  files: readonly SpeechFile[];
};

const parakeet =
  "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/1b9656b62082e659d631466eedad15e7fa75b2e0";

/**
 * The Hugging Face copy lists no license. This file is identical to the one at tag v4.0
 * in the original Silero VAD project, which uses the MIT license.
 */
export const voiceDetector: SpeechFile = {
  name: "silero_vad.onnx",
  url: "https://huggingface.co/csukuangfj/vad/resolve/fba88cd2e921609e7675c3aaf51e0b9b295da4bc/silero_vad.onnx",
  bytes: 1_807_522,
  sha256: "a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28",
};

export const speechModels = {
  "parakeet-tdt-0.6b-v3": {
    name: "Parakeet TDT 0.6B v3",
    maker: "NVIDIA",
    license: "CC BY 4.0",
    credit: "Parakeet TDT 0.6B v3 by NVIDIA, CC BY 4.0",
    memoryBytes: 1_500_000_000,
    languages: [
      "Bulgarian",
      "Croatian",
      "Czech",
      "Danish",
      "Dutch",
      "English",
      "Estonian",
      "Finnish",
      "French",
      "German",
      "Greek",
      "Hungarian",
      "Italian",
      "Latvian",
      "Lithuanian",
      "Maltese",
      "Polish",
      "Portuguese",
      "Romanian",
      "Russian",
      "Slovak",
      "Slovenian",
      "Spanish",
      "Swedish",
      "Ukrainian",
    ],
    load: {
      kind: "transducer",
      modelType: "nemo_transducer",
      encoder: "encoder.int8.onnx",
      decoder: "decoder.int8.onnx",
      joiner: "joiner.int8.onnx",
      tokens: "tokens.txt",
    },
    sentenceSeconds: { "linux-arm64": 0.6 },
    accuracy: {
      wordErrorRate: 6.34,
      test: "Open ASR Leaderboard, English average",
      source: "https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3",
    },
    files: [
      {
        name: "encoder.int8.onnx",
        url: `${parakeet}/encoder.int8.onnx`,
        bytes: 653_312_901,
        sha256: "75746d7d8c3c386eb12e4a853f97bc821c577f2635aba078777ed3466c5dfd2f",
      },
      {
        name: "decoder.int8.onnx",
        url: `${parakeet}/decoder.int8.onnx`,
        bytes: 11_845_274,
        sha256: "0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5",
      },
      {
        name: "joiner.int8.onnx",
        url: `${parakeet}/joiner.int8.onnx`,
        bytes: 6_355_277,
        sha256: "cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98",
      },
      {
        name: "tokens.txt",
        url: `${parakeet}/tokens.txt`,
        bytes: 93_939,
        sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
      },
    ],
  },
} satisfies Record<string, SpeechModelEntry>;

export const defaultModel: keyof typeof speechModels = "parakeet-tdt-0.6b-v3";

export type SpeechCatalog = Readonly<Record<string, SpeechModelEntry>>;
