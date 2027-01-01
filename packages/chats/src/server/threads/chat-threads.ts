import { createHash, randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { chatsStatePlaces, type ChatsStatePlaces } from "@nido/core";
import {
  ChatsLimits,
  type AgentMode,
  type AgentOptionsAnswer,
  type Attachment,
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
  type SendNowBody,
  type StopAnswer,
  type ThreadHead,
  type ThreadState,
  type TimelineQuery,
  type TimelineWindow,
  type WaitingMessageAnswer,
} from "../../contract";
import {
  readAgentOptions,
  readRecentChoices,
  savedModes,
  type SavedMode,
} from "../agents/agent-options";
import type { Chat } from "../engine/chat";
import type { ChatsEngine } from "../engine/engine";
import { ModeRefusedError, type EngineAgent, type EngineLog } from "../engine/options";
import { waitingMessages } from "../engine/queue";
import { isOpenTurn, stateOf } from "../engine/recover";
import type { Uploads } from "../attachments/uploads";
import type { ChatsHost } from "../host";
import type { ChatIndex } from "../index/chat-index";
import { openChatIndex } from "../index/open";
import type { ChatListEntry, IndexedTranscript } from "../index/records";
import { readEvents } from "../thread-state/events";
import { readThreadState, writeThreadState } from "../thread-state/state";
import { StepsFile, type StepRecord } from "../thread-state/steps";
import type { Transcript } from "../transcript/format";
import { oneLine } from "../transcript/markers";
import { expandHome, transcriptFolder, transcriptPath } from "../transcript/place";
import { indexedTranscript, readTranscriptEnd, readTranscriptInPieces } from "../transcript/read";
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
  log: EngineLog;
  uploads: Pick<Uploads, "find">;
  /** Returns undefined for an unknown agent. */
  agent(agentId: string): Pick<EngineAgent, "startMode" | "riskyModes" | "modeWords"> | undefined;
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
  if (!isFolder) throw new ChatsRequestError("folder-not-found", "Folder not found.");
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

/** A missing queue entry alone doesn't tell us whether the message was sent. */
function stillWaiting(
  chat: Chat,
  key: string,
  message: WaitingMessageAnswer | null,
): WaitingMessageAnswer {
  if (message === null) {
    const reason = chat.wasSent(key) ? "Message already sent." : "Message not found.";
    throw new ChatsRequestError("message-not-waiting", reason);
  }
  return message;
}

function checkMessage({ text, files }: SendMessageBody): void {
  if (!text.trim() && !files) {
    throw new ChatsRequestError("invalid-request", "Message is empty.");
  }
}

/** Use the first line of the opening message or, if it has no text, the first file name. */
function titleOf(text: string, [file]: readonly Attachment[]): string {
  const line = text.split(/\r?\n/).find((each) => each.trim()) ?? file?.name ?? "";
  return oneLine(line).slice(0, ChatsLimits.titleChars);
}

const modeNotOffered = () => new ChatsRequestError("mode-not-offered", "Mode not available.");

/**
 * Reject unlisted modes and risky modes without approval. Return true only for a risky
 * choice so the chat never records approval for an ordinary mode or the default (`null`).
 */
function checkMode(mode: string | null, modes: readonly AgentMode[], allowed: boolean): boolean {
  if (mode === null) return false;
  const listed = modes.find(({ id }) => id === mode);
  if (!listed) throw modeNotOffered();
  if (listed.risky && !allowed) {
    throw new ChatsRequestError("mode-not-allowed", "Mode not allowed.");
  }
  return listed.risky;
}

/** Apply the current wording and approval rules when reading modes so saved chats use them too. */
function shownModes(
  modes: readonly SavedMode[],
  agent: Pick<EngineAgent, "riskyModes" | "modeWords">,
): AgentMode[] {
  return modes.map((mode) => ({
    ...mode,
    ...agent.modeWords?.[mode.id],
    risky: agent.riskyModes.includes(mode.id),
  }));
}

/**
 * The chats of every Nest as the routes see them: each Nest's list from its chat index, and each
 * chat opened in the engine on first use. Opening a chat can resume a saved agent session.
 */
export class ChatThreads {
  /** Event numbers repeat after a restart, so the number alone can't identify an event. */
  readonly #start = randomUUID();
  readonly #places: ChatsStatePlaces;
  #indexes = new Map<string, Promise<ChatIndex>>();
  #chats = new Map<string, Promise<Chat>>();
  /** Timeline and step requests share one index of step locations per chat. */
  #stepsFiles = new Map<string, StepsFile>();
  /** Chats we've already opened or shown since startup. */
  #shown = new Set<string>();
  #closed = false;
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
    const { modes } = await this.agentOptions(body.choice.agent);
    const risky = checkMode(body.choice.mode, modes, body.allowRiskyModes === true);
    checkMessage(body.message);
    // Finding the files marks them as used, so check the folder first.
    const folder = await folderAt(body.folder);
    const files = await this.options.uploads.find(body.message.files ?? []);
    const transcript: Transcript = {
      head: {
        id,
        title: titleOf(body.message.text, files),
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
      riskyModesAllowed: risky,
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
        throw new ChatsRequestError("nest-not-found", "Nest not found.");
      });
      const inside = path.resolve(root, typed);
      const relative = path.relative(root, inside);
      if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new ChatsRequestError("folder-not-found", "Folder not found.");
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

  /**
   * Returns timeline rows newest first and schedules the agent to wake after the response.
   * After a restart, the first window can return before we parse earlier turns.
   */
  async timeline(nestId: string, id: string, query: TimelineQuery): Promise<TimelineWindow> {
    let moment = await this.#newestTurns(nestId, id, query);
    if (!moment) {
      const chat = await this.#open(nestId, id);
      await chat.followFiles();
      moment = chat.live();
    }
    const window = await this.#window(nestId, id, moment, query);
    setImmediate(() => {
      if (this.#closed) return;
      void this.#open(nestId, id).then(
        (chat) => chat.wake(),
        () => undefined,
      );
    });
    return window;
  }

  /**
   * Parses the newest turns for the first window after a restart. Returns null for requests
   * with `before` or chats we've already shown. We also need to open the chat if there's
   * no transcript, there are saved live events, or the last turn has no end marker.
   */
  async #newestTurns(
    nestId: string,
    id: string,
    { before, limit }: TimelineQuery,
  ): Promise<ChatMoment | null> {
    const key = this.#key(nestId, id);
    if (before !== undefined || this.#shown.has(key)) return null;
    const text = await this.#transcriptText(nestId, this.#entry(await this.#index(nestId), id));
    if (!text || (await readEvents(this.#places.thread(nestId, id))).length > 0) return null;
    let transcript: Transcript;
    try {
      transcript = readTranscriptEnd(text, limit);
    } catch {
      // The full parse decides whether the transcript is readable.
      return null;
    }
    if (transcript.turns.at(-1)?.record.endedAt === null) return null;
    // Later requests wait for the full parse, which can reveal damage in earlier turns.
    this.#shown.add(key);
    return { transcript, events: [], seq: 0 };
  }

  async #window(
    nestId: string,
    id: string,
    moment: ChatMoment,
    query: TimelineQuery,
  ): Promise<TimelineWindow> {
    const { turns } = windowTurns(moment, query);
    const steps = await this.#steps(nestId, id, new Set(turns.map(({ record }) => record.id)));
    return { ...timelineWindow(moment, steps, query), start: this.#start };
  }

  /** Returns the request and response for a step without starting the chat. */
  async step(nestId: string, id: string, stepId: string): Promise<StepAnswer> {
    this.#entry(await this.#index(nestId), id);
    const steps = await this.#steps(nestId, id, new Set([turnIdOf(stepId)]));
    const step = steps.find((saved) => saved.id === stepId);
    if (!step) throw new ChatsRequestError("step-not-found", "Step not found.");
    return { step };
  }

  /** Sends or queues a message. A key sent again gets its first answer. */
  async send(nestId: string, id: string, body: SendMessageBody): Promise<SendMessageAnswer> {
    checkMessage(body);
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
    const agent = this.options.agent(agentId);
    if (agent === undefined) {
      throw new ChatsRequestError("agent-not-found", "Agent not found.");
    }
    const { stateFolder } = this.options.host;
    const [options, recent] = await Promise.all([
      readAgentOptions(stateFolder, agentId),
      readRecentChoices(stateFolder),
    ]);
    return {
      model: options?.model ?? null,
      models: options?.models ?? [],
      mode: agent.startMode ?? options?.mode ?? null,
      modes: shownModes(options?.modes ?? [], agent),
      recent: recent.filter((choice) => this.options.agent(choice.agent) !== undefined),
    };
  }

  /**
   * Use the last known model or the agent's default. Prefer the running session's modes
   * because the available modes can vary by model.
   */
  async threadOptions(nestId: string, id: string): Promise<AgentOptionsAnswer> {
    const chat = await this.#open(nestId, id);
    const options = await this.agentOptions(chat.next.agent);
    const agent = this.options.agent(chat.next.agent) ?? { riskyModes: [] };
    return {
      ...options,
      model: chat.model ?? options.model,
      mode: chat.next.mode ?? options.mode,
      modes: chat.modes ? shownModes(savedModes(chat.modes), agent) : options.modes,
    };
  }

  /** Mode changes apply immediately. Model and effort changes wait until the next turn. */
  async change(nestId: string, id: string, { next }: ChangeThreadBody): Promise<ThreadHead> {
    const chat = await this.#open(nestId, id);
    if ("mode" in next) {
      const { modes } = await this.threadOptions(nestId, id);
      const allowed = chat.riskyModesAllowed || next.allowRiskyModes === true;
      const risky = checkMode(next.mode, modes, allowed);
      await chat.chooseMode(next.mode, { risky }).catch((error: unknown) => {
        throw error instanceof ModeRefusedError ? modeNotOffered() : error;
      });
      return this.head(nestId, id);
    }
    // Thread options can report the last model used. A null choice uses the agent's default.
    const options = await this.agentOptions(chat.next.agent);
    const listed = (model: string | null) => options.models.find((each) => each.id === model);
    if (next.model !== null && next.model !== chat.next.model && !listed(next.model)) {
      throw new ChatsRequestError("model-not-offered", "Model not available.");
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
      throw new ChatsRequestError("retry-not-offered", "Reply can't be retried.");
    }
    const { ended: _, ...answer } = sent;
    return answer;
  }

  async waitingMessage(nestId: string, id: string, key: string): Promise<WaitingMessageAnswer> {
    const chat = await this.#open(nestId, id);
    return stillWaiting(chat, key, await chat.readWaiting(key));
  }

  async takeBack(nestId: string, id: string, key: string): Promise<WaitingMessageAnswer> {
    const chat = await this.#open(nestId, id);
    return stillWaiting(chat, key, await chat.takeBack(key));
  }

  async sendNow(
    nestId: string,
    id: string,
    key: string,
    { turnId }: SendNowBody,
  ): Promise<StopAnswer> {
    const answer = await (await this.#open(nestId, id)).sendNow(key, turnId);
    if (!answer) throw new ChatsRequestError("message-not-waiting", "Message not found.");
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
      throw new ChatsRequestError("request-not-found", "Request already closed.");
    }
    try {
      chat.answer(requestId, answer);
    } catch {
      throw new ChatsRequestError("answer-not-offered", "Answer not available.");
    }
    return { requestId, answer };
  }

  /**
   * Sends the chats' events to `send`: first each chat's events after its number in `after` (the
   * whole running turn for a chat not in it), then each new one, until the returned function is
   * called. Send `resync` if the start ID changed or the requested number exceeds the chat's
   * latest event number.
   */
  async follow(
    nestId: string,
    { threads, after, start = this.#start }: ChatsEventsQuery,
    send: (event: ChatsEvent) => void,
  ): Promise<() => void> {
    const chats = await Promise.all(threads.map((id) => this.#open(nestId, id)));
    // Each backlog and its subscription happen in one step, so no event falls between them.
    const stops = chats.map((chat) => {
      chat.wake();
      const seen = after[chat.id];
      const { seq } = chat.events;
      const backlog: ChatsEvent[] =
        seen !== undefined && (start !== this.#start || seen > seq)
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
    this.#closed = true;
    const indexes = await Promise.allSettled(this.#indexes.values());
    this.#indexes.clear();
    this.#chats.clear();
    this.#stepsFiles.clear();
    for (const index of indexes) if (index.status === "fulfilled") index.value.close();
  }

  #key(nestId: string, id: string): string {
    return `${nestId}/${id}`;
  }

  #steps(nestId: string, id: string, turnIds: ReadonlySet<string>): Promise<StepRecord[]> {
    const key = this.#key(nestId, id);
    let file = this.#stepsFiles.get(key);
    if (!file) {
      file = new StepsFile(this.#places.thread(nestId, id), (line) =>
        this.options.log({ event: "chats.steps.line_skipped", thread: id, line }),
      );
      this.#stepsFiles.set(key, file);
    }
    return file.read(turnIds);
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
      throw new ChatsRequestError("nest-not-found", "Nest not found.");
    });
    const { index } = await openChatIndex(this.#places, nestId, () => readTranscripts(root));
    return index;
  }

  #entry(index: ChatIndex, id: string): ChatListEntry {
    const entry = index.listChats({ archived: true }).find((chat) => chat.id === id);
    if (!entry) throw new ChatsRequestError("thread-not-found", "Chat not found.");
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
    const entry = this.#entry(index, id);
    const { title, folder, createdAt, archived } = entry;
    const text = await this.#transcriptText(nestId, entry);
    const transcript = text
      ? await readTranscriptInPieces(text)
      : { head: { id, title, folder, createdAt, archived }, turns: [] };
    if (this.#closed) throw new Error("Chats is closed.");
    const chat = await this.options.engine.open({ nestId, transcript, index });
    this.#shown.add(this.#key(nestId, id));
    return chat;
  }

  /** Returns null if the file is missing, as it is before the first turn writes it. */
  async #transcriptText(
    nestId: string,
    { id, createdAt }: Pick<ChatListEntry, "id" | "createdAt">,
  ): Promise<string | null> {
    const root = await this.options.host.nestFolder(nestId);
    const file = path.join(root, ...transcriptPath(id, createdAt).split("/"));
    return readFile(file, "utf8").catch((error: unknown) => {
      if (Reflect.get(Object(error), "code") === "ENOENT") return null;
      throw error;
    });
  }

  async #head(nestId: string, entry: ChatListEntry, chat?: Chat): Promise<ThreadHead> {
    const { lastStatus, ...head } = entry;
    const saved = await readThreadState(this.#places.thread(nestId, entry.id));
    const live = chat?.live().events.findLast((event) => event.type === "thread");
    const waiting = chat?.waiting() ?? (saved ? waitingMessages(saved) : []);
    return {
      ...head,
      path: entry.turns > 0 ? transcriptPath(entry.id, entry.createdAt) : null,
      state: live?.head.state ?? stateOf(lastStatus),
      next: saved?.next ?? {
        agent: entry.agents.at(-1) ?? "claude-code",
        model: null,
        effort: null,
        mode: null,
      },
      riskyModesAllowed: saved?.riskyModesAllowed ?? false,
      branch: null,
      ...(waiting.length > 0 ? { waiting } : {}),
    };
  }
}

/** Every transcript in the Nest at `root` that reads, for a rebuild of its index. */
async function readTranscripts(root: string): Promise<IndexedTranscript[]> {
  const transcripts: IndexedTranscript[] = [];
  for await (const file of transcriptPattern.scan({ cwd: root, onlyFiles: true })) {
    try {
      transcripts.push(
        indexedTranscript(
          await readTranscriptInPieces(await readFile(path.join(root, file), "utf8")),
        ),
      );
    } catch {
      // A transcript that doesn't read stays out of the list, as the index leaves out a bad one.
    }
  }
  return transcripts;
}
