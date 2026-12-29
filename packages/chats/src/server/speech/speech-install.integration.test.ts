import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import { SpeechInstallEventSchema, type SpeechInstallEvent } from "../../contract";
import { packPackage, type FakePackage } from "../agents/test-registries";
import { SpeechInstalls, type SpeechInstallsOptions } from "./speech-install";
import {
  fakeRuntimePackages,
  otherModel,
  startFakeSpeech,
  testModel,
  testPlatform,
  type FakeSpeech,
} from "./test-speech";

let packages: FakePackage[];
let ninth: FakePackage;
let folder: string;
let fake: FakeSpeech;
let released: string[];

beforeAll(async () => {
  packages = await fakeRuntimePackages();
  ninth = await packPackage({ name: "sample-ninth", version: "1.0.0" }, { "index.js": "" });
}, 60_000);

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "nido-speech-"));
  fake = startFakeSpeech(packages);
  released = [];
});

afterEach(async () => {
  await fake.stop();
  await rm(folder, { recursive: true, force: true });
});

function speechInstalls(options: Partial<SpeechInstallsOptions> = {}): SpeechInstalls {
  return new SpeechInstalls({
    stateFolder: folder,
    release: async (id) => void released.push(id),
    models: fake.models,
    detector: fake.detector,
    runtime: fake.runtime,
    platform: testPlatform,
    npmRegistry: fake.servers.npmUrl,
    download: { retryMs: [1, 1] },
    ...options,
  });
}

/** Collects events through the final install event for `id`. */
async function install(installs: SpeechInstalls, id = testModel): Promise<SpeechInstallEvent[]> {
  const events: SpeechInstallEvent[] = [];
  const ended = Promise.withResolvers<void>();
  const unfollow = installs.follow((event) => {
    events.push(SpeechInstallEventSchema.parse(event));
    if (event.type === "install-ended" && event.modelId === id) ended.resolve();
  });
  await installs.install(id);
  await ended.promise;
  unfollow();
  return events;
}

const endOf = (events: readonly SpeechInstallEvent[]) => {
  const last = events.at(-1);
  return last?.type === "install-ended" ? last.end : null;
};
const states = async (installs: SpeechInstalls) =>
  (await installs.answer()).models.map(({ state }) => state);
const names = (at: string) => readdir(at).catch(() => []);
const places = () => chatsStatePlaces(folder).speech;

test("installs the runtime and selects the first model", async () => {
  const installs = speechInstalls();
  const before = await installs.answer();
  expect(before).toMatchObject({ supported: true, inUse: null });
  const events = await install(installs);
  expect(endOf(events)).toEqual({ kind: "installed" });

  const total = before.models[0]?.downloadBytes;
  const steps = events.flatMap((event) => (event.type === "install-step" ? [event.step] : []));
  expect(steps[0]).toEqual({ kind: "downloading", bytes: 0, totalBytes: total ?? 0 });
  expect(steps.at(-1)?.bytes).toBe(total);

  expect(await installs.answer()).toMatchObject({
    inUse: testModel,
    models: [{ state: "installed" }, { state: "not-installed" }],
  });
  const [ready, other] = (await installs.answer()).models;
  const modelFiles = [...fake.models[testModel]!.files, fake.detector];
  expect(ready?.installedBytes).toBeGreaterThan(
    modelFiles.reduce((sum, { bytes }) => sum + bytes, 0),
  );
  expect(other?.installedBytes).toBeNull();
  expect((await names(places().model(testModel))).sort()).toEqual([
    "detector.onnx",
    "encoder.onnx",
    "tokens.txt",
  ]);
  const runtime = places().runtime(fake.runtime.version);
  expect((await names(path.join(runtime, "node_modules"))).sort()).toEqual(
    [testPlatform, "sherpa-onnx-node"].sort(),
  );
  expect(await names(places().folder)).toEqual(
    expect.not.arrayContaining([expect.stringMatching(/^\./)]),
  );
});

test("shares the runtime until the last model is removed", async () => {
  const installs = speechInstalls();
  await install(installs);
  fake.servers.requests.length = 0;
  expect(endOf(await install(installs, otherModel))).toEqual({ kind: "installed" });
  expect(fake.servers.requests).toEqual([]);
  expect((await installs.answer()).inUse).toBe(testModel);

  await installs.remove(testModel);
  expect(released).toEqual([testModel]);
  expect((await installs.answer()).inUse).toBe(otherModel);
  await installs.remove(otherModel);
  expect(await states(installs)).toEqual(["not-installed", "not-installed"]);
  expect((await installs.answer()).inUse).toBeNull();
  expect(await names(places().folder)).not.toContain("runtime");
});

