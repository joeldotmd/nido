import { afterEach, expect, setSystemTime, test } from "bun:test";
import { Dictation, type DictationState } from "./dictation";
import { MicrophoneError, type MicrophoneHandlers } from "./mic-capture";

const settle = () => Bun.sleep(1);

/** Tests control when the microphone opens, the model loads, and each reply arrives. */
function setUp() {
  const session = Promise.withResolvers<{ id: string }>();
  const permission = Promise.withResolvers<void>();
  const sent: { bytes: number; answer: PromiseWithResolvers<{ text: string }> }[] = [];
  const calls: string[] = [];
  const starts: string[] = [];
  const states: DictationState[] = [];
  let handlers!: MicrophoneHandlers;
  let last: Int16Array<ArrayBuffer> | null = null;
  const dictation = new Dictation({
    transport: {
      start: () => {
        starts.push("start");
        return session.promise;
      },
      sound: (_id, { size }) => {
        const answer = Promise.withResolvers<{ text: string }>();
        sent.push({ bytes: size, answer });
        return answer.promise;
      },
      finish: async (id) => {
        calls.push(`finish ${id}`);
        return { text: "the end." };
      },
      cancel: async (id) => calls.push(`cancel ${id}`),
    },
    openMicrophone: async (given) => {
      handlers = given;
      await permission.promise;
      return {
        stop: async () => {
          calls.push("mic off");
          if (last) given.onSound(last);
          last = null;
        },
      };
    },
    onChange: (state) => states.push(state),
  });
  return {
    dictation,
    session,
    permission,
    sent,
    calls,
    starts,
    phases: () => states.map(({ phase }) => phase).filter((each, at, all) => each !== all[at - 1]),
    speak: (samples = 4_000) => handlers.onSound(new Int16Array(samples)),
    lose: () => handlers.onLost(),
    keepLast: (samples: number) => (last = new Int16Array(samples)),
  };
}

async function listening() {
  const all = setUp();
  void all.dictation.start();
  all.permission.resolve();
  all.session.resolve({ id: "s" });
  await settle();
  expect(all.dictation.state.phase).toBe("listening");
  return all;
}

test("buffers sound while the model loads and sends one request at a time", async () => {
  const { dictation, session, permission, sent, calls, phases, speak, keepLast } = setUp();
  void dictation.start();
  permission.resolve();
  await settle();
  speak();
  speak();
  expect(sent).toEqual([]);
  session.resolve({ id: "s" });
  await settle();
  expect(sent.map(({ bytes }) => bytes)).toEqual([16_000]);
  speak();
  speak();
  speak();
  expect(sent).toHaveLength(1);
  sent[0]!.answer.resolve({ text: "One" });
  await settle();
  // All three pieces arrived while the first request was pending.
  expect(sent.map(({ bytes }) => bytes)).toEqual([16_000, 24_000]);
  expect(dictation.state.text).toBe("One");

  keepLast(100);
  const text = dictation.stop();
  await settle();
  sent[1]!.answer.resolve({ text: "" });
  await settle();
  expect(sent[2]!.bytes).toBe(200);
  sent[2]!.answer.resolve({ text: "two" });
  expect(await text).toBe("One two the end.");
  expect(phases()).toEqual(["asking", "starting", "listening", "finishing", "idle"]);
  expect(calls.filter((call) => call !== "mic off")).toEqual(["finish s"]);
});

test("transcribes buffered speech even when stopped while the model loads", async () => {
  const { dictation, session, permission, sent, speak } = setUp();
  void dictation.start();
  permission.resolve();
  await settle();
  speak();
  const text = dictation.stop();
  session.resolve({ id: "s" });
  await settle();
  expect(dictation.state.phase).toBe("finishing");
  sent[0]!.answer.resolve({ text: "Early" });
  expect(await text).toBe("Early the end.");
});

test("discards late replies and closes late sessions after cancellation", async () => {
  const { dictation, session, permission, calls, sent, speak } = await listening();
  speak();
  dictation.cancel();
  expect(dictation.state).toEqual({ phase: "idle", text: "", problem: null });
  sent[0]!.answer.resolve({ text: "Late" });
  await settle();
  expect(dictation.state.text).toBe("");
  expect(calls).toEqual(["mic off", "cancel s"]);
  void session;
  void permission;

  const early = setUp();
  void early.dictation.start();
  early.dictation.cancel();
  early.permission.resolve();
  early.session.resolve({ id: "late" });
  await settle();
  expect(early.calls.toSorted()).toEqual(["cancel late", "mic off"]);
  expect(early.phases()).toEqual(["asking", "idle"]);
});

test("keeps the text so far and reports why dictation stopped", async () => {
  const broken = await listening();
  broken.speak();
  broken.sent[0]!.answer.resolve({ text: "Kept" });
  await settle();
  broken.speak();
  const error = new Error("offline");
  broken.sent[1]!.answer.reject(error);
  await settle();
  expect(broken.dictation.state).toEqual({
    phase: "idle",
    text: "Kept",
    problem: { kind: "server", error },
  });

  const lost = await listening();
  lost.speak();
  lost.sent[0]!.answer.resolve({ text: "Before" });
  lost.lose();
  await settle();
  expect(lost.dictation.state).toMatchObject({ phase: "idle", text: "Before the end." });
  expect(lost.calls).toContain("finish s");
  expect(lost.dictation.state.problem).toEqual({ kind: "microphone-lost" });

  const slow = await listening();
  slow.speak();
  for (let at = 0; at < 121; at += 1) slow.speak();
  expect(slow.dictation.state.problem).toEqual({ kind: "too-slow" });
  expect(slow.calls).toEqual(["mic off", "cancel s"]);
});

test("closes the session when microphone access is denied", async () => {
  const { dictation, session, permission, calls } = setUp();
  void dictation.start();
  session.resolve({ id: "s" });
  await settle();
  permission.reject(new MicrophoneError("denied"));
  await settle();
  expect(dictation.state.problem).toEqual({ kind: "microphone", problem: "denied" });
  expect(calls).toEqual(["cancel s"]);
});

afterEach(() => {
  setSystemTime();
});

test("opens a new session after a long microphone prompt", async () => {
  const { dictation, session, permission, calls, starts, sent, speak } = setUp();
  void dictation.start();
  session.resolve({ id: "s" });
  await settle();
  setSystemTime(Date.now() + 61_000);
  permission.resolve();
  await settle();
  expect(calls).toEqual(["cancel s"]);
  expect(starts).toHaveLength(2);
  expect(dictation.state.phase).toBe("listening");
  speak();
  expect(sent).toHaveLength(1);
});

test("sends audio buffered during model loading in requests of at most 30s", async () => {
  const { dictation, session, permission, sent, speak } = setUp();
  void dictation.start();
  permission.resolve();
  await settle();
  for (let at = 0; at < 121; at += 1) speak();
  session.resolve({ id: "s" });
  await settle();
  sent[0]!.answer.resolve({ text: "" });
  await settle();
  expect(sent.map(({ bytes }) => bytes)).toEqual([960_000, 8_000]);
});
