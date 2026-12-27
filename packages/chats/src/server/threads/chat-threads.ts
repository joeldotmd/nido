import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { chatsStatePlaces, type ChatsStatePlaces } from "@nido/core";
import {
  ChatsLimits,
  type AgentOptionsAnswer,
  type ChangeThreadBody,
  type ChatSearchAnswer,
  type ChatSearchQuery,
  type ChatsEvent,
  type ChatsEventsQuery,
  type FolderCheckAnswer,
  type FolderCheckBody,
  type NewThreadAnswer,
  type NewThreadBody,
  type RequestAnswer,
  type RequestAnswered,
  type RetryTurnBody,
  type SendMessageAnswer,
  type SendMessageBody,
  type StepAnswer,
  type StopAnswer,
  type ThreadHead,
  type ThreadState,
  type TimelineQuery,
  type TimelineWindow,
} from "../../contract";
import { readAgentOptions, readRecentChoices } from "../agents/agent-options";
import type { Chat } from "../engine/chat";
import type { ChatsEngine } from "../engine/engine";
import { isOpenTurn, stateOf } from "../engine/recover";
import type { ChatsHost } from "../host";
import type { ChatIndex } from "../index/chat-index";
import { openChatIndex } from "../index/open";
import type { ChatListEntry, IndexedTranscript } from "../index/records";
import { readThreadState, writeThreadState } from "../thread-state/state";
import { readSteps } from "../thread-state/steps";
import type { Transcript } from "../transcript/format";
import { oneLine } from "../transcript/markers";
import { expandHome, transcriptFolder, transcriptPath } from "../transcript/place";
import { indexedTranscript, readTranscript } from "../transcript/read";
import { searchChat } from "./chat-search";
import { ChatsRequestError } from "./request-error";
import {
  openRequests,
  timelineWindow,
  turnIdOf,
  windowTurns,
  type ChatMoment,
} from "./timeline-window";

export type ChatThreadsOptions = {
  engine: ChatsEngine;
  host: Pick<ChatsHost, "nestFolder" | "stateFolder">;
  /** Whether Chats has an agent with this ID. */
  hasAgent(agentId: string): boolean;
};

/** Where every transcript of a Nest is, from its top folder: `transcriptPath()` with a pattern. */
const transcriptPattern = new Bun.Glob("sources/conversations/nido-chats/*/CONV-*/transcript.md");

/** The ID of the turn that runs now, or null. */
function runningTurn({ transcript, events }: ChatMoment): string | null {
  const live = events.findLast((event) => event.type === "turn");
  if (live)
    return live.turn.status === "running" || live.turn.status === "waiting" ? live.turn.id : null;
  const last = transcript.turns.at(-1);
  return isOpenTurn(last) ? last.record.id : null;
}

/** The full path of a folder that's there, from a full or `~` path, else a `folder-not-found`. */
async function folderAt(folder: string): Promise<string> {
  const full = expandHome(folder);
  const isFolder =
    path.isAbsolute(full) &&
    (await stat(full).then(
      (found) => found.isDirectory(),
      () => false,
    ));
  if (!isFolder) throw new ChatsRequestError("folder-not-found", "There's no folder at that path.");
  return path.resolve(full);
}

/**
 * The Nest ID and first message key let retries find the same chat even after a restart.
 * Include the folder and agent choice so changing either starts another chat with the same key.
 */
function newChatId(nestId: string, { message, folder, choice }: NewThreadBody): string {
  const { agent, model, effort, mode } = choice;
  const asked = JSON.stringify([nestId, message.key, folder, agent, model, effort, mode]);
  const hash = createHash("sha256").update(asked).digest("hex");
  return `CONV-${hash.slice(0, 24)}`;
}

/** A chat's title: its first message's first line, cut to fit. */
function titleOf(text: string): string {
  const line = text.split(/\r?\n/).find((each) => each.trim()) ?? "";
  return oneLine(line).slice(0, ChatsLimits.titleChars);
}

/**
 * The chats of every Nest as the routes see them: each Nest's list from its chat index, and each
 * chat opened in the engine on first use. Opening a chat can resume a saved agent session.
 */
export class ChatThreads {
  readonly #places: ChatsStatePlaces;
  #indexes = new Map<string, Promise<ChatIndex>>();
  #chats = new Map<string, Promise<Chat>>();
  /** Requests for the same chat ID wait for each other so only one creates the chat. */
  #making = new Map<string, Promise<NewThreadAnswer>>();