test("switches the model in use and stops the process that holds the other one", async () => {
  const installs = speechInstalls();
  await install(installs);
  const refused = await installs.use(otherModel).catch((error: unknown) => error);
  expect(refused).toMatchObject({ code: "speech-model-not-installed" });
  expect((await installs.answer()).inUse).toBe(testModel);

  await install(installs, otherModel);
  const events: SpeechInstallEvent[] = [];
  installs.follow((event) => events.push(SpeechInstallEventSchema.parse(event)));
  await installs.use(otherModel);
  await installs.use(otherModel);
  expect((await installs.answer()).inUse).toBe(otherModel);
  expect(released).toEqual([testModel]);
  expect(events).toEqual([{ type: "in-use", modelId: otherModel }]);
});

test("removes a model during another download and keeps the runtime that download needs", async () => {
  const installs = speechInstalls();
  await install(installs);
  const gate = Promise.withResolvers<void>();
  fake.gate = gate.promise;
  const installing = install(installs, otherModel);
  while ((await states(installs))[1] !== "installing") await Bun.sleep(5);
  await installs.use(testModel);
  await installs.remove(testModel);
  expect(await names(places().folder)).toContain("runtime");
  gate.resolve();
  expect(endOf(await installing)).toEqual({ kind: "installed" });
  expect(await installs.answer()).toMatchObject({
    inUse: otherModel,
    models: [{ state: "not-installed" }, { state: "installed" }],
  });
});

test("removes the runtime if the only download left is canceled", async () => {
  const installs = speechInstalls();
  await install(installs);
  fake.gate = new Promise(() => {});
  const installing = install(installs, otherModel);
  while ((await states(installs))[1] !== "installing") await Bun.sleep(5);
  await installs.remove(testModel);
  await installs.cancel(otherModel);
  expect(endOf(await installing)).toEqual({ kind: "canceled" });
  expect(await names(places().folder)).not.toContain("runtime");
});

test("reports speed only after a model has run and leaves out models that need more memory", async () => {
  const large = { ...fake.models[otherModel]!, memoryBytes: 2_000 };
  const models = { [testModel]: fake.models[testModel]!, [otherModel]: large };
  const installs = speechInstalls({ models, totalMemory: () => 1_999 });
  expect((await installs.answer()).models.map(({ id }) => id)).toEqual([testModel]);
  await install(installs);
  expect((await installs.answer()).models[0]?.speed).toBeNull();
  await installs.keepDecodes(testModel, [{ soundMs: 3_000, ms: 600 }]);
  expect((await installs.answer()).models[0]?.speed).toEqual({ kind: "live", sentenceMs: 600 });
});

test("uses an installed model when the saved model is no longer in the catalog", async () => {
  const installs = speechInstalls();
  const save = async () => {
    await mkdir(places().folder, { recursive: true });
    await writeFile(places().state, JSON.stringify({ version: 1, inUse: "older-model" }));
  };
  await save();
  expect((await installs.answer()).inUse).toBeNull();
  expect(endOf(await install(installs))).toEqual({ kind: "installed" });
  expect((await installs.answer()).inUse).toBe(testModel);
  expect(JSON.parse(await readFile(places().state, "utf8")).inUse).toBe(testModel);
  // Simulate the same update with another model already installed.
  await save();
  expect((await installs.answer()).inUse).toBe(testModel);
});

test("rejects unknown models and unsupported platforms before downloading", async () => {
  const installs = speechInstalls();
  for (const id of ["missing", "constructor"]) {
    for (const ask of [
      () => installs.install(id),
      () => installs.cancel(id),
      () => installs.remove(id),
    ]) {
      expect(await ask().catch((error: unknown) => error)).toMatchObject({
        code: "speech-model-not-found",
      });
    }
  }
  const unsupported = speechInstalls({ platform: null });
  expect((await unsupported.answer()).supported).toBe(false);
  const refused = await unsupported.install(testModel).catch((error: unknown) => error);
  expect(refused).toMatchObject({ code: "speech-not-supported" });
  expect(fake.servers.requests).toEqual([]);
});

test("rejects extra lockfile packages before downloading any packages", async () => {
  await fake.stop();
  const main = packages.find(({ name }) => name === "sherpa-onnx-node")!;
  const manifest = { ...main.manifest, dependencies: { [ninth.name]: "1.0.0" } };
  fake = startFakeSpeech([
    ...packages.filter((each) => each !== main),
    { ...main, manifest },
    ninth,
  ]);
  const { [ninth.name]: _, ...integrity } = fake.runtime.integrity;
  const installs = speechInstalls({ runtime: { ...fake.runtime, integrity } });
  expect(endOf(await install(installs))).toEqual({ kind: "failed", reason: "integrity" });
  expect(fake.servers.requests.filter((each) => each.includes("tarballs/"))).toEqual([]);
  expect(await names(places().folder)).toEqual([]);
});

