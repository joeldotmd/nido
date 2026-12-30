import { expect, test } from "bun:test";
import { SpeechModelIdSchema } from "../../contract";
import { defaultModel, speechModels, voiceDetector, type SpeechModelEntry } from "./catalog";
import { platformPackage, speechRuntime } from "./speech-pins";

test("pins revisions and SHA-256 hashes for all files the loader needs", () => {
  for (const [id, entry] of Object.entries(speechModels)) {
    expect(SpeechModelIdSchema.safeParse(id).success).toBe(true);
    const names: string[] = entry.files.map(({ name }) => name);
    const { kind: _, ...load } = entry.load;
    const { modelType: __, ...needed } = { modelType: "", ...load };
    expect(names).toEqual(expect.arrayContaining(Object.values(needed)));
    for (const { name, url, sha256 } of [...entry.files, voiceDetector]) {
      expect(url).toMatch(/^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\//);
      expect(url.endsWith(`/${name}`)).toBe(true);
      expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  }
  expect(speechModels[defaultModel].languages).toHaveLength(25);
  expect(new Set(speechModels["whisper-small"].languages).size).toBe(99);
});

test("requires a license for each model", () => {
  const { license: _, ...withoutLicense } = speechModels[defaultModel];
  // @ts-expect-error The license is missing.
  const entry: SpeechModelEntry = withoutLicense;
  expect(entry.license).toBeUndefined();
});

test("selects the platform package or returns null on unsupported systems", () => {
  const on = (platform: string, arch: string, musl = false) =>
    platformPackage(speechRuntime, { platform, arch, musl });
  expect(on("linux", "x64")).toBe("sherpa-onnx-linux-x64");
  expect(on("darwin", "arm64")).toBe("sherpa-onnx-darwin-arm64");
  expect(on("win32", "ia32")).toBe("sherpa-onnx-win-ia32");
  expect(on("linux", "x64", true)).toBeNull();
  expect(on("freebsd", "x64")).toBeNull();
  // Every CI runner should have a matching runtime package.
  expect(platformPackage(speechRuntime)).not.toBeNull();
});
