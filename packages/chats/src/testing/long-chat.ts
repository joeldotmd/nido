import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chatsStatePlaces, writeTranscript } from "@nido/core";
import { rowId, type IndexedTurn } from "../server/index/records";
import { jsonLines, writeTextFile } from "../server/thread-state/files";
import { writeThreadState } from "../server/thread-state/state";
import { stepsVersion, type StepRecord } from "../server/thread-state/steps";
import type { Transcript, TranscriptRow } from "../server/transcript/format";
import { transcriptPath } from "../server/transcript/place";
import { transcriptText } from "../server/transcript/write";

export type LongChatOptions = {
  /** Reuse the seed to reproduce the chat with the same turn count and image. */
  seed?: number;
  turns?: number;
  /** Chats only displays images from the same origin as Nido. */
  image: string;
};

export type LongChat = { transcript: Transcript; steps: StepRecord[] };

/** Use the agent from the test service so you can continue the chat. */
const agent = { id: "fake", name: "Fake agent" };
const startedAt = Date.parse("2026-03-02T08:00:00.000Z");
const minute = 60_000;

/** Mulberry32 gives the same sequence on every platform. */
function randomFrom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  /** Includes both endpoints. */
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return {
    int,
    chance: (share: number) => next() < share,
    pick<T>(list: readonly [T, ...T[]]): T {
      return list[int(0, list.length - 1)] ?? list[0];
    },
    hex: (length: number) => Array.from({ length }, () => int(0, 15).toString(16)).join(""),
  };
}
type Random = ReturnType<typeof randomFrom>;

const things = ["upload", "sign-in", "search", "export", "calendar", "invoice", "photo"] as const;
const parts = ["form", "list", "queue", "cache", "page", "test", "button", "report"] as const;
const problems = [
  "loses the last change",
  "runs twice after a retry",
  "waits for a file that never comes",
  "shows an old name",
  "takes 4 seconds to open",
  "fails when the folder is empty",
] as const;
const reasons = [
  "the timer starts before the file is saved",
  "two callers share one lock",
  "the empty answer counts as an error",
  "the old value stays in memory",
  "the path is compared before it is made absolute",
] as const;

const topic = (random: Random) => `${random.pick(things)} ${random.pick(parts)}`;
const file = (random: Random) =>
  `src/${random.pick(things)}/${random.pick(parts)}-${random.int(1, 40)}.ts`;

function sentence(random: Random): string {
  return random.pick([
    () => `The ${topic(random)} ${random.pick(problems)} because ${random.pick(reasons)}.`,
    () => `I checked \`${file(random)}\` and the ${topic(random)} that uses it.`,
    () => `**${random.int(2, 90)} tests** cover the ${topic(random)}, and all of them pass.`,
    () => `See the [notes on the ${topic(random)}](https://example.org/${random.int(1, 999)}).`,
    () => `Next, the ${topic(random)} needs the same change.`,
  ])();
}

const lines = (count: number, line: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => line(index)).join("\n");

const prose = (random: Random) =>
  Array.from({ length: random.int(1, 6) }, () => sentence(random)).join(" ");

const list = (random: Random) =>
  `### What changed\n\n${lines(random.int(3, 8), (index) => `${index + 1}. ${sentence(random)}`)}`;

const quote = (random: Random) => `> ${sentence(random)}`;

function code(random: Random): string {
  const name = random.pick(things).replace("-", "");
  const body = lines(random.int(3, random.chance(0.1) ? 160 : 25), (index) =>
    random.pick([
      `  const ${name}${index} = await read("${file(random)}");`,
      `  if (${name}Count > ${random.int(1, 99)}) return null; // ${random.pick(reasons)}`,
      `  total += items.filter((item) => item.size > ${random.int(1, 999)}).length;`,
    ]),
  );
  return `\`\`\`ts\nexport async function ${name}Total(items: Item[]) {\n${body}\n}\n\`\`\``;
}

function table(random: Random): string {
  const rows = lines(
    random.int(3, 14),
    () =>
      `| ${topic(random)} | \`${file(random)}\` | ${random.int(1, 900)} ms | ${random.int(1, 900)} ms |`,
  );
  return `| Part | File | Before | After |\n| --- | --- | ---: | ---: |\n${rows}`;
}

function changedLines(random: Random): string {
  return lines(random.int(4, 30), (index) =>
    random.pick([
      `   const step${index} = ${random.int(1, 99)};`,
      `-  save(${random.int(1, 99)});`,
      `+  await save(${random.int(1, 99)});`,
    ]),
  );
}

const diff = (random: Random) =>
  `\`\`\`diff\n--- a/${file(random)}\n+++ b/${file(random)}\n${changedLines(random)}\n\`\`\``;

type StepWork = Pick<StepRecord, "kind" | "title" | "request" | "response"> & {
  /** Text shown in the transcript. */
  line: string;
  /** Only reads and edits point to a single file. */
  path: string | null;
};

function stepWork(random: Random): StepWork {
  const word = random.pick(things);
  const at = file(random);
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  return random.pick<() => StepWork>([
    () => ({
      kind: "read",
      title: `Read ${at}`,
      line: `Read \`${at}\``,
      request: json({ file_path: at }),
      response: lines(random.int(5, 40), (index) => `${index + 1}  ${random.pick(reasons)}`),
      path: at,
    }),
    () => ({
      kind: "edit",
      title: `Edit ${at}`,
      line: `Edited \`${at}\``,
      request: json({ file_path: at, old_string: "save();", new_string: "await save();" }),
      response: changedLines(random),
      path: at,
    }),
    () => ({
      kind: "search",
      title: `Search for ${word}`,
      line: `Searched for ${word}`,
      request: json({ pattern: word, path: "src" }),
      response: lines(random.int(1, 12), () => file(random)),
      path: null,
    }),
    () => ({
      kind: "execute",
      title: `bun test ${at}`,
      line: `Ran \`bun test ${at}\``,
      request: json({ command: `bun test ${at}` }),
      response: `${random.int(1, 90)} pass\n0 fail`,
      path: null,
    }),
  ])();
}