test("rejects mismatched lockfile hashes before downloading any packages", async () => {
  const integrity = { ...fake.runtime.integrity, "sherpa-onnx-win-x64": "sha512-other" };
  const installs = speechInstalls({ runtime: { ...fake.runtime, integrity } });
  expect(endOf(await install(installs))).toEqual({ kind: "failed", reason: "integrity" });
  expect(fake.servers.requests.filter((each) => each.includes("tarballs/"))).toEqual([]);
});

test("cleans up when a model file fails its hash check", async () => {
  const at = `${testModel}/tokens.txt`;
  const bytes = new Uint8Array(fake.contents.get(at)!);
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  fake.contents.set(at, bytes);
  const installs = speechInstalls();
  expect(endOf(await install(installs))).toEqual({ kind: "failed", reason: "integrity" });
  expect(await states(installs)).toEqual(["not-installed", "not-installed"]);
  expect(await names(places().folder)).toEqual([]);
});

test("resumes interrupted downloads from the last byte saved", async () => {
  fake.drops = 3;
  expect(endOf(await install(speechInstalls()))).toEqual({ kind: "installed" });
  expect(fake.ranges.filter((range) => range !== null)).toHaveLength(3);
});

test("stops retrying after repeated HTTP 503 responses", async () => {
  fake.status = 503;
  expect(endOf(await install(speechInstalls()))).toEqual({ kind: "failed", reason: "unreachable" });
  expect(fake.ranges).toHaveLength(3);
});

test("checks for enough disk space before downloading", async () => {
  const installs = speechInstalls({ freeBytes: async () => 100 });
  expect(endOf(await install(installs))).toEqual({ kind: "failed", reason: "disk-full" });
  expect(fake.servers.requests).toEqual([]);
  expect(fake.ranges).toEqual([]);
});

test("cleans up after cancellation so the same model can install again", async () => {
  const gate = Promise.withResolvers<void>();
  fake.gate = gate.promise;
  const installs = speechInstalls();
  const ended = install(installs);
  while (fake.ranges.length === 0) await Bun.sleep(5);
  expect((await states(installs))[0]).toBe("installing");
  await installs.cancel(testModel);
  expect(endOf(await ended)).toEqual({ kind: "canceled" });
  expect(await names(places().folder)).toEqual([]);
  gate.resolve();
  expect(endOf(await install(installs))).toEqual({ kind: "installed" });
});

test("cancels a waiting install at once and lets it start again", async () => {
  const installs = speechInstalls();
  const gate = Promise.withResolvers<void>();
  fake.gate = gate.promise;
  const first = install(installs);
  while ((await states(installs))[0] !== "installing") await Bun.sleep(5);
  const second = install(installs, otherModel);
  while ((await states(installs))[1] !== "installing") await Bun.sleep(5);
  await installs.cancel(otherModel);
  expect(endOf(await second)).toEqual({ kind: "canceled" });
  expect(await states(installs)).toEqual(["installing", "not-installed"]);
  const again = install(installs, otherModel);
  gate.resolve();
  expect(endOf(await first)).toEqual({ kind: "installed" });
  expect(endOf(await again)).toEqual({ kind: "installed" });
});

test("removes temporary folders left by interrupted installs and removals", async () => {
  await mkdir(path.join(places().folder, ".install-a"), { recursive: true });
  await mkdir(path.join(places().folder, ".remove-b"), { recursive: true });
  await mkdir(places().model(testModel), { recursive: true });
  await speechInstalls().removeLeftovers();
  expect(await names(places().folder)).toEqual(["models"]);
});

test("resumes a failed download on the next install after a service restart", async () => {
  const [encoder, tokens] = fake.models[testModel]!.files;
  fake.contents.delete(`${testModel}/tokens.txt`);
  const first = speechInstalls();
  const all = (await first.answer()).models[0]!.downloadBytes;
  expect(endOf(await install(first))).toEqual({ kind: "failed", reason: "failed" });
  await first.close();

  const again = speechInstalls();
  await again.removeLeftovers();
  expect((await again.answer()).models[0]).toMatchObject({
    state: "not-installed",
    downloadBytes: all - encoder!.bytes,
  });
  fake.contents.set(
    `${testModel}/tokens.txt`,
    new TextEncoder().encode(`${testModel} tokens.txt `.repeat(200)),
  );
  fake.paths.length = 0;
  expect(endOf(await install(again))).toEqual({ kind: "installed" });
  expect(fake.paths).toEqual([`${testModel}/${tokens!.name}`, "detector/detector.onnx"]);
});

