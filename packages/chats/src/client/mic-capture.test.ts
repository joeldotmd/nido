import { afterEach, expect, mock, test } from "bun:test";
import { loudness, microphoneProblem, openMicrophone } from "./mic-capture";

void mock.module("./pcm-worklet?worker&url", () => ({ default: "worklet.js" }));

const handlers = { onSound: () => {}, onLost: () => {} };
const before = new Map(
  ["window", "navigator", "AudioContext", "AudioWorkletNode"].map((name) => [
    name,
    Object.getOwnPropertyDescriptor(globalThis, name),
  ]),
);

function browser(refusal: string, page: object = { isSecureContext: true, AudioWorkletNode: {} }) {
  let closed = 0;
  const define = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { configurable: true, value });
  define("window", page);
  define("navigator", {
    mediaDevices: { getUserMedia: () => Promise.reject(new DOMException("No.", refusal)) },
  });
  define(
    "AudioContext",
    class {
      close = async () => void (closed += 1);
    },
  );
  return () => closed;
}

afterEach(() => {
  for (const [name, property] of before) {
    if (property) Object.defineProperty(globalThis, name, property);
    else Reflect.deleteProperty(globalThis, name);
  }
});

test.each([
  ["NotAllowedError", "denied"],
  ["NotFoundError", "not-found"],
  ["NotReadableError", "failed"],
])("reports %s as %s and closes the audio context", async (refusal, problem) => {
  const closed = browser(refusal);
  const error = await openMicrophone(handlers).catch((thrown: unknown) => thrown);
  expect(error).toMatchObject({ problem });
  expect(closed()).toBe(1);
});

test("checks page security and browser support before requesting microphone access", async () => {
  browser("NotAllowedError", { isSecureContext: false });
  expect(await openMicrophone(handlers).catch((thrown: unknown) => thrown)).toMatchObject({
    problem: "insecure-page",
  });
  browser("NotAllowedError", { isSecureContext: true });
  expect(microphoneProblem()).toBe("not-supported");
});

test("scales microphone loudness from 0 to 1", () => {
  const tone = (peak: number) =>
    Float32Array.from({ length: 1_024 }, (_, at) => peak * Math.sin(at / 5));
  expect(loudness(tone(0))).toBe(0);
  expect(loudness(tone(0.001))).toBe(0);
  expect(loudness(tone(0.05))).toBeWithin(0.4, 0.7);
  expect(loudness(tone(1))).toBe(1);
});

/** A stand-in for a browser with a working microphone. */
function recording({ flushes = true, loads = true } = {}) {
  const log: string[] = [];
  const track = Object.assign(new EventTarget(), { stop: () => log.push("track off") });
  let port!: { onmessage(event: { data: unknown }): void; postMessage(message: null): void };
  const define = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { configurable: true, value });
  define("window", { isSecureContext: true, AudioWorkletNode: {} });
  define("navigator", {
    mediaDevices: {
      getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }),
    },
  });
  define(
    "AudioContext",
    class {
      audioWorklet = {
        addModule: async () => {
          if (!loads) throw new Error("No worklet.");
        },
      };
      createMediaStreamSource = () => ({ connect: () => {} });
      createAnalyser = () => ({ fftSize: 0, getFloatTimeDomainData: () => {} });
      resume = async () => {};
      close = async () => void log.push("closed");
    },
  );
  define(
    "AudioWorkletNode",
    class {
      port = (port = {
        onmessage: () => {},
        postMessage: () => {
          if (!flushes) return;
          port.onmessage({ data: new Int16Array(3) });
          port.onmessage({ data: null });
        },
      });
    },
  );
  return {
    log,
    track,
    say: (samples: number) => port.onmessage({ data: new Int16Array(samples) }),
  };
}

test("delivers the last samples, then releases the microphone only once", async () => {
  const { log, say } = recording();
  const heard: number[] = [];
  const mic = await openMicrophone({ ...handlers, onSound: ({ length }) => heard.push(length) });
  say(4_000);
  await Promise.all([mic.stop(), mic.stop()]);
  expect(heard).toEqual([4_000, 3]);
  expect(log).toEqual(["track off", "closed"]);
});

test("releases the microphone if the worklet doesn't respond within 500ms", async () => {
  const { log } = recording({ flushes: false });
  const mic = await openMicrophone(handlers);
  const started = performance.now();
  await mic.stop();
  expect(performance.now() - started).toBeWithin(450, 5_000);
  expect(log).toEqual(["track off", "closed"]);
});

test("releases the microphone if the worklet fails to load", async () => {
  const { log } = recording({ loads: false });
  const error = await openMicrophone(handlers).catch((thrown: unknown) => thrown);
  expect(error).toMatchObject({ problem: "failed" });
  expect(log).toEqual(["track off", "closed"]);
});

test("reports when the microphone disconnects", async () => {
  const { track } = recording();
  let lost = 0;
  await openMicrophone({ ...handlers, onLost: () => (lost += 1) });
  track.dispatchEvent(new Event("ended"));
  expect(lost).toBe(1);
});
