// Pin each URL to a revision and verify its hash so upstream changes cannot replace the files.

/** Each download has an expected size and SHA-256 hash. */
export type SpeechFile = { name: string; url: string; bytes: number; sha256: string };

export type SpeechModelEntry = {
  name: string;
  /** The list uses this name. The details show the full name. */
  shortName: string;
  maker: string;
  license: string;
  /** Attribution required by the license, if any. */
  credit: string | null;
  /** Minimum available memory in bytes when the system reports it. */
  memoryBytes: number;
  /**
   * Memory the loaded model holds. The catalog's memoryBytes sets the minimum total
   * memory a computer needs before we offer the model.
   */
  heldBytes: number;
  languages: readonly string[];
  /** Model format and filenames expected by the runtime. */
  load:
    | {
        kind: "transducer";
        modelType: string;
        encoder: string;
        decoder: string;
        joiner: string;
        tokens: string;
      }
    | { kind: "whisper"; encoder: string; decoder: string; tokens: string };
  /** Measured time in seconds to transcribe a short sentence on each tested platform. */
  sentenceSeconds: Readonly<Partial<Record<`${string}-${string}`, number>>>;
  /** Published word error rate as a percentage, with the test and source, if available. */
  accuracy: { wordErrorRate: number; test: string; source: string } | null;
  files: readonly SpeechFile[];
};

const parakeet =
  "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/1b9656b62082e659d631466eedad15e7fa75b2e0";

const whisperSmall =
  "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/8f3c18b358db4d1f2fc1eae49d75cd20989e4309";
const whisperTurbo =
  "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-turbo/resolve/2ca6ff69fc878651b770880507669577ac41c2ff";

const whisperLanguages = [
  "Afrikaans",
  "Albanian",
  "Amharic",
  "Arabic",
  "Armenian",
  "Assamese",
  "Azerbaijani",
  "Bashkir",
  "Basque",
  "Belarusian",
  "Bengali",
  "Bosnian",
  "Breton",
  "Bulgarian",
  "Burmese",
  "Catalan",
  "Chinese",
  "Croatian",
  "Czech",
  "Danish",
  "Dutch",
  "English",
  "Estonian",
  "Faroese",
  "Finnish",
  "French",
  "Galician",
  "Georgian",
  "German",
  "Greek",
  "Gujarati",
  "Haitian Creole",
  "Hausa",
  "Hawaiian",
  "Hebrew",
  "Hindi",
  "Hungarian",
  "Icelandic",
  "Indonesian",
  "Italian",
  "Japanese",
  "Javanese",
  "Kannada",
  "Kazakh",
  "Khmer",
  "Korean",
  "Lao",
  "Latin",
  "Latvian",
  "Lingala",
  "Lithuanian",
  "Luxembourgish",
  "Macedonian",
  "Malagasy",
  "Malay",
  "Malayalam",
  "Maltese",
  "Maori",
  "Marathi",
  "Mongolian",
  "Nepali",
  "Norwegian",
  "Nynorsk",
  "Occitan",
  "Pashto",
  "Persian",
  "Polish",
  "Portuguese",
  "Punjabi",
  "Romanian",
  "Russian",
  "Sanskrit",
  "Serbian",
  "Shona",
  "Sindhi",
  "Sinhala",
  "Slovak",
  "Slovenian",
  "Somali",
  "Spanish",
  "Sundanese",
  "Swahili",
  "Swedish",
  "Tagalog",
  "Tajik",
  "Tamil",
  "Tatar",
  "Telugu",
  "Thai",
  "Tibetan",
  "Turkish",
  "Turkmen",
  "Ukrainian",
  "Urdu",
  "Uzbek",
  "Vietnamese",
  "Welsh",
  "Yiddish",
  "Yoruba",
];

/** Both Whisper models use the same token file. */
const whisperTokens = {
  bytes: 816_730,
  sha256: "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126",
};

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
    shortName: "Parakeet",
    maker: "NVIDIA",
    license: "CC BY 4.0",
    credit: "Parakeet TDT 0.6B v3 by NVIDIA, CC BY 4.0",
    memoryBytes: 1_500_000_000,
    heldBytes: 830_000_000,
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
  "whisper-small": {
    name: "Whisper small",
    shortName: "Whisper small",
    maker: "OpenAI",
    license: "Apache 2.0",
    credit: null,
    memoryBytes: 1_500_000_000,
    heldBytes: 850_000_000,
    languages: whisperLanguages,
    load: {
      kind: "whisper",
      encoder: "small-encoder.int8.onnx",
      decoder: "small-decoder.int8.onnx",
      tokens: "small-tokens.txt",
    },
    sentenceSeconds: { "linux-arm64": 2.5 },
    accuracy: null,
    files: [
      {
        name: "small-encoder.int8.onnx",
        url: `${whisperSmall}/small-encoder.int8.onnx`,
        bytes: 112_442_483,
        sha256: "4cbe7b22fa9026b843b60a68640c747de05bafb1a11b57edc0e66c232d9f33a9",
      },
      {
        name: "small-decoder.int8.onnx",
        url: `${whisperSmall}/small-decoder.int8.onnx`,
        bytes: 262_226_114,
        sha256: "acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee",
      },
      { name: "small-tokens.txt", url: `${whisperSmall}/small-tokens.txt`, ...whisperTokens },
    ],
  },
  "whisper-large-v3-turbo": {
    name: "Whisper turbo",
    shortName: "Whisper turbo",
    maker: "OpenAI",
    license: "MIT",
    credit: null,
    memoryBytes: 2_500_000_000,
    heldBytes: 1_500_000_000,
    languages: whisperLanguages,
    load: {
      kind: "whisper",
      encoder: "turbo-encoder.int8.onnx",
      decoder: "turbo-decoder.int8.onnx",
      tokens: "turbo-tokens.txt",
    },
    sentenceSeconds: { "linux-arm64": 10 },
    accuracy: {
      wordErrorRate: 7.83,
      test: "Open ASR Leaderboard, English average",
      source: "https://huggingface.co/spaces/hf-audio/open_asr_leaderboard",
    },
    files: [
      {
        name: "turbo-encoder.int8.onnx",
        url: `${whisperTurbo}/turbo-encoder.int8.onnx`,
        bytes: 674_716_297,
        sha256: "b02dcdf54f348741e93fe732b67d933c8dcb6735655f710640143081db38878b",
      },
      {
        name: "turbo-decoder.int8.onnx",
        url: `${whisperTurbo}/turbo-decoder.int8.onnx`,
        bytes: 361_080_764,
        sha256: "20accd02388482eb3a46bd615631adfdc85e1eb2c7db9ea3f02a40ffe6b81547",
      },
      { name: "turbo-tokens.txt", url: `${whisperTurbo}/turbo-tokens.txt`, ...whisperTokens },
    ],
  },
} satisfies Record<string, SpeechModelEntry>;

export const defaultModel: keyof typeof speechModels = "parakeet-tdt-0.6b-v3";

export type SpeechCatalog = Readonly<Record<string, SpeechModelEntry>>;