/**
 * Generate a test chat with 3,000 turns by default. Step details live outside the transcript.
 */
export function longChat({ seed = 1, turns: count = 3_000, image }: LongChatOptions): LongChat {
  const random = randomFrom(seed);
  const steps: StepRecord[] = [];
  const turns: Transcript["turns"] = [];
  let clock = startedAt;
  let parent: string | null = null;

  for (let number = 1; number <= count; number++) {
    clock += random.int(1, 45) * minute;
    const started = clock;
    const time = () => new Date(clock).toISOString();
    // Use the simulated time and seeded random values to reproduce each UUIDv7.
    const millis = started.toString(16).padStart(12, "0");
    const id = `${millis.slice(0, 8)}-${millis.slice(8)}-7${random.hex(3)}-8${random.hex(3)}-${random.hex(12)}`;
    const question = `${number}. Why does the ${topic(random)} say it ${random.pick(problems)}?`;
    const rows: TranscriptRow[] = [
      {
        kind: "message",
        text: random.chance(0.15) ? `${question}\n\n${prose(random)}\n\n${code(random)}` : question,
      },
    ];

    if (random.chance(0.3)) {
      const thinkingFrom = time();
      clock += random.int(1, 20) * 1_000;
      steps.push({
        id: `${id}:thinking-1`,
        turnId: id,
        kind: "think",
        title: "Thinking",
        request: null,
        response: prose(random),
        responseCut: null,
        locations: [],
        status: "finished",
        startedAt: thinkingFrom,
        endedAt: time(),
      });
    }

    const stepCount = random.chance(0.6) ? random.int(1, random.chance(0.05) ? 40 : 8) : 0;
    for (let step = 0; step < stepCount; step++) {
      if (random.chance(0.25)) rows.push({ kind: "reply-text", text: sentence(random) });
      const { line, path: at, ...work } = stepWork(random);
      if (random.chance(0.05)) {
        rows.push({ kind: "record", answer: "allow-once", title: work.title, endedTurn: false });
      }
      const stepFrom = time();
      clock += random.int(100, 15_000);
      steps.push({
        ...work,
        id: rowId(id, rows.length),
        turnId: id,
        responseCut: null,
        locations: at === null ? [] : [{ path: at, line: random.int(1, 200) }],
        status: random.chance(0.05) ? "failed" : "finished",
        startedAt: stepFrom,
        endedAt: time(),
      });
      rows.push({ kind: "step", title: line });
    }
    if (stepCount > 4) {
      const done = random.int(1, 4);
      rows.push({
        kind: "plan",
        entries: Array.from({ length: 5 }, (_, index) => ({
          text: `Check the ${topic(random)}`,
          status: index < done ? "completed" : index === done ? "in-progress" : "pending",
        })),
      });
    }

    const block = () =>
      random.pick([
        prose,
        prose,
        prose,
        list,
        quote,
        code,
        table,
        diff,
        () => `![The ${topic(random)}](${image})`,
      ])(random);
    const blocks = Array.from({ length: random.int(0, 4) }, block);
    rows.push({ kind: "reply-text", text: [prose(random), ...blocks].join("\n\n") });
    clock += random.int(1, 30) * 1_000;

    const status = random.chance(0.02) ? "failed" : random.chance(0.02) ? "stopped" : "finished";
    if (status === "failed") {
      rows.push({ kind: "notice", tone: "error", text: "The connection closed." });
    }
    const record: IndexedTurn = {
      id,
      parent,
      agent: agent.id,
      adapterVersion: null,
      model: null,
      effort: null,
      mode: null,
      status,
      startedAt: new Date(started).toISOString(),
      endedAt: time(),
      stopReason: status === "finished" ? "end_turn" : null,
      context: { used: random.int(10_000, 190_000), size: 200_000 },
      cost: null,
      files: [],
      editOf: null,
    };
    turns.push({ record, agentName: agent.name, rows });
    parent = id;
  }

  return {
    transcript: {
      head: {
        id: `CONV-${random.hex(24)}`,
        title: `A long chat of ${count} turns`,
        folder: "~",
        createdAt: new Date(startedAt).toISOString(),
        archived: false,
      },
      turns,
    },
    steps,
  };
}

/**
 * Save the transcript in the test Nest and step details in the Chats state folder for that Home.
 * Do this before Chats first opens the Nest, when it lists the available chats.
 */
export async function writeLongChat(
  { transcript, steps }: LongChat,
  nest: { id: string; path: string; stateFolder: string },
): Promise<void> {
  const { id, createdAt } = transcript.head;
  const file = path.join(nest.path, ...transcriptPath(id, createdAt).split("/"));
  await writeTranscript(file, transcriptText(transcript));
  const places = chatsStatePlaces(nest.stateFolder).thread(nest.id, id);
  await mkdir(places.folder, { recursive: true, mode: 0o700 });
  await writeTextFile(
    places.steps,
    jsonLines(steps.map((step) => ({ version: stepsVersion, step }))),
  );
  await writeThreadState(places, {
    version: 1,
    sessions: [],
    folder: nest.path,
    next: { agent: agent.id, model: null, effort: null, mode: null },
  });
}
