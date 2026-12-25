import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { KeepWarm } from "./idle";

// The idle rule, on fake time: the keep-warm time is half an hour.

const keepWarmMs = 30 * 60_000;
let busy: boolean;
let stops: number;
let keepWarm: KeepWarm;

beforeEach(() => {
  jest.useFakeTimers();
  busy = false;
  stops = 0;
  keepWarm = new KeepWarm(
    keepWarmMs,
    () => busy,
    () => (stops += 1),
  );
});

afterEach(() => {
  keepWarm.stop();
  jest.useRealTimers();
});

test("an untouched chat with nothing running is idle once the keep-warm time is up", () => {
  keepWarm.touch();
  jest.advanceTimersByTime(keepWarmMs - 1);
  expect(keepWarm.idle).toBe(false);
  expect(stops).toBe(0);

  jest.advanceTimersByTime(1);
  expect(keepWarm.idle).toBe(true);
  expect(stops).toBe(1);
});

test("a touch starts the keep-warm time again", () => {
  keepWarm.touch();
  jest.advanceTimersByTime(keepWarmMs / 2);
  keepWarm.touch();
  jest.advanceTimersByTime(keepWarmMs - 1);
  expect(stops).toBe(0);

  jest.advanceTimersByTime(1);
  expect(stops).toBe(1);
});

test("a chat with a turn or background work isn't idle, and is looked at again when it ends", () => {
  busy = true;
  keepWarm.touch();
  jest.advanceTimersByTime(keepWarmMs * 2);
  expect(keepWarm.idle).toBe(false);
  expect(stops).toBe(0);

  // The background work ended long after the keep-warm time: the chat is idle at once.
  busy = false;
  keepWarm.check();
  jest.advanceTimersByTime(0);
  expect(stops).toBe(1);
});

test("a stopped keep-warm time calls nothing", () => {
  keepWarm.touch();
  keepWarm.stop();
  jest.advanceTimersByTime(keepWarmMs);
  expect(stops).toBe(0);
});
