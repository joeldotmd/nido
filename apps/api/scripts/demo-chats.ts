/**
 * Records the Chats answers for the demo: runs the Chats routes against the Chats service with the
 * fake agent, plays a few chats through them, and keeps what they answered and streamed. See
 * `generate-demo-answers.ts`, which writes them.
 */
import { mkdtemp } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";
import type {
  AgentListAnswer,
  AgentOptionsAnswer,
  ChatsEvent,
  NewThreadAnswer,
  RequestAnswer,
  RequestAnswered,
  SendMessageAnswer,
  StopAnswer,
  ThreadAnswer,
  ThreadListAnswer,
  TimelineWindow,
} from "@nido/chats/contract";
import { removeFolder } from "@nido/chats/testing";
import { createSignedInApp } from "../src/testing/signed-in-app.js";
import { chatsEvents } from "../src/testing/chats-events.js";
import { listenLocally, openEventStream, type EventStream } from "../src/testing/event-stream.js";
import { startFakeChatsService } from "../src/testing/fake-chats-service.js";
import { stableIds } from "./stable-ids.js";

/** Use a fixed start ID so recording it doesn't renumber the other IDs. */
const START = "00000000-0000-4000-9000-000000000001";

/** One chat, as the screens ask for it. */
type DemoChat = {
  /** `POST threads`, with the first message. */
  created: NewThreadAnswer;
  /** `POST threads/:id/messages`, for a message sent while the first turn ran. */
  queued: SendMessageAnswer | null;
  /** `POST threads/:id/requests/:requestId`, for the request answered. */
  answered: RequestAnswered | null;
  /** `POST threads/:id/stop`, when the chat was stopped. */
  stopped: StopAnswer | null;
  /** Everything the chat's stream sent, from its first message on. */
  events: ChatsEvent[];
  head: ThreadAnswer;
  /** The newest window, as a chat opens with it. */
  timeline: TimelineWindow;
};

/**
 * The reply the demo plays after every message you send. It's recorded in a chat of its own that
 * the list leaves out, after that chat's first turn: played to its end, then again and stopped once
 * its first words arrived.
 */
type DemoReply = {
  /** The message's text, a fake agent script. */
  message: string;
  /** From the message's turn starting to the chat going idle again. */
  events: ChatsEvent[];
  /** The same, stopped after its first words. */
  stopped: ChatsEvent[];
};

type DemoChats = {
  /** Every chat, by its ID, in the order they were made, so their IDs are numbered that way. */
  chats: Record<string, DemoChat>;
  agents: AgentListAnswer;
  /** `GET /v1/chats/agents/fake/options`. */
  options: AgentOptionsAnswer;
  threads: ThreadListAnswer;
  reply: DemoReply;
};

/**
 * What each chat plays. The fake agent plays the script a message names, and `reply` for any other
 * message. Each step waits for what the stream shows, so every run plays the same way.
 */
type DemoScenario = {
  message: string;
  /** Answers the turn's request with this. */
  answer?: RequestAnswer;
  /** Leaves the turn waiting on its request. */
  leaveWaiting?: boolean;
  /** Sent once the reply starts, while the turn still runs, so it waits in the queue. */
  queue?: string;
  /** Stops the turn once its reply starts. */
  stop?: boolean;
};

const SCENARIOS: readonly DemoScenario[] = [
  // A titled reply with a thought.
  { message: "Say pong, please" },
  // A read, then an edit of .env that asks first, allowed once.
  { message: "permission", answer: "allow-once" },
  // A reply that starts, then a turn that fails.
  { message: "error" },
  // A reply that starts and is stopped, then the queued message's read, command and reply.
  { message: "slow", queue: "steps", stop: true },
  // An edit of .env that waits for an answer in the dock.
  { message: "permission", leaveWaiting: true },
  // The same edit, denied: the step fails and the reply goes on.
  { message: "permission", answer: "deny" },
  // A reply in Markdown: headings, lists, a table, code and Arabic text.
  { message: "markdown" },
  // A reply with colored code: TypeScript, a shell command and plain text.
  { message: "code" },
  // A reply with code the editor's grammars don't cover: Prisma, Vue and Liquid.
  { message: "other-code" },
];

/** The demo's times start here and move one second at each reading. */
const CLOCK = "2026-01-01T09:00:00Z";
/** The working folder, in the demo Nest. */
const WORK_FOLDER = "projects/software-project";
/** Set in the service's environment, and its agent's: no answer may hold it. */
const SECRET = "nido-demo-secret-7d2e41";
const choice = { agent: "fake", model: null, effort: null, mode: null };

