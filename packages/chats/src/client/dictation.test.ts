import { afterEach, expect, setSystemTime, test } from "bun:test";
import type { DictatedText } from "../contract/speech";
import { Dictation, type DictationState } from "./dictation";
import { joinWords } from "../contract/join-words";
import { MicrophoneError, type MicrophoneHandlers } from "./mic-capture";

const settle = () => Bun.sleep(1);

/** Tests control when the microphone opens, the model loads, and each reply arrives. */
function setUp() {
  const session = Promise.withResolvers<{ id: string }>();
  const permission = Promise.withResolvers<void>();
  const sent: { bytes: number; answer: PromiseWithResolvers<DictatedText> }[] = [];
  const calls: string[] = [];
  const starts: string[] = [];
  const states: DictationState[] = [];
  const ended: string[] = [];
  let handlers!: MicrophoneHandlers;
  let last: Int16Array<ArrayBuffer> | null = null;
  const dictation = new Dictation({
    transport: {
      start: () => {
        starts.push("start");
        return session.promise;
      },
      sound: (_id, { size }) => {
        const answer = Promise.withResolvers<DictatedText>();
        sent.push({ bytes: size, answer });
        return answer.promise;
      },
      finish: async (id) => {
        calls.push(`finish ${id}`);
        return { text: "the end.", tail: "" };
      },
      cancel: async (id) => calls.push(`cancel ${id}`),
    },
    openMicrophone: async (given) => {
      handlers = given;
      await permission.promise;
      return {
        level: () => 0.5,
        stop: async () => {
          calls.push("mic off");
          if (last) given.onSound(last);
          last = null;
        },
      };
    },
    microphoneProblem: () => null,
    onChange: (state) => states.push(state),
    onEnd: (text) => ended.push(text),
  });
  return {
    dictation,
    session,
    permission,
    sent,
    calls,
    states,
    ended,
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
  sent[0]!.answer.resolve({ text: "One", tail: "" });
  await settle();
  // All three pieces arrived while the first request was pending.
  expect(sent.map(({ bytes }) => bytes)).toEqual([16_000, 24_000]);
  expect(dictation.state.text).toBe("One");

  keepLast(100);
  const text = dictation.stop();
  await settle();
  sent[1]!.answer.resolve({ text: "", tail: "" });
  await settle();
  expect(sent[2]!.bytes).toBe(200);
  sent[2]!.answer.resolve({ text: "two", tail: "" });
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
  sent[0]!.answer.resolve({ text: "Early", tail: "" });
  expect(await text).toBe("Early the end.");
});

test("replaces the tail with each reply and keeps it as text on disconnect", async () => {
  const { dictation, sent, speak, ended } = await listening();
  const answer = async (text: string, tail: string) => {
    speak();
    sent.at(-1)!.answer.resolve({ text, tail });
    await settle();
    return [dictation.state.text, dictation.state.tail];
  };
  expect(await answer("", "Read my")).toEqual(["", "Read my"]);
  expect(await answer("Read my", "nodes from")).toEqual(["Read my", "nodes from"]);
  expect(await answer("", "notes from this")).toEqual(["Read my", "notes from this"]);
  speak();
  sent.at(-1)!.answer.reject(new Error("offline"));
  await settle();
  expect(ended).toEqual(["Read my notes from this"]);
  expect(dictation.state.tail).toBe("");
});

