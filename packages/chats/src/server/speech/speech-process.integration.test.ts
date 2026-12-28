import { afterEach, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import path from "node:path";
import type { EngineLogEvent } from "../engine/options";
import { speechModels } from "./catalog";
import type { InstalledSpeechModel } from "./speech-install";
import {
  availableMemory,
  memAvailable,
  speechEnvironment,
  withoutCoreFile,
  SpeechProcess,
  type SpeechProcessOptions,
} from "./speech-process";

const program = [path.join(import.meta.dir, "stand-in-process.ts")];
const running: SpeechProcess[] = [];

const model = (id = "sample-model"): InstalledSpeechModel => ({
  id,
  entry: speechModels["parakeet-tdt-0.6b-v3"],
  folder: tmpdir(),
  runtimeFolder: tmpdir(),
  platformPackage: "sample-platform",
});

function speech(options: Partial<SpeechProcessOptions> = {}): SpeechProcess {
  const made = new SpeechProcess({
    model: async () => model(),
    program,
    availableMemory: async () => null,
    ...options,
  });
  running.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(running.splice(0).map((each) => each.close()));
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!done()) {
    if (Date.now() > deadline) throw new Error("It didn't happen in time.");
    await Bun.sleep(10);
  }
}

test("shares one process across concurrent starts and decodes clips in order", async () => {
  const process = speech();
  await Promise.all([process.start(), process.start()]);
  const { pid } = process;
  const texts = await Promise.all([
    process.decode(Int16Array.of(3)),
    process.decode(Int16Array.of(0, 0)),
  ]);
  expect(texts.map(({ text }) => text)).toEqual(["late", "2 samples"]);
  expect(process.pid).toBe(pid);
});

test("continues decoding after one clip fails", async () => {
  const process = speech();
  const failed = await process.decode(Int16Array.of(2)).catch((error: unknown) => error);
  expect(failed).toMatchObject({ kind: "failed" });
  expect((await process.decode(Int16Array.of(0))).text).toBe("1 samples");
});

test("rejects pending work after a crash and restarts for the next clip", async () => {
  const process = speech();
  await process.start();
  const { pid } = process;
  const crashed = await process.decode(Int16Array.of(1)).catch((error: unknown) => error);
  expect(crashed).toMatchObject({ kind: "failed" });
  expect((await process.decode(Int16Array.of(0))).text).toBe("1 samples");
  expect(process.pid).not.toBe(pid);
});

test("waits for decoding to finish before starting the idle timeout", async () => {
  const process = speech({ idleMs: 100 });
  // The simulated decode takes 300ms, longer than the 100ms idle timeout.
  expect((await process.decode(Int16Array.of(3))).text).toBe("late");
  const pid = process.pid!;
  await until(() => process.pid === null);
  expect(alive(pid)).toBe(false);
});

test("restarts the process when the active model changes", async () => {
  let id = "sample-model";
  const process = speech({ model: async () => model(id) });
  await process.start();
  const pid = process.pid!;
  await process.release("other-model");
  expect(process.pid).toBe(pid);
  id = "other-model";
  await process.start();
  expect(alive(pid)).toBe(false);
  await process.release("other-model");
  expect(process.pid).toBeNull();
});

test("refuses to start after shutdown or without a model or enough memory", async () => {
  const kind = (process: SpeechProcess) =>
    process.start().then(
      () => null,
      (error: unknown) => error,
    );
  expect(await kind(speech({ model: async () => null }))).toMatchObject({
    kind: "not-installed",
    message: "Speech model not installed.",
  });
  const low = speech({ availableMemory: async () => 1_499_999_999 });
  expect(await kind(low)).toMatchObject({
    kind: "not-enough-memory",
    message: "Not enough memory.",
  });
  expect(low.pid).toBeNull();
  expect(await kind(speech({ availableMemory: async () => 1_500_000_000 }))).toBeNull();
  const closed = speech();
  await closed.close();
  expect(await kind(closed)).toMatchObject({
    kind: "stopped",
    message: "Dictation stopped.",
  });
});

