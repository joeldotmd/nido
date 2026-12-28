import { afterEach, expect, test } from "bun:test";
import { microphoneProblem, openMicrophone } from "./mic-capture";

const handlers = { onSound: () => {}, onLost: () => {} };
const before = new Map(
  ["window", "navigator", "AudioContext"].map((name) => [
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
