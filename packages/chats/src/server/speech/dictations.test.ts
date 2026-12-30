import { expect, test } from "bun:test";
import type { Decode } from "./process-messages";
import { Dictations } from "./dictations";
import { SpeechError } from "./speech-process";

function setUp(silenceMs?: number) {
  const kept: [string, readonly Decode[]][] = [];
  const dropped: string[] = [];
  let fail: SpeechError | null = null;
  const answer = async (text: string) => {
    if (fail) throw fail;
    return { text, tail: "more", decodes: [{ soundMs: 1_000, ms: 50 }], modelId: "sample" };
  };
  const dictations = new Dictations({
    process: {
      open: async () => {
        if (fail) throw fail;
      },
      listen: () => answer("Hello."),
      finish: () => answer("Bye."),
      drop: async (id) => void dropped.push(id),
    },
    keepDecodes: async (modelId, decodes) => void kept.push([modelId, decodes]),
    silenceMs,
  });
  return { dictations, kept, dropped, failWith: (error: SpeechError) => (fail = error) };
}

const codeOf = (asked: Promise<unknown>) =>
  asked.then(
    () => null,
    (error: unknown) => Reflect.get(Object(error), "code"),
  );
const sound = new Uint8Array(2);

test("returns the text and records decode times for the active model", async () => {
  const { dictations, kept } = setUp();
  const id = await dictations.start();
  expect(await dictations.listen(id, sound)).toEqual({ text: "Hello.", tail: "more" });
  expect(await dictations.finish(id)).toEqual({ text: "Bye.", tail: "more" });
  expect(kept).toEqual(Array(2).fill(["sample", [{ soundMs: 1_000, ms: 50 }]]));
  expect(await codeOf(dictations.listen(id, sound))).toBe("dictation-stopped");
});

test("reports why dictation failed to start or stopped", async () => {
  const { dictations, failWith } = setUp();
  const id = await dictations.start();
  failWith(new SpeechError("failed"));
  expect(await codeOf(dictations.listen(id, sound))).toBe("transcription-failed");
  expect(await codeOf(dictations.listen(id, sound))).toBe("dictation-stopped");
  failWith(new SpeechError("not-installed"));
  expect(await codeOf(dictations.start())).toBe("speech-model-not-installed");
  failWith(new SpeechError("not-enough-memory"));
  expect(await codeOf(dictations.start())).toBe("not-enough-memory");
});

test("drops canceled dictations and those that stop receiving audio", async () => {
  const { dictations, dropped } = setUp(20);
  const canceled = await dictations.start();
  await dictations.cancel(canceled);
  await dictations.cancel(canceled);
  expect(dropped).toEqual([canceled]);
  const silent = await dictations.start();
  await Bun.sleep(100);
  expect(dropped).toEqual([canceled, silent]);
  expect(await codeOf(dictations.finish(silent))).toBe("dictation-stopped");
});

test("refuses a ninth dictation and allows another after cancellation", async () => {
  const { dictations } = setUp();
  const ids = await Promise.all(Array.from({ length: 8 }, () => dictations.start()));
  expect(await codeOf(dictations.start())).toBe("too-many-dictations");
  await dictations.cancel(ids[0]!);
  expect(await codeOf(dictations.start())).toBeNull();
});