type Api = Awaited<ReturnType<typeof createSignedInApp>>;

async function answer<T>(app: Api, method: "GET" | "POST", url: string, body?: object) {
  const response = await app.inject({ method, url, payload: body });
  if (response.statusCode !== 200) {
    throw new Error(`${method} ${url} answered ${response.statusCode}: ${response.body}`);
  }
  return response.json<T>();
}

/** Reads the stream an event at a time. */
function eventReader(stream: EventStream) {
  const read: ChatsEvent[] = [];
  return {
    read,
    /** Reads until an event `matches`, and gives it. */
    async until(matches: (event: ChatsEvent) => boolean): Promise<ChatsEvent> {
      for (;;) {
        for (const { data } of chatsEvents(await stream.readUntil("event: chats"))) {
          read.push(data);
          if (matches(data)) return data;
        }
      }
    },
  };
}

const endedTurn = (event: ChatsEvent) =>
  event.type === "turn" && event.turn.status !== "running" && event.turn.status !== "waiting";

async function recordChat(
  app: Api,
  baseUrl: string,
  nestUrl: string,
  folder: string,
  scenario: DemoScenario,
  keys: () => string,
): Promise<DemoChat> {
  const created = await answer<NewThreadAnswer>(app, "POST", `${nestUrl}/threads`, {
    folder,
    choice,
    message: { key: keys(), text: scenario.message },
  });
  const chatUrl = `${nestUrl}/threads/${created.thread.id}`;
  // The stream starts with the running turn, so it misses nothing of the first message.
  const stream = await openEventStream(`${baseUrl}${nestUrl}/events?threads=${created.thread.id}`);
  const events = eventReader(stream);
  const chat: Omit<DemoChat, "head" | "timeline"> = {
    created,
    queued: null,
    answered: null,
    stopped: null,
    events: events.read,
  };
  try {
    if (scenario.answer || scenario.leaveWaiting) {
      const asked = await events.until(({ type }) => type === "request");
      if (asked.type === "request" && scenario.answer) {
        const url = `${chatUrl}/requests/${asked.request.id}`;
        chat.answered = await answer(app, "POST", url, { answer: scenario.answer });
      }
    }
    // Once the reply's first words have arrived.
    if (scenario.queue || scenario.stop) await events.until(firstWords);
    if (scenario.queue) {
      const body = { key: keys(), text: scenario.queue };
      chat.queued = await answer<SendMessageAnswer>(app, "POST", `${chatUrl}/messages`, body);
      if (!chat.queued.queued) throw new Error("The demo's queued message ran at once.");
    }
    if (scenario.stop) chat.stopped = await answer(app, "POST", `${chatUrl}/stop`);
    if (!scenario.leaveWaiting) {
      await events.until(endedTurn);
      if (scenario.queue) await events.until(endedTurn);
    }
    const head = await settledHead(app, chatUrl, scenario.leaveWaiting === true);
    // The timeline names the chat's last event, so the stream is recorded up to it.
    const timeline = await answer<TimelineWindow>(app, "GET", `${chatUrl}/timeline`);
    if (!events.read.some(({ seq }) => seq >= timeline.seq)) {
      await events.until(({ seq }) => seq >= timeline.seq);
    }
    return { ...chat, head, timeline: { ...timeline, start: START } };
  } finally {
    await stream.cancel();
  }
}

const REPLY_MESSAGE = "long";

const firstWords = (event: ChatsEvent) =>
  event.type === "text" ||
  (event.type === "item" && event.item.kind === "reply-text" && event.item.text !== "");

/**
 * Records `DemoReply` in a new chat: a first message whose turn ends, then `REPLY_MESSAGE` played to
 * its end, then sent again and stopped. Each part is the stream from its message's turn to the chat
 * idle again.
 */