test("discards late replies and closes late sessions after cancellation", async () => {
  const { dictation, session, permission, calls, sent, speak } = await listening();
  speak();
  dictation.cancel();
  expect(dictation.state).toEqual({
    phase: "idle",
    text: "",
    tail: "",
    late: false,
    problem: null,
  });
  sent[0]!.answer.resolve({ text: "Late", tail: "" });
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

test("keeps final words and reports why dictation stopped", async () => {
  const broken = await listening();
  broken.speak();
  broken.sent[0]!.answer.resolve({ text: "Kept", tail: "" });
  await settle();
  broken.speak();
  const error = new Error("offline");
  broken.sent[1]!.answer.reject(error);
  await settle();
  expect(broken.dictation.state).toEqual({
    phase: "idle",
    text: "",
    tail: "",
    late: false,
    problem: { kind: "server", error },
  });

  expect(broken.ended).toEqual(["Kept"]);

  const lost = await listening();
  lost.speak();
  lost.sent[0]!.answer.resolve({ text: "Before", tail: "" });
  lost.lose();
  await settle();
  expect(lost.dictation.state).toMatchObject({ phase: "idle", text: "" });
  expect(lost.ended).toEqual(["Before the end."]);
  expect(lost.calls).toContain("finish s");
  expect(lost.dictation.state.problem).toEqual({ kind: "microphone-lost" });

  const slow = await listening();
  slow.speak();
  for (let at = 0; at < 121; at += 1) slow.speak();
  expect(slow.dictation.state.problem).toEqual({ kind: "too-slow" });
  expect(slow.calls).toEqual(["mic off", "cancel s"]);
});

test("returns the full text to both stop calls after the microphone disconnects", async () => {
  const lost = await listening();
  lost.speak();
  lost.lose();
  const sent = lost.dictation.stop();
  const again = lost.dictation.stop();
  lost.sent[0]!.answer.resolve({ text: "Before", tail: "" });
  expect(await sent).toBe("Before the end.");
  expect(await again).toBe("Before the end.");
  expect(lost.ended).toEqual(["Before the end."]);
  expect(lost.dictation.state.problem).toEqual({ kind: "microphone-lost" });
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

test("calls onEnd once on stop and skips it on discard", async () => {
  const kept = await listening();
  kept.speak();
  kept.sent[0]!.answer.resolve({ text: "One", tail: "" });
  await settle();
  expect(await kept.dictation.stop()).toBe("One the end.");
  expect(await kept.dictation.stop()).toBeNull();
  expect(kept.ended).toEqual(["One the end."]);

  const discarded = await listening();
  discarded.speak();
  discarded.sent[0]!.answer.resolve({ text: "One", tail: "" });
  await settle();
  const stopped = discarded.dictation.stop();
  discarded.dictation.cancel();
  expect(await stopped).toBeNull();
  expect(discarded.ended).toEqual([]);
});

test("marks transcription late after 1s and clears the flag on reply", async () => {
  const { dictation, sent, speak, states } = await listening();
  speak();
  await Bun.sleep(900);
  expect(dictation.state.late).toBe(false);
  await Bun.sleep(300);
  expect(dictation.state.late).toBe(true);
  sent[0]!.answer.resolve({ text: "Slow", tail: "" });
  await settle();
  expect(dictation.state).toMatchObject({ late: false, text: "Slow" });
  expect(states.filter(({ late }) => late)).toHaveLength(1);
});

test("skips the microphone and model on an insecure page", async () => {
  const problems: unknown[] = [];
  let calls = 0;
  const call = async () => {
    calls += 1;
    throw new Error("Not expected");
  };
  const dictation = new Dictation({
    transport: { start: call, sound: call, finish: call, cancel: call },
    microphoneProblem: () => "insecure-page",
    openMicrophone: call,
    onChange: ({ problem }) => problems.push(problem),
    onEnd: () => {},
  });
  await dictation.start();
  expect(problems).toEqual([{ kind: "microphone", problem: "insecure-page" }]);
  expect(calls).toBe(0);
});

test.each([
  ["", "One", "One"],
  ["One", "two", "One two"],
  ["One\n", "two", "One\ntwo"],
  ["One", "", "One"],
  ["你好。", "世界", "你好。世界"],
  ["今日は", "Nido", "今日は Nido"],
  ["コーヒー", "を飲みます", "コーヒーを飲みます"],
  ["テスト・", "です", "テスト・です"],
  ["안녕", "세계", "안녕 세계"],
])("joins %j and %j as %j", (before, words, joined) => {
  expect(joinWords(before, words)).toBe(joined);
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
  sent[0]!.answer.resolve({ text: "", tail: "" });
  await settle();
  expect(sent.map(({ bytes }) => bytes)).toEqual([960_000, 8_000]);
});