test("removes an unfinished download after a week", async () => {
  const download = path.join(places().folder, `.download-${testModel}`);
  await mkdir(download, { recursive: true });
  await speechInstalls().removeLeftovers();
  expect(await names(places().folder)).toHaveLength(1);
  const old = new Date(Date.now() - 8 * 24 * 60 * 60_000);
  await utimes(download, old, old);
  await speechInstalls().removeLeftovers();
  expect(await names(places().folder)).toEqual([]);
});

test("replaces the runtime without downloading the model again", async () => {
  await install(speechInstalls());
  await rename(places().runtime(fake.runtime.version), places().runtime("1.0.0"));
  const installs = speechInstalls();
  expect((await installs.answer()).models[0]).toMatchObject({
    state: "not-installed",
    downloadBytes: fake.runtime.bytes,
  });
  fake.paths.length = 0;
  expect(endOf(await install(installs))).toEqual({ kind: "installed" });
  expect(fake.paths).toEqual([]);
  expect(await names(path.dirname(places().runtime("1.0.0")))).toEqual([fake.runtime.version]);
});

test("refuses installs with too little memory but still reports installed models", async () => {
  const [entry] = Object.values(fake.models);
  const models = { [testModel]: { ...entry!, memoryBytes: 1_500 } };
  const small = speechInstalls({ models, totalMemory: () => 1_499 });
  expect((await small.answer()).supported).toBe(false);
  const refused = await small.install(testModel).catch((error: unknown) => error);
  expect(refused).toMatchObject({ code: "speech-not-supported" });
  expect(fake.paths).toEqual([]);

  // Install at the limit, then check the same Home with less memory.
  await install(speechInstalls({ models, totalMemory: () => 1_500 }));
  expect((await small.answer()).supported).toBe(true);
});

test("caches the installed size and reports model removal", async () => {
  const installs = speechInstalls();
  await install(installs);
  const before = (await installs.answer()).models[0]?.installedBytes;
  // A fresh scan would include the extra file.
  await writeFile(path.join(places().model(testModel), "extra"), "extra");
  expect((await installs.answer()).models[0]?.installedBytes).toBe(before!);
  const events: SpeechInstallEvent[] = [];
  installs.follow((event) => events.push(SpeechInstallEventSchema.parse(event)));
  await installs.remove(testModel);
  expect(events).toEqual([{ type: "removed", modelId: testModel }]);
  await install(installs);
  expect((await installs.answer()).models[0]?.installedBytes).toBe(before!);
});

test("downloads a saved file again if it fails verification", async () => {
  const download = path.join(places().folder, `.download-${testModel}`);
  await mkdir(download, { recursive: true });
  await writeFile(path.join(download, "tokens.txt"), "wrong");
  expect(endOf(await install(speechInstalls()))).toEqual({ kind: "installed" });
});

test("replaces unreadable state.json only when an install finishes", async () => {
  const installs = speechInstalls();
  await install(installs);
  await install(installs, otherModel);
  await writeFile(places().state, "{");
  await installs.keepDecodes(testModel, [{ soundMs: 1_000, ms: 100 }]);
  await installs.remove(otherModel);
  expect(await readFile(places().state, "utf8")).toBe("{");
  await install(installs, otherModel);
  expect((await installs.inUse())?.id).toBe(otherModel);
});

test("keeps the last 20 timings per model, clears them on removal, and ignores late timings", async () => {
  const installs = speechInstalls();
  await install(installs);
  await install(installs, otherModel);
  const decodes = async () => JSON.parse(await readFile(places().state, "utf8")).decodes;
  const timing = (ms: number) => ({ soundMs: 1_000, ms });
  await installs.keepDecodes(
    testModel,
    Array.from({ length: 15 }, (_, at) => timing(at)),
  );
  await installs.keepDecodes(
    testModel,
    Array.from({ length: 10 }, (_, at) => timing(15 + at)),
  );
  await installs.keepDecodes(otherModel, [timing(1)]);
  expect(await decodes()).toEqual({
    [testModel]: Array.from({ length: 20 }, (_, at) => timing(5 + at)),
    [otherModel]: [timing(1)],
  });
  await Promise.all([installs.remove(testModel), installs.keepDecodes(testModel, [timing(1)])]);
  await installs.keepDecodes(testModel, [timing(1)]);
  expect(await decodes()).toEqual({ [otherModel]: [timing(1)] });
});