async function recordReply(
  app: Api,
  baseUrl: string,
  nestUrl: string,
  folder: string,
  keys: () => string,
): Promise<DemoReply> {
  const created = await answer<NewThreadAnswer>(app, "POST", `${nestUrl}/threads`, {
    folder,
    choice,
    message: { key: keys(), text: "reply" },
  });
  const chatUrl = `${nestUrl}/threads/${created.thread.id}`;
  const stream = await openEventStream(`${baseUrl}${nestUrl}/events?threads=${created.thread.id}`);
  const events = eventReader(stream);
  const idle = (event: ChatsEvent) => event.type === "thread" && event.head.state === "idle";
  /** The stream from the next message on, until the chat is idle again. */
  const play = async (stop: boolean) => {
    const from = events.read.length;
    const body = { key: keys(), text: REPLY_MESSAGE };
    // The chat may still be closing the turn before, so the message can wait in the queue a moment.
    await answer<SendMessageAnswer>(app, "POST", `${chatUrl}/messages`, body);
    if (stop) {
      await events.until(firstWords);
      await answer<StopAnswer>(app, "POST", `${chatUrl}/stop`);
    }
    await events.until(endedTurn);
    await events.until(idle);
    return events.read.slice(from);
  };
  try {
    await events.until(endedTurn);
    await events.until(idle);
    return { message: REPLY_MESSAGE, events: await play(false), stopped: await play(true) };
  } finally {
    await stream.cancel();
  }
}

/** The chat's head once its turn has ended, or waits in the dock when `waiting`. */
async function settledHead(app: Api, chatUrl: string, waiting: boolean): Promise<ThreadAnswer> {
  for (let tries = 0; tries < 200; tries++) {
    const head = await answer<ThreadAnswer>(app, "GET", chatUrl);
    const { state } = head.thread;
    if (waiting ? state === "waiting" : state !== "running" && state !== "waiting") return head;
    await Bun.sleep(25);
  }
  throw new Error(`The demo chat at ${chatUrl} didn't settle.`);
}

/**
 * Writes every path under `home` from `~`, with `/` between its parts, as the service writes a
 * chat's folder, so the paths read the same on every system.
 */
function fromHome(value: unknown, home: string): unknown {
  if (typeof value === "string") {
    if (value !== home && !value.startsWith(`${home}${sep}`)) return value;
    return `~${value.slice(home.length).split(sep).join("/")}`;
  }
  if (Array.isArray(value)) return value.map((each) => fromHome(each, home));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, each]) => [key, fromHome(each, home)]),
  );
}

/**
 * Record the route responses while playing the demo chats in `nest` under `homePath`. The service
 * uses `dir` as its home folder so paths below it start with `~` on every system. Number random
 * IDs in order of appearance and use a stepped clock to make recordings reproducible.
 */
export async function recordDemoChats(
  dir: string,
  homePath: string,
  nest: { id: string; path: string },
): Promise<unknown> {
  // Short, so the socket's path stays under macOS's limit.
  const stateFolder = await mkdtemp(join(tmpdir(), "nc-"));
  try {
    const service = await startFakeChatsService(homePath, stateFolder, {
      clock: CLOCK,
      env: { HOME: dir, USERPROFILE: dir, NIDO_DEMO_TOKEN: SECRET, ANTHROPIC_API_KEY: SECRET },
    });
    try {
      const app = await createSignedInApp({ homePath, chatsSocket: service.socket });
      try {
        const baseUrl = await listenLocally(app);
        const nestUrl = `/v1/nests/${nest.id}/chats`;
        const folder = join(nest.path, ...WORK_FOLDER.split("/"));
        let count = 0;
        const keys = () => `demo-message-${++count}`;
        const chats: Record<string, DemoChat> = {};
        for (const scenario of SCENARIOS) {
          const chat = await recordChat(app, baseUrl, nestUrl, folder, scenario, keys);
          chats[chat.created.thread.id] = chat;
        }
        const recorded: DemoChats = {
          chats,
          agents: await answer(app, "GET", "/v1/chats/agents"),
          options: await answer(app, "GET", `/v1/chats/agents/${choice.agent}/options`),
          threads: await answer(app, "GET", `${nestUrl}/threads`),
          // After the list, which leaves its chat out.
          reply: await recordReply(app, baseUrl, nestUrl, folder, keys),
        };
        // The service waits for a waiting turn's answer before it stops.
        for (const [id, chat] of Object.entries(chats)) {
          if (chat.head.thread.state === "waiting") {
            await answer(app, "POST", `${nestUrl}/threads/${id}/stop`);
          }
        }
        const text = JSON.stringify(fromHome(recorded, dir));
        // A home folder of `/` would match every path.
        const places = [SECRET, dir, stateFolder, homedir()].filter((place) => place.length > 1);
        for (const place of places) {
          if (text.includes(place) || text.includes(JSON.stringify(place).slice(1, -1))) {
            throw new Error("A Chats answer names a secret or a folder on this computer.");
          }
        }
        return JSON.parse(stableIds(text, new Set([nest.id, START])));
      } finally {
        await app.close();
      }
    } finally {
      await service.stop();
    }
  } finally {
    await removeFolder(stateFolder);
  }
}