test("exits when the parent process is killed", async () => {
  const parent = Bun.spawn(
    [
      process.execPath,
      "-e",
      `const child = Bun.spawn(${JSON.stringify([process.execPath, ...program])}, { stdin: "pipe", stdout: "ignore" });
       console.log(child.pid);
       setInterval(() => {}, 1000);`,
    ],
    { stdout: "pipe", stderr: "ignore" },
  );
  const { value } = await parent.stdout.getReader().read();
  const pid = Number(new TextDecoder().decode(value));
  expect(alive(pid)).toBe(true);
  parent.kill("SIGKILL");
  await until(() => !alive(pid));
});

test("passes library paths to the child and excludes service tokens", async () => {
  expect(speechEnvironment("/libraries", { PATH: "/bin", SAMPLE_TOKEN: "secret" })).toEqual({
    PATH: "/bin",
    LD_LIBRARY_PATH: "/libraries",
    DYLD_LIBRARY_PATH: "/libraries",
  });
  process.env.SAMPLE_TOKEN = "secret";
  try {
    const { text } = await speech().decode(Int16Array.of(4));
    expect(text).toContain("LD_LIBRARY_PATH");
    expect(text).not.toContain("SAMPLE_TOKEN");
  } finally {
    delete process.env.SAMPLE_TOKEN;
  }
});

test("reads available memory on Linux and Windows and skips macOS", async () => {
  expect(memAvailable("MemFree: 1 kB\nMemAvailable:    2048 kB\nCached: 3 kB\n")).toBe(2_097_152);
  expect(memAvailable("")).toBeNull();
  expect(await availableMemory("darwin")).toBeNull();
  expect(await availableMemory("win32")).toBeGreaterThan(0);
  if (process.platform === "linux") expect(await availableMemory()).toBeGreaterThan(0);
});

test("kills the process on timeout and starts a new one for the next clip", async () => {
  const events: EngineLogEvent[] = [];
  const process = speech({ answerMs: 2_000, log: (event) => events.push(event) });
  await process.start();
  const pid = process.pid!;
  const stuck = await Promise.allSettled([
    process.decode(Int16Array.of(5)),
    process.decode(Int16Array.of(5)),
  ]);
  expect(stuck).toMatchObject([
    { status: "rejected", reason: { kind: "failed" } },
    { status: "rejected", reason: { kind: "failed" } },
  ]);
  expect(alive(pid)).toBe(false);
  expect(events).toEqual([
    {
      event: "chats.speech.process_failed",
      model: "sample-model",
      reason: "no-answer",
      loaded: true,
      code: expect.any(Number),
      signal: "SIGKILL",
    },
  ]);
  expect((await process.decode(Int16Array.of(0))).text).toBe("1 samples");
});

test("kills the process if loading the model times out", async () => {
  const process = speech({ program: ["-e", "setInterval(() => {}, 1000)"], answerMs: 300 });
  expect(await process.start().catch((error: unknown) => error)).toMatchObject({ kind: "failed" });
  expect(process.pid).toBeNull();
});

test("logs the exit code on a crash and stays silent on a normal stop", async () => {
  const events: EngineLogEvent[] = [];
  const process = speech({ log: (event) => events.push(event) });
  await process.start();
  await process.stop();
  expect(events).toEqual([]);
  await process.decode(Int16Array.of(1)).catch(() => {});
  expect(events).toMatchObject([{ reason: "exited", code: 7, signal: null }]);
});

test("rejects clips longer than 60s before starting the process", async () => {
  const process = speech();
  const refused = await process.decode(new Int16Array(960_001)).catch((error: unknown) => error);
  expect(refused).toBeInstanceOf(RangeError);
  expect(process.pid).toBeNull();
});

test.skipIf(process.platform === "win32")("sets the core file size limit to zero", async () => {
  const run = Bun.spawn(withoutCoreFile(["/bin/sh", "-c", "ulimit -c"]), { stdout: "pipe" });
  expect((await new Response(run.stdout).text()).trim()).toBe("0");
});