  constructor(private readonly options: ChatThreadsOptions) {
    this.#places = chatsStatePlaces(options.host.stateFolder);
  }

  /** The Nest's chats, the latest activity first. Archived chats are left out. */
  async list(nestId: string): Promise<ThreadHead[]> {
    const index = await this.#index(nestId);
    return Promise.all(
      index
        .listChats()
        .map(async (entry) => this.#head(nestId, entry, await this.#opened(nestId, entry.id))),
    );
  }

  /**
   * Creates a chat in `folder` and starts its transcript with the first message.
   * Retrying the same request in the same Nest returns the existing chat.
   */
  async create(nestId: string, body: NewThreadBody): Promise<NewThreadAnswer> {
    const id = newChatId(nestId, body);
    const earlier = this.#making.get(id);
    const making = (async () => {
      await earlier?.catch(() => {});
      return this.#create(nestId, id, body);
    })();
    this.#making.set(id, making);
    try {
      return await making;
    } finally {
      if (this.#making.get(id) === making) this.#making.delete(id);
    }
  }

  async #create(nestId: string, id: string, body: NewThreadBody): Promise<NewThreadAnswer> {
    const index = await this.#index(nestId);
    if (!index.listChats({ archived: true }).some((chat) => chat.id === id)) {
      await this.#make(nestId, id, body, index);
    }
    const chat = await this.#open(nestId, id);
    // For a key it has already seen, send returns the original result without starting another turn.
    const { ended: _, ...message } = await chat.send(body.message);
    return { thread: await this.#head(nestId, this.#entry(index, id), chat), message };
  }

  /** Saves the chat state and indexes the empty transcript before the first send. */
  async #make(nestId: string, id: string, body: NewThreadBody, index: ChatIndex): Promise<void> {
    if (!this.options.hasAgent(body.choice.agent)) {
      throw new ChatsRequestError("agent-not-found", `Chats has no agent "${body.choice.agent}".`);
    }
    if (!body.message.text.trim()) {
      throw new ChatsRequestError("invalid-request", "A message needs some text.");
    }
    const folder = await folderAt(body.folder);
    const transcript: Transcript = {
      head: {
        id,
        title: titleOf(body.message.text),
        // Item addresses for folders in a Nest arrive with the host's `itemAddress`.
        folder: await transcriptFolder({ itemAddress: async () => null }, folder),
        createdAt: new Date().toISOString(),
        archived: false,
      },
      turns: [],
    };
    await writeThreadState(this.#places.thread(nestId, id), {
      version: 1,
      sessions: [],
      folder,
      next: body.choice,
    });
    index.indexTranscript(indexedTranscript(transcript));
  }

