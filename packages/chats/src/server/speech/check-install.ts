// Run `bun packages/chats/src/server/speech/check-install.ts` manually to check the native
// runtime and voice detector in a temporary folder. A recorded clip replaces the large model
// download.
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import { defaultModel, speechModels, voiceDetector, type SpeechFile } from "./catalog";
import { SpeechInstalls } from "./speech-install";
import { platformPackage, speechRuntime } from "./speech-pins";
import { speechEnvironment } from "./speech-process";

const clip: SpeechFile = {
  name: "en.wav",
  url: "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/1b9656b62082e659d631466eedad15e7fa75b2e0/test_wavs/en.wav",
  bytes: 184_608,
  sha256: "148b936b43ce7c546a866e64da059f0458aee2d65e617f16e9d94f06e8d99ed6",
};

const [step, runtimeFolder, modelFolder] = process.argv.slice(2);
if (step === "detect" && runtimeFolder && modelFolder) {
  await detect(runtimeFolder, modelFolder);
} else {
  await check();
}

async function check(): Promise<void> {
  const stateFolder = await mkdtemp(path.join(tmpdir(), "nido-speech-check-"));
  try {
    const entry = { ...speechModels[defaultModel], files: [clip] };
    const installs = new SpeechInstalls({
      stateFolder,
      release: async () => {},
      models: { [defaultModel]: entry },
    });
    const ended = Promise.withResolvers<string>();
    installs.follow((event) => {
      if (event.type === "install-ended") ended.resolve(JSON.stringify(event.end));
    });
    await installs.install(defaultModel, "agent");
    console.log(`Install: ${await ended.promise}`);
    const platform = platformPackage(speechRuntime);
    if (!platform || !(await installs.installed(defaultModel))) process.exit(1);

    const places = chatsStatePlaces(stateFolder).speech;
    const runtime = places.runtime(speechRuntime.version);
    // Start a separate process so the loader sees the library path at startup, as it does in
    // Chats.
    const run = Bun.spawn(
      [process.execPath, import.meta.path, "detect", runtime, places.model(defaultModel)],
      {
        env: speechEnvironment(path.join(runtime, "node_modules", platform)),
        stdout: "inherit",
        stderr: "inherit",
      },
    );
    process.exitCode = await run.exited;
  } finally {
    await rm(stateFolder, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function detect(runtime: string, folder: string): Promise<void> {
  const { Vad } = createRequire(path.join(runtime, "package.json"))(speechRuntime.main);
  const windowSize = 512;
  const wav = await readFile(path.join(folder, clip.name));
  const sampleRate = 16_000;
  const data = wav.subarray(wav.indexOf("data") + 8);
  const step = wav.readUInt32LE(24) / sampleRate;
  const samples = Float32Array.from(
    { length: Math.floor(data.length / 2 / step) },
    (_, at) => data.readInt16LE(Math.floor(at * step) * 2) / 32_768,
  );
  const detector = new Vad(
    {
      sileroVad: { model: path.join(folder, voiceDetector.name), windowSize },
      sampleRate,
      numThreads: 1,
    },
    60,
  );
  for (let at = 0; at + windowSize <= samples.length; at += windowSize) {
    detector.acceptWaveform(samples.slice(at, at + windowSize));
  }
  detector.flush();
  const found = !detector.isEmpty();
  console.log(found ? "Found the speech in the clip." : "Found no speech in the clip.");
  if (!found) process.exitCode = 1;
}