  /**
   * A folder a new chat could work in, named as `create()` takes it and a chat's head shows it. A
   * Nest path is a folder in the Nest, which it never leaves.
   */
  async checkFolder(nestId: string, body: FolderCheckBody): Promise<FolderCheckAnswer> {
    let typed = body.path.trim();
    if (body.in === "nest") {
      const root = await this.options.host.nestFolder(nestId).catch(() => {
        throw new ChatsRequestError("nest-not-found", "There's no Nest with that ID.");
      });
      const inside = path.resolve(root, typed);
      const relative = path.relative(root, inside);
      if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new ChatsRequestError("folder-not-found", "There's no folder at that path.");
      }
      typed = inside;
    }
    const folder = await folderAt(typed);
    return { folder: await transcriptFolder({ itemAddress: async () => null }, folder) };
  }

  /** One chat's head. */
  async head(nestId: string, id: string): Promise<ThreadHead> {
    const index = await this.#index(nestId);
    return this.#head(nestId, this.#entry(index, id), await this.#opened(nestId, id));
  }

  /** Opens the chat and returns timeline rows, newest first. */
  async timeline(nestId: string, id: string, query: TimelineQuery): Promise<TimelineWindow> {
    const chat = await this.#open(nestId, id);
    chat.wake();
    const moment = chat.live();
    const { turns } = windowTurns(moment, query);
    const steps = await readSteps(
      this.#places.thread(nestId, id),
      new Set(turns.map(({ record }) => record.id)),
    );
    return timelineWindow(moment, steps, query);
  }

  /** Returns the request and response for a step without starting the chat. */
  async step(nestId: string, id: string, stepId: string): Promise<StepAnswer> {
    this.#entry(await this.#index(nestId), id);
    const steps = await readSteps(this.#places.thread(nestId, id), new Set([turnIdOf(stepId)]));
    const step = steps.find((saved) => saved.id === stepId);
    if (!step) throw new ChatsRequestError("step-not-found", "There's no step with that ID.");
    return { step };
  }

  /** Sends or queues a message. A key sent again gets its first answer. */
  async send(nestId: string, id: string, body: SendMessageBody): Promise<SendMessageAnswer> {
    if (!body.text.trim())
      throw new ChatsRequestError("invalid-request", "A message needs some text.");
    const chat = await this.#open(nestId, id);
    const { ended: _, ...answer } = await chat.send(body);
    return answer;
  }

  /** Opens the chat so search includes reply text still arriving from the agent. */
  async search(nestId: string, id: string, query: ChatSearchQuery): Promise<ChatSearchAnswer> {
    return searchChat((await this.#open(nestId, id)).live(), query);
  }

  /** Lists saved options for a new chat and recent choices across agents in this Home. */
  async agentOptions(agentId: string): Promise<AgentOptionsAnswer> {
    if (!this.options.hasAgent(agentId)) {
      throw new ChatsRequestError("agent-not-found", `Chats has no agent "${agentId}".`);
    }
    const { stateFolder } = this.options.host;
    const [options, recent] = await Promise.all([
      readAgentOptions(stateFolder, agentId),
      readRecentChoices(stateFolder),
    ]);
    return {
      model: options?.model ?? null,
      models: options?.models ?? [],
      recent: recent.filter(({ agent }) => this.options.hasAgent(agent)),
    };
  }

  /** Uses the last known model for this chat when available, otherwise the agent's default. */
  async threadOptions(nestId: string, id: string): Promise<AgentOptionsAnswer> {
    const chat = await this.#open(nestId, id);
    const options = await this.agentOptions(chat.next.agent);
    return { ...options, model: chat.model ?? options.model };
  }

  /** Saves the model and effort starting with the next turn. */
  async change(nestId: string, id: string, { next }: ChangeThreadBody): Promise<ThreadHead> {
    const chat = await this.#open(nestId, id);
    // Thread options can report the last model used. A null choice uses the agent's default.
    const options = await this.agentOptions(chat.next.agent);
    const listed = (model: string | null) => options.models.find((each) => each.id === model);
    if (next.model !== null && next.model !== chat.next.model && !listed(next.model)) {
      throw new ChatsRequestError("model-not-offered", "The agent doesn't offer that model.");
    }
    const levels = listed(next.model ?? options.model)?.efforts ?? [];
    const effort = levels.some((level) => level.id === next.effort) ? next.effort : null;
    await chat.choose({ model: next.model, effort });
    return this.head(nestId, id);
  }

  /** The route returns 409 `retry-not-offered` if the chat can no longer retry this turn. */
  async retry(
    nestId: string,
    id: string,
    turnId: string,
    { key }: RetryTurnBody,
  ): Promise<SendMessageAnswer> {
    const chat = await this.#open(nestId, id);
    const sent = await chat.retry(turnId, key);
    if (!sent) {
      throw new ChatsRequestError("retry-not-offered", "You can no longer retry that reply.");
    }
    const { ended: _, ...answer } = sent;
    return answer;
  }

  /** Stops the running turn. */
  async stop(nestId: string, id: string): Promise<StopAnswer> {
    const chat = await this.#open(nestId, id);
    const turnId = runningTurn(chat.live());
    chat.stop();
    return { turnId };
  }

  /** Answers a request the running turn waits on. */
  async answer(
    nestId: string,
    id: string,
    requestId: string,
    answer: RequestAnswer,
  ): Promise<RequestAnswered> {
    const chat = await this.#open(nestId, id);
    if (!openRequests(chat.live().events).some((request) => request.id === requestId)) {
      throw new ChatsRequestError("request-not-found", "That request isn't open.");
    }
    try {
      chat.answer(requestId, answer);
    } catch {
      throw new ChatsRequestError("answer-not-offered", "The agent didn't offer that answer.");
    }
    return { requestId, answer };
  }

  /**
   * Sends the chats' events to `send`: first each chat's events after its number in `after` (the
   * whole running turn for a chat not in it), then each new one, until the returned function is
   * called. A number past the chat's last one gets a `resync`: the chat's numbers started again.
   */
  async follow(
    nestId: string,
    { threads, after }: ChatsEventsQuery,
    send: (event: ChatsEvent) => void,
  ): Promise<() => void> {
    const chats = await Promise.all(threads.map((id) => this.#open(nestId, id)));
    // Each backlog and its subscription happen in one step, so no event falls between them.
    const stops = chats.map((chat) => {
      chat.wake();
      const seen = after[chat.id];
      const { seq } = chat.events;
      const backlog: ChatsEvent[] =
        seen !== undefined && seen > seq
          ? [{ thread: chat.id, seq: Math.max(seq, 1), type: "resync" }]
          : chat.events.since(seen);
      for (const event of backlog) send(event);
      return chat.events.subscribe(send);
    });
    return () => {
      for (const stop of stops) stop();
    };
  }

  /** Closes every Nest's index. The engine closes its chats itself. */
  async close(): Promise<void> {
    const indexes = await Promise.allSettled(this.#indexes.values());
    this.#indexes.clear();
    this.#chats.clear();
    for (const index of indexes) if (index.status === "fulfilled") index.value.close();
  }

  #key(nestId: string, id: string): string {
    return `${nestId}/${id}`;
  }

  /** The Nest's chat index, opened on first use and rebuilt from its transcripts when needed. */
  #index(nestId: string): Promise<ChatIndex> {
    let index = this.#indexes.get(nestId);
    if (!index) {
      index = this.#openIndex(nestId);
      this.#indexes.set(nestId, index);
      index.catch(() => this.#indexes.delete(nestId));
    }
    return index;
  }

  async #openIndex(nestId: string): Promise<ChatIndex> {
    const root = await this.options.host.nestFolder(nestId).catch(() => {
      throw new ChatsRequestError("nest-not-found", "There's no Nest with that ID.");
    });
    const { index } = await openChatIndex(this.#places, nestId, () => readTranscripts(root));
    return index;
  }

  #entry(index: ChatIndex, id: string): ChatListEntry {
    const entry = index.listChats({ archived: true }).find((chat) => chat.id === id);
    if (!entry) throw new ChatsRequestError("thread-not-found", "There's no chat with that ID.");
    return entry;
  }

  /** The chat when it's open in the engine already, so its head can follow its live events. */
  async #opened(nestId: string, id: string): Promise<Chat | undefined> {
    return this.#chats.get(this.#key(nestId, id))?.catch(() => undefined);
  }

  /** The chat, opened in the engine on first use, from its transcript in the Nest. */
  #open(nestId: string, id: string): Promise<Chat> {
    const key = this.#key(nestId, id);
    let chat = this.#chats.get(key);
    if (!chat) {
      chat = this.#openChat(nestId, id);
      this.#chats.set(key, chat);
      chat.catch(() => this.#chats.delete(key));
    }
    return chat;
  }

  async #openChat(nestId: string, id: string): Promise<Chat> {
    const index = await this.#index(nestId);
    const { title, folder, createdAt, archived } = this.#entry(index, id);
    const root = await this.options.host.nestFolder(nestId);
    const file = path.join(root, ...transcriptPath(id, createdAt).split("/"));
    // A chat whose first turn hasn't written its transcript yet has only its head.
    const text = await readFile(file, "utf8").catch((error: unknown) => {
      if (Reflect.get(Object(error), "code") === "ENOENT") return null;
      throw error;
    });
    const transcript = text
      ? readTranscript(text)
      : { head: { id, title, folder, createdAt, archived }, turns: [] };
    return this.options.engine.open({ nestId, transcript, index });
  }

  async #head(nestId: string, entry: ChatListEntry, chat?: Chat): Promise<ThreadHead> {
    const { lastStatus, ...head } = entry;
    const saved = await readThreadState(this.#places.thread(nestId, entry.id));
    const live = chat?.live().events.findLast((event) => event.type === "thread");
    return {
      ...head,
      state: live?.head.state ?? stateOf(lastStatus),
      next: saved?.next ?? {
        agent: entry.agents.at(-1) ?? "claude-code",
        model: null,
        effort: null,
        mode: null,
      },
      branch: null,
    };
  }
}

/** Every transcript in the Nest at `root` that reads, for a rebuild of its index. */
async function readTranscripts(root: string): Promise<IndexedTranscript[]> {
  const transcripts: IndexedTranscript[] = [];
  for await (const file of transcriptPattern.scan({ cwd: root, onlyFiles: true })) {
    try {
      transcripts.push(
        indexedTranscript(readTranscript(await readFile(path.join(root, file), "utf8"))),
      );
    } catch {
      // A transcript that doesn't read stays out of the list, as the index leaves out a bad one.
    }
  }
  return transcripts;
}
