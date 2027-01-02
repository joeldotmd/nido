import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chatsStatePlaces, type ChatsThreadPlaces } from "@nido/core";
import {
  ChatsLimits,
  KeySchema,
  LabelSchema,
  MessageUploadsSchema,
  type PageSizes,
  type AgentChoice,
  type ChatsEvent,
  type Interruption,
  type MessageFile,
  type RequestAnswer,
  type SendMessageAnswer,
  type SendMessageBody,
  type StopAnswer,
  type ThreadState,
  type TurnRecord,
  type WaitingMessage,
  type WaitingMessageAnswer,
  type TurnStatus,
} from "../../contract";
import {
  agentErrorText,
  authRequiredCode,
  needsSignIn,
  signInRequired,
  type TurnEnd as AgentTurnEnd,
  type AgentStep,
  type BackgroundWork,
  type PromptPart,
} from "../acp/driver";
import { readAgentOptions, saveAgentOptions, saveRecentChoice } from "../agents/agent-options";
import { openFolderCheckpoints, type FolderCheckpoints } from "../checkpoints/checkpoints";
import { AgentProgramError } from "../process/agent-process";
import type { ChatIndex } from "../index/chat-index";
import { editsOnlyInside } from "../permissions/folder-edits";
import { listEntry, rowId } from "../index/records";
import {
  sentKeys,
  writeThreadState,
  type AgentSessionState,
  type StoredMessage,
  type ThreadStateFile,
} from "../thread-state/state";
import type { SessionModes } from "../acp/driver";
import { notFound } from "../attachments/uploads";
import type { ChatMoment } from "../threads/timeline-window";
import type { TranscriptRow, TranscriptTurn } from "../transcript/format";
import { indexedTranscript } from "../transcript/read";
import type { TranscriptFile } from "../transcript/transcript-file";
import { AgentConnection } from "./connection";
import type { ChatEvents } from "./events";
import { handOffEvent, handOffPrompt, handsOff, isHandOffRow, readsOnlyInside } from "./hand-off";
import { allSaved, fileLinks, saveFiles, withImages, withPageSize } from "./message-files";
import { movedFirst, startsAtOnce, waitingMessages } from "./queue";
import { messageOf, nothingToHandOff, retryMessage } from "./retry";
import { KeepWarm } from "./idle";
import {
  AgentQuitError,
  AgentStartError,
  keepWarmMs,
  orphanCheckMs,
  stopSignalMs,
  stopWaitMs,
  type EngineAgent,
  type EngineOptions,
} from "./options";
import type { AgentProcesses } from "./processes";
import { arrivedRows, isOpenTurn, newerList, stateOf, stoppedAt } from "./recover";
import type { SessionChoice } from "./sessions";
import { TurnTimeline } from "./timeline";

/** What a chat needs from where it was opened. */
export type ChatParts = {
  nestId: string;
  file: TranscriptFile;
  state: ThreadStateFile;
  index: ChatIndex;
  events: ChatEvents;
  /** The working folder's item ID when it's inside a Nest, so its checkpoints survive a rename. */
  folderItemId?: string;
  /** The engine's agent processes, which chats may share. */
  processes: AgentProcesses;
  /** Aborted once Chats is stopping, which can stop the agents too. */
  stopping: AbortSignal;
};

/**
 * Reusing a key returns the original answer. `ended` resolves with the turn's last record
 * or rejects if the message is taken back.
 */
export type SentMessage = SendMessageAnswer & { ended: Promise<TurnRecord> };

/**
 * Stop sets `stopped`. For messages that start at once, `unseen` stays true until the engine
 * announces the turn to pages. `prompted` is set while the agent has the
 * prompt: Stop cancels the turn on the agent then, and `stopTimer` closes its session, or stops its
 * process, if the agent doesn't end the turn in time.
 */
type RunningTurn = {
  id: string;
  stopped: boolean;
  unseen: boolean;
  prompted: { timeline: TurnTimeline; agent: EngineAgent; connection: AgentConnection } | null;
  stopTimer?: ReturnType<typeof setTimeout>;
};

/** The agent gets the message text and a link to each file. */
type PromptMessage = { text: string; links: PromptPart[] };

const now = () => new Date().toISOString();

/** A label from an agent, or null when it doesn't fit one. */
const label = (value: string | null | undefined) => {
  const parsed = LabelSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

/**
 * The initial status can change if the error signals an interruption. A known prompt stays
 * interrupted because the agent already sent its reply to an engine that stopped.
 */
function endStatus(end: AgentTurnEnd): TurnStatus {
  if (end.outcome === "failed") return "failed";
  if (end.outcome === "known") return "interrupted";
  if (end.stopReason === "cancelled") return "stopped";
  if (end.stopReason === "refusal") return "refused";
  return "finished";
}

/**
 * Claude Code's errors when it loses its connection to the API. Errors that say more, such as
 * "Connection lost while your computer was asleep" or a refused certificate, keep their own text.
 */
const connectionLost =
  /^(?:API Error: )?Connection lost (?:mid-response|before a response was produced)\b/;

/**
 * Drop the protocol's "Internal error" prefix when a reason follows it. For sign-in,
 * use the same message as at startup so the chat never suggests a terminal command.
 */
function failureReason(agent: EngineAgent, end: { code: number; message: string }): string {
  if (end.code === authRequiredCode) return signInRequired(agent.name);
  const reason = agentErrorText(end).trim();
  if (connectionLost.test(reason)) return "Connection lost.";
  return reason || end.message;
}

/**
 * Show the agent's reason when possible. A raw launch error can reveal the program's path.
 */
function startFailure(agent: EngineAgent, error: unknown): string {
  if (error instanceof AgentStartError) return error.message;
  if (needsSignIn(error)) return signInRequired(agent.name);
  if (error instanceof AgentProgramError) return `${agent.name} failed to start.`;
  if (error instanceof AgentQuitError) return `${agent.name} quit during startup.`;
  const reason = error instanceof Error ? agentErrorText(error).trim() : "";
  return reason || "Unknown error.";
}

/** Limit memory per chat because each message can be a megabyte. */
const takenBackMessages = 10;

/**
 * One chat in the engine. Messages wait in one ordered queue, and each runs as a turn, one at a
 * time: the "before" checkpoint, the agent's session and settings, the message in the transcript,
 * the prompt with its events and requests, then the "after" checkpoint, the changed lines and the
 * end marker. The agent keeps running between turns, until the chat is idle; opening the
 * chat or sending a message starts it again.
 */
export class Chat {
  #queue: Promise<unknown> = Promise.resolve();
  #connection: AgentConnection | null = null;
  #turn: RunningTurn | null = null;
  #state: ThreadStateFile;
  /** State writes, one after another, so none loses another's change. */
  #stateWrites: Promise<unknown> = Promise.resolve();
  /** Each key sent since the chat opened, with its answer once the message is stored. */
  readonly #sent = new Map<string, Promise<SentMessage>>();
  readonly #retries = new Map<string, Promise<SentMessage>>();
  /** How many turns and waits are in the queue, running or not, so a send knows it waits. */
  #queued = 0;
  readonly #places: ChatsThreadPlaces;
  /** Ends the wait for an orphaned agent when the chat closes. */
  readonly #closing = new AbortController();
  /** Count sends until storage finishes so a retry can't get ahead of them. */
  #storing = 0;
  /** Starting a turn and taking it back both claim its ID before awaiting a write. Only one wins. */
  readonly #taken = new Set<string>();
  /** Keep the promise so concurrent requests for the same key share one queue write. */
  readonly #takenBack = new Map<string, Promise<WaitingMessageAnswer>>();
  /** Each sender waits for its own turn, whichever step runs it. */
  readonly #ends = new Map<string, PromiseWithResolvers<TurnRecord>>();
  /** The last reply targeted by Send now and the message chosen to go next. */
  #sentNow: { reply: string; key: string } | null = null;
  /** The turn to stop as soon as it starts, before the agent gets its prompt. */
  #stopAtStart: string | null = null;
  /** Queue changes keep the last published state. Until then, use the last turn's status. */
  #headState: ThreadState | null = null;
  /** Stops the agent once the chat is idle. */
  readonly #keepWarm: KeepWarm;
  #closed = false;
  /** Closing the chat waits for pending saves of agent options and recent choices. */
  #backgroundWrites: Promise<unknown> = Promise.resolve();
  #settingsChanges: Promise<void> = Promise.resolve();
  /** The transcript's full path, once found. */
  #transcriptPath: Promise<string> | null = null;

  constructor(
    private readonly options: EngineOptions,
    private readonly parts: ChatParts,
  ) {
    this.#state = parts.state;
    this.#places = chatsStatePlaces(options.host.stateFolder).thread(parts.nestId, this.id);
    this.#keepWarm = new KeepWarm(
      options.keepWarmMs ?? keepWarmMs,
      () => this.#queued > 0 || this.background.length > 0,
      () => this.#connection?.process.stopIfIdle(),
    );
  }

  get id(): string {
    return this.parts.file.transcript.head.id;
  }

  get events(): ChatEvents {
    return this.parts.events;
  }

  /** Updates paths for files moved or renamed in Nido since the last check. */
  followFiles(): Promise<void> {
    return this.parts.file.followFiles();
  }

  /**
   * The transcript as the chat has it now, with the running turn's live events and the last event
   * number, read at one moment, so a window of the timeline and the stream after it miss nothing.
   */
  live(): ChatMoment {
    return {
      transcript: this.parts.file.transcript,
      events: this.events.since(),
      seq: this.events.seq,
    };
  }

  /**
   * The client can discard its copy once the service confirms it saved the queue.
   * Messages run in order. Files stay in upload storage until their turn starts.
   *
   * Reusing a client key returns the original response even if the text changes.
   * After Undo send, the same key queues a new message.
   */
  async send({ key, text, files, pageSizes }: SendMessageBody): Promise<SentMessage> {
    KeySchema.parse(key);
    if (files) MessageUploadsSchema.parse(files);
    if ((!text.trim() && !files) || text.length > ChatsLimits.textChars) {
      throw new Error(`A message needs a file or 1 to ${ChatsLimits.textChars} characters.`);
    }
    this.#keepWarm.touch();
    // Wait for Undo send to finish. If it fails, the original send still counts.
    const takenBack = this.#takenBack.get(key);
    if (takenBack) await takenBack.catch(() => undefined);
    const known = this.#sent.get(key) ?? this.#sentEarlier(key);
    if (known) return known;
    // Discard the previous undo result so the next undo returns the new text.
    this.#takenBack.delete(key);
    const message = { key, turnId: Bun.randomUUIDv7(), text: text.trim() ? text : "" };
    return this.#store(message, files, pageSizes);
  }

  /**
   * Send the last turn's message again in a new turn, keeping the earlier attempt.
   * The same key or a second request for the same turn gets the first answer without
   * starting another turn. Otherwise return null unless the last reply ended early
   * and no other turn is running or waiting.
   */
  async retry(turnId: string, key: string): Promise<SentMessage | null> {
    KeySchema.parse(key);
    this.#keepWarm.touch();
    const known = this.#sent.get(key) ?? this.#sentEarlier(key) ?? this.#retried(turnId);
    if (known) return known;
    const message = retryMessage(this.parts.file.transcript.turns, turnId);
    const another = this.#hasWaiting() || (this.#turn !== null && this.#turn.id !== turnId);
    if (message === null || another) return null;
    // Retry reuses the original turn's saved files.
    const { text } = message;
    const sent = this.#store({ key, turnId: Bun.randomUUIDv7(), text, retryOf: turnId });
    this.#retries.set(turnId, sent);
    sent.catch(() => this.#retries.delete(turnId));
    return sent;
  }

  #retried(turnId: string): Promise<SentMessage> | undefined {
    const running = this.#retries.get(turnId);
    if (running) return running;
    const retry = this.parts.file.transcript.turns.find(({ record }) => record.retryOf === turnId);
    const answer = this.#state.sent.find((sent) => sent.turnId === retry?.record.id);
    return answer && (this.#sent.get(answer.key) ?? this.#sentEarlier(answer.key));
  }

  /** Reserve a place in the queue so a slow upload lookup can't reorder messages. */
  #store(
    message: StoredMessage,
    uploads?: readonly string[],
    pageSizes: PageSizes = [],
  ): Promise<SentMessage> {
    const { key } = message;
    const answer = { key, turnId: message.turnId, queued: this.#queued > 0 };
    const stored = this.#updateState(async (state) => {
      // The first message removes the upload when it runs, so the next one can't save it.
      const taken = new Set(state.queue.flatMap((each) => (each.files ?? []).map(({ id }) => id)));
      const gone = (uploads ?? []).filter((id) => taken.has(id));
      if (gone.length > 0) throw notFound(gone);
      const found = uploads && (await this.options.uploads.find(uploads));
      const files = found?.map((file) => withPageSize(file, pageSizes));
      return {
        ...state,
        sent: [...state.sent, answer].slice(-sentKeys),
        queue: [...state.queue, files ? { ...message, files } : message],
      };
    });
    this.#storing += 1;
    const ended = this.#enqueue(
      message.turnId,
      stored.finally(() => (this.#storing -= 1)),
    );
    const sent = stored.then(() => {
      if (answer.queued && message.retryOf === undefined && !this.#startsNext(key)) {
        this.#publishHead();
      }
      return { ...answer, ended };
    });
    this.#remember(key, sent);
    // A message that wasn't stored isn't sent: the device sends it again.
    sent.catch(() => this.#sent.delete(key));
    return sent;
  }

  /** Keeps the answer to `key`, and as many keys as the thread state keeps. */
  #remember(key: string, sent: Promise<SentMessage>): void {
    this.#sent.set(key, sent);
    const oldest = this.#sent.keys().next().value;
    if (this.#sent.size > sentKeys && oldest !== undefined) this.#sent.delete(oldest);
  }

  #enqueue(turnId: string, stored: Promise<unknown>): Promise<TurnRecord> {
    const end = Promise.withResolvers<TurnRecord>();
    // A restored message may have no sender waiting for the result.
    end.promise.catch(() => undefined);
    this.#ends.set(turnId, end);
    stored.catch((error: unknown) => {
      this.#ends.delete(turnId);
      end.reject(error);
    });
    this.#addTurn(stored);
    return end.promise;
  }

  /**
   * Each step takes the first unclaimed message in the stored queue. A take-back can leave
   * the step with a different message or nothing to run.
   */
  #addTurn(stored: Promise<unknown>): void {
    void this.#append(async () => {
      await stored.catch(() => undefined);
      const message = this.#state.queue.find(({ turnId }) => !this.#taken.has(turnId));
      if (!message) return;
      this.#taken.add(message.turnId);
      const end = this.#ends.get(message.turnId);
      this.#ends.delete(message.turnId);
      try {
        const record = await this.#run(message);
        end?.resolve(record);
      } catch (error) {
        end?.reject(error);
      } finally {
        this.#turn = null;
        this.#release(message.turnId);
      }
    });
  }

  /**
   * Puts `work` at the end of the queue. Uncounted work, such as starting the agent, doesn't make
   * a message sent meanwhile wait in the queue.
   */
  #append<T>(work: () => Promise<T>, { counted = true } = {}): Promise<T> {
    if (counted) this.#queued += 1;
    const done = this.#queue.then(work).finally(() => {
      if (!counted) return;
      this.#queued -= 1;
      // The last turn's end touched the chat while it still counted: look again once it doesn't.
      if (this.#queued === 0) this.#keepWarm.check();
    });
    this.#queue = done.catch(() => undefined);
    return done;
  }

  /**
   * Starts the chat's agent again and picks up its session, as opening the chat does. Only a chat
   * whose agent has a session to pick up starts it. Does nothing while the queue holds a turn,
   * which starts the agent itself.
   */
  wake(): void {
    this.#keepWarm.touch();
    if (this.#queued > 0 || this.#connection) return;
    if (!this.#state.sessions.some(({ agent }) => agent === this.#state.next.agent)) return;
    this.#reconnect();
  }

  /** Picks up the chat's session again behind what the queue holds, unless it has one. */
  #reconnect(): void {
    if (this.#closed) return;
    void this.#append(
      async () => {
        if (this.#connection || this.#closed) return;
        const agentId = this.#state.next.agent;
        const agent = this.options.agent(agentId);
        if (agent) await this.#connect(agentId, agent);
      },
      { counted: false },
    ).catch(() => undefined);
  }

  /**
   * The answer to a key sent before the chat opened, or undefined when it's new. Its turn ended,
   * or ends behind what the queue holds now.
   */
  #sentEarlier(key: string): Promise<SentMessage> | undefined {
    const answer = this.#state.sent.find((sent) => sent.key === key);
    if (!answer) return undefined;
    const ended = this.#queue.then(() => {
      const turn = this.parts.file.transcript.turns.find(
        ({ record }) => record.id === answer.turnId,
      );
      if (!turn) throw new Error(`The chat has no turn ${answer.turnId}.`);
      return { ...turn.record, checkpointBefore: null, checkpointAfter: null, agentFiles: [] };
    });
    ended.catch(() => undefined);
    const sent = Promise.resolve({ ...answer, ended });
    this.#remember(key, sent);
    return sent;
  }

  /**
   * Queues again the messages a stopped engine stored but never started, with their first turn
   * IDs. A message whose turn is in the transcript already started, and leaves the queue.
   */
  async restoreQueue(): Promise<void> {
    const started = new Set(this.parts.file.transcript.turns.map(({ record }) => record.id));
    const waiting = this.#state.queue.filter(({ turnId }) => !started.has(turnId));
    if (waiting.length < this.#state.queue.length) {
      await this.#updateState((state) => ({ ...state, queue: waiting }));
    }
    for (const message of waiting) {
      const answer = this.#state.sent.find(({ key }) => key === message.key) ?? {
        key: message.key,
        turnId: message.turnId,
        queued: true,
      };
      const ended = this.#enqueue(message.turnId, Promise.resolve());
      const sent = Promise.resolve({ ...answer, ended });
      this.#remember(message.key, sent);
      if (message.retryOf !== undefined) this.#retries.set(message.retryOf, sent);
    }
  }

  waiting(): WaitingMessage[] {
    // A turn in the transcript already started, even if saving its removal from the queue failed.
    const started = new Set(this.parts.file.transcript.turns.map(({ record }) => record.id));
    const queue = this.#state.queue.filter(({ turnId }) => !started.has(turnId));
    return waitingMessages({ queue, sent: this.#state.sent });
  }

  /** The chat keeps up to `sentKeys` recent keys. Taking a message back removes its key. */
  wasSent(key: string): boolean {
    return this.#state.sent.some((sent) => sent.key === key);
  }

  async readWaiting(key: string): Promise<WaitingMessageAnswer | null> {
    await this.#stateWrites;
    const message = this.#waitingMessage(key);
    return message ? contentOf(message) : null;
  }

  /**
   * Removes a waiting message and returns its text and uploads. Repeated calls return the same
   * answer while it's in memory. Returns null for keys missing from both the queue and the cache.
   */
  async takeBack(key: string): Promise<WaitingMessageAnswer | null> {
    this.#keepWarm.touch();
    await this.#stateWrites;
    const known = this.#takenBack.get(key);
    if (known) return known;
    const message = this.#waitingMessage(key);
    if (!message) return null;
    const content = this.#removeWaiting(message);
    this.#takenBack.set(key, content);
    const oldest = this.#takenBack.keys().next().value;
    if (this.#takenBack.size > takenBackMessages && oldest !== undefined) {
      this.#takenBack.delete(oldest);
    }
    content.catch(() => this.#takenBack.delete(key));
    return content;
  }

  /**
   * Moves the message to the front. If the reply named by `running` has ended, a newer reply
   * keeps running. A page with no reply ID passes null, which stops only a reply that's still
   * starting and that no page shows yet.
   * Only the first request for a reply chooses the next message, even on a double-click.
   * Returns `{ turnId: null }` if the message already started or null if it's gone.
   */
  async sendNow(key: string, running: string | null): Promise<StopAnswer | null> {
    this.#keepWarm.touch();
    await this.#stateWrites;
    const message = this.#waitingMessage(key);
    if (!message) return this.wasSent(key) ? { turnId: null } : null;
    const reply = running ?? this.#unseenReply();
    const before = this.#sentNow;
    if (reply !== null) {
      // Undo send removes the message from `sent`, so another message can go next.
      const claimed = before?.reply === reply && before.key !== key && this.wasSent(before.key);
      if (claimed) return { turnId: null };
      this.#sentNow = { reply, key };
    }
    try {
      // Save the order first, so a restart after the stop still runs this message next.
      await this.#updateState((state) => ({
        ...state,
        queue: movedFirst(state, message.turnId, this.#taken),
      }));
    } catch (error) {
      this.#sentNow = before;
      throw error;
    }
    this.#publishHead();
    // Undo send may have removed the message during the write.
    if (reply === null || !this.#waitingMessage(key)) return { turnId: null };
    if (this.#turn?.id === reply) {
      if (this.#turn.stopped) return { turnId: null };
      this.stop();
      return { turnId: reply };
    }
    if (running !== null || this.#unseenReply() !== reply) return { turnId: null };
    this.#stopAtStart = reply;
    return { turnId: reply };
  }

  /** The reply ID for a message that starts at once, until the engine announces the turn. */
  #unseenReply(): string | null {
    const turn = this.#turn;
    if (turn) return turn.unseen ? turn.id : null;
    const { queue, sent } = this.#state;
    const next = queue.find(({ turnId }) => !this.#taken.has(turnId));
    return next && startsAtOnce(next, sent) ? next.turnId : null;
  }

  /** Return the content only after saving the updated queue. */
  async #removeWaiting(message: StoredMessage): Promise<WaitingMessageAnswer> {
    const { key, turnId, files } = message;
    this.#taken.add(turnId);
    // Once the message leaves the queue, cleanup can delete its uploads. Keep them for another 7 days.
    // Look for each on its own, so a missing one doesn't stop the rest.
    await Promise.all(
      (files ?? []).map(({ id }) => this.options.uploads.find([id]).catch(() => undefined)),
    );
    try {
      await this.#updateState((state) => ({
        ...state,
        sent: state.sent.filter((sent) => sent.key !== key),
        queue: state.queue.filter((queued) => queued.turnId !== turnId),
      }));
    } catch (error) {
      // A step may have skipped this message while the write was pending. Give it another chance to run.
      this.#taken.delete(turnId);
      this.#addTurn(Promise.resolve());
      throw error;
    }
    this.#sent.delete(key);
    this.#release(turnId);
    this.#ends.get(turnId)?.reject(new Error("The message was taken back."));
    this.#ends.delete(turnId);
    this.#publishHead();
    return contentOf(message);
  }

  /** Keep the claim until the message leaves the stored queue so it cannot be claimed twice. */
  #release(turnId: string): void {
    if (this.#state.queue.every((queued) => queued.turnId !== turnId)) this.#taken.delete(turnId);
  }

  #waitingMessage(key: string): StoredMessage | undefined {
    return this.#state.queue.find(
      (message) =>
        message.key === key && message.retryOf === undefined && !this.#taken.has(message.turnId),
    );
  }

  /**
   * The previous reply can still count toward `#queued` after it ends. If nothing is ahead
   * of this message, announcing it as waiting would briefly show “Waiting” on every device.
   */
  #startsNext(key: string): boolean {
    const next = this.#state.queue[0];
    const working = this.#headState === "running" || this.#headState === "waiting";
    return this.#headState !== null && !working && (next === undefined || next.key === key);
  }

  #hasWaiting(): boolean {
    return this.#storing > 0 || this.#state.queue.some(({ turnId }) => !this.#taken.has(turnId));
  }

  /** Answers a request the running turn waits on. */
  answer(requestId: string, answer: RequestAnswer): void {
    this.#keepWarm.touch();
    const prompted = this.#turn?.prompted;
    if (!prompted) throw new Error(`There's no open request ${requestId}.`);
    prompted.timeline.answer(requestId, answer, prompted.agent.answers);
  }

  /**
   * Stops the running turn, keeping what arrived. The agent is asked to cancel it, and its open
   * requests are answered "cancelled". An agent that doesn't end the turn within the stop wait is
   * stopped. A turn that hasn't sent its prompt yet ends without sending it. Does nothing when no
   * turn runs.
   */
  stop(): void {
    this.#keepWarm.touch();
    const turn = this.#turn;
    if (!turn || turn.stopped) return;
    turn.stopped = true;
    if (turn.prompted) this.#cancel(turn, turn.prompted.connection);
  }

  /** What the chat is doing now. The index can be behind when a save failed. */
  get state(): ThreadState {
    const last = this.parts.file.transcript.turns.at(-1);
    return this.#headState ?? stateOf(last?.record.status ?? null);
  }

  /** The agent and settings selected for the next turn. */
  get next(): AgentChoice {
    return this.#state.next;
  }

  /** Without a live session, use this agent's last recorded model in the chat. */
  get model(): string | null {
    const { agent } = this.#state.next;
    if (this.#connection?.agentId === agent) return this.#connection.choice.model;
    const turns = this.parts.file.transcript.turns;
    return turns.findLast(({ record }) => record.agent === agent)?.record.model ?? null;
  }

  /** Publishes the new settings immediately without changing a turn in progress. */
  async choose(choice: Pick<AgentChoice, "model" | "effort">): Promise<void> {
    this.#keepWarm.touch();
    await this.#changeNext(choice);
  }

  /** Returns null if the selected agent has no active session or reports no modes. */
  get modes(): SessionModes | null {
    const connection = this.#connection;
    return connection?.agentId === this.#state.next.agent ? connection.modes : null;
  }

  /**
   * Apply the mode even during a turn. If the agent refuses, leave the saved mode unchanged.
   * The caller must check approval first. Setting `risky` records approval for the whole chat.
   */
  chooseMode(mode: string, { risky = false } = {}): Promise<void> {
    this.#keepWarm.touch();
    return this.#inTurn(async () => {
      const connection = this.#connection;
      const live = connection?.agentId === this.#state.next.agent ? connection : null;
      const before = live?.choice.mode ?? null;
      await live?.setMode(mode);
      try {
        await this.#changeNext({ mode }, { allowRisky: risky });
      } catch (error) {
        // Try to restore the previous mode without hiding the save error.
        if (before !== null) await live?.setMode(before).catch(() => undefined);
        throw error;
      }
    });
  }

  /** Whether this chat already has approval for risky modes. */
  get riskyModesAllowed(): boolean {
    return this.#state.riskyModesAllowed;
  }

  async #changeNext(
    choice: Partial<Omit<AgentChoice, "agent">>,
    { allowRisky = false } = {},
  ): Promise<void> {
    await this.#updateState((state) => ({
      ...state,
      next: { ...state.next, ...choice },
      riskyModesAllowed: state.riskyModesAllowed || allowRisky,
    }));
    const head = this.events.since().findLast((event) => event.type === "thread")?.head;
    const last = this.parts.file.transcript.turns.at(-1);
    this.#publishHead(head?.state ?? stateOf(last?.record.status ?? null));
  }

  /** What the chat's agent last said still runs apart from a turn. Empty when it isn't running. */
  get background(): BackgroundWork[] {
    return this.#connection?.background ?? [];
  }

  /**
   * Ends the turn a stopped engine left open as interrupted, keeping what arrived: the transcript's
   * rows and the rows `saved` holds after them. While the agent's own program still works on the
   * turn with its adapter gone, the turn stays running, and the chat's next messages wait behind
   * it. In version 2, the session is resumed first, and a turn that got nothing back sends its
   * message again with the same key, which the agent inserts only if it never had it. Resolves
   * once the turn has ended, or once that wait or resume has started.
   */
  async recover(saved: readonly ChatsEvent[], savedAt: Date | null): Promise<void> {
    const turn = this.parts.file.transcript.turns.at(-1);
    if (!isOpenTurn(turn)) return;
    const agent = this.options.agent(turn.record.agent);
    const session = this.#state.sessions.find(({ agent }) => agent === turn.record.agent);
    const orphan = agent?.orphan && session ? agent.orphan.bind(agent, session.sessionId) : null;
    const key = this.#state.sent.find(({ turnId }) => turnId === turn.record.id)?.key;
    const interrupt = (endedAt: string) => this.#interrupt(turn, saved, false, endedAt);
    const stopped = stoppedAt(turn.record.startedAt, savedAt);
    // Version 1 never sends a prompt again by itself: it can't know whether the first one arrived.
    const end =
      agent && key && session?.protocolVersion === 2
        ? (endedAt: string) => this.#resume(turn, saved, agent, key, endedAt)
        : interrupt;
    if (orphan && (await this.#orphaned(orphan))) {
      this.#index();
      this.#publishHead("running");
      const waited = this.#waitForOrphan(orphan);
      void this.#append(() => waited.then((closed) => (closed ? null : end(now())))).catch(
        () => undefined,
      );
      return;
    }
    if (end === interrupt) {
      await interrupt(stopped);
      return;
    }
    this.#index();
    this.#publishHead("running");
    void this.#append(() => end(stopped)).catch(() => undefined);
  }

  /** Ends the open `turn` as interrupted with what arrived. `prompted` says the agent had it. */
  #interrupt(
    turn: TranscriptTurn,
    saved: readonly ChatsEvent[],
    prompted: boolean,
    endedAt: string,
  ): Promise<TurnRecord> {
    const list = newerList(turn, saved);
    if (list) this.parts.file.plan(turn.record.id, list);
    return this.#end(
      { ...turn.record, checkpointBefore: null, checkpointAfter: null, agentFiles: [] },
      "interrupted",
      null,
      null,
      arrivedRows(turn, saved),
      prompted,
      "server-restarted",
      endedAt,
    );
  }

  /**
   * Version 2's recovery of the open `turn`: resumes the agent's session with its whole history,
   * waiting for `replay_complete`. A turn that got something back was in the agent's hands, and
   * ends interrupted. One that got nothing sends its message again with the same key. The agent
   * answers a key it knows with the first message's ID and runs nothing, so the turn ends
   * interrupted; otherwise the message is new to it, and the turn runs now. The key stops a double
   * send; it doesn't bring back a reply that was lost.
   */
  async #resume(
    turn: TranscriptTurn,
    saved: readonly ChatsEvent[],
    agent: EngineAgent,
    key: string,
    endedAt: string,
  ): Promise<TurnRecord> {
    const running: RunningTurn = {
      id: turn.record.id,
      stopped: false,
      unseen: false,
      prompted: null,
    };
    this.#turn = running;
    try {
      let connection: AgentConnection;
      try {
        connection = await this.#connect(turn.record.agent, agent, { replay: true });
        await this.#apply(connection, agent);
      } catch {
        return await this.#interrupt(turn, saved, false, endedAt);
      }
      const turns = this.parts.file.transcript.turns;
      const message = messageOf(turns, turn);
      // The hand-off's event line is Chats' own: it doesn't say the agent got the message. It
      // names the agent as the turn's heading does, which an older name may have written.
      const handOff = (row: TranscriptRow) => isHandOffRow(row, turn.agentName);
      const written = turn.rows.filter(({ kind }) => kind !== "message");
      const later = arrivedRows(turn, saved);
      const arrived = [...written, ...later].some((row) => !handOff(row));
      const links = message && allSaved(message) ? await this.#links(message.files) : null;
      if (!connection.replayed || message === null || links === null || arrived) {
        return await this.#interrupt(turn, saved, arrived && connection.how !== "new", endedAt);
      }
      // A turn that handed off sends the linked transcript again, though its session is resumed
      // now. That's decided from the saved session, not the event line, which a stop may have
      // kept from the transcript and the events log.
      const session = this.#state.sessions.find(({ agent }) => agent === connection.agentId);
      const handedOff = this.#handsOff(turn.record.id, "new", session)
        ? { written: written.some(handOff), agentName: turn.agentName }
        : null;
      return await this.#prompt(
        running,
        { ...turn.record, checkpointBefore: null, checkpointAfter: null, agentFiles: [] },
        { agent, connection, checkpoints: null },
        { text: message.text, links },
        key,
        handedOff,
        endedAt,
      );
    } finally {
      this.#turn = null;
    }
  }

  /** Whether the agent's own program still runs. A failed look counts as gone. */
  async #orphaned(find: () => Promise<number | null>): Promise<boolean> {
    try {
      return (await find()) !== null;
    } catch {
      return false;
    }
  }

  /** Looks again until the orphaned agent is gone. Resolves true when the chat closed first. */
  async #waitForOrphan(find: () => Promise<number | null>): Promise<boolean> {
    const signal = this.#closing.signal;
    while (!signal.aborted && (await this.#orphaned(find))) {
      // A close ends the wait early, which rejects it.
      await sleep(this.options.orphanCheckMs ?? orphanCheckMs, undefined, { signal }).catch(
        () => {},
      );
    }
    return signal.aborted;
  }

  /**
   * Waits for the queue to empty, then stops the chat's agent. A wait for an orphaned agent with no
   * message behind it ends at once, and its turn stays open for the next start.
   */
  async close(): Promise<void> {
    this.#closed = true;
    if (!this.#hasWaiting()) this.#closing.abort();
    await this.#queue;
    this.#keepWarm.stop();
    await this.#connection?.close();
    this.#connection = null;
    await this.#backgroundWrites;
  }

  /** Links to the message's files, or null when its Nest can't be found. */
  async #links(files: readonly MessageFile[] = []): Promise<PromptPart[] | null> {
    if (files.length === 0) return [];
    try {
      return fileLinks(await this.options.host.nestFolder(this.parts.nestId), files);
    } catch {
      return null;
    }
  }

  async #withImages(links: PromptPart[]): Promise<PromptPart[]> {
    try {
      return await withImages(await this.options.host.nestFolder(this.parts.nestId), links);
    } catch {
      return links;
    }
  }

  /** Copies the message's uploads into the chat's `attachments/` folder. */
  async #saveFiles({ turnId, files = [] }: StoredMessage): Promise<MessageFile[]> {
    const folder = path.posix.join(path.posix.dirname(this.parts.file.path), "attachments");
    const saved = await saveFiles(this.options, this.parts.nestId, folder, files);
    const count = saved.filter((file) => file.path === null).length;
    if (count > 0) {
      this.options.log({
        event: "chats.engine.files_not_saved",
        thread: this.id,
        turn: turnId,
        count,
      });
    }
    return saved;
  }

  async #run(message: StoredMessage): Promise<TurnRecord> {
    const { turnId, text, key, retryOf } = message;
    // Only a chat that closed while an orphaned agent held its last turn gets here with it open.
    if (isOpenTurn(this.parts.file.transcript.turns.at(-1))) {
      throw new Error("The chat's last turn hasn't ended.");
    }
    const stopped = this.#stopAtStart === turnId;
    const unseen = startsAtOnce(message, this.#state.sent);
    const running: RunningTurn = { id: turnId, stopped, unseen, prompted: null };
    this.#stopAtStart = null;
    this.#turn = running;
    const agentId = this.#state.next.agent;
    const agent = this.options.agent(agentId);
    // A retry reuses the original message's file links.
    if (retryOf !== undefined) await this.followFiles();
    const transcript = this.parts.file.transcript;
    let record: TurnRecord = {
      id: turnId,
      parent: transcript.turns.at(-1)?.record.id ?? null,
      agent: agentId,
      adapterVersion: null,
      model: null,
      effort: null,
      mode: null,
      status: "running",
      startedAt: now(),
      endedAt: null,
      stopReason: null,
      context: null,
      cost: null,
      checkpointBefore: null,
      checkpointAfter: null,
      files: [],
      agentFiles: [],
      editOf: null,
      ...(retryOf === undefined ? {} : { retryOf }),
    };

    // Checkpoints always exclude the Nest's chats folder, including attachments.
    const files =
      retryOf === undefined
        ? await this.#saveFiles(message)
        : (messageOf(
            transcript.turns,
            transcript.turns.find(({ record }) => record.id === retryOf),
          )?.files ?? []);

    // Steps 2 to 4. A failure here still keeps the message: the turn ends as failed, with why.
    let checkpoints: FolderCheckpoints | null = null;
    let connection: AgentConnection | null = null;
    let notStarted: string | null = null;
    let starting = false;
    let links: PromptPart[] | null = null;
    try {
      if (!agent) throw new Error("Agent not found.");
      if (!allSaved({ text, files })) throw new Error("File not saved.");
      links = await this.#links(files);
      if (!links) throw new Error("File not found.");
      checkpoints = await openFolderCheckpoints(this.options.host.stateFolder, {
        path: this.#state.folder,
        itemId: this.parts.folderItemId,
      });
      record.checkpointBefore = (await checkpoints.take(this.id)).id;
      starting = true;
      connection = await this.#connect(agentId, agent);
      await this.#apply(connection, agent);
      record = {
        ...record,
        adapterVersion: label(connection.driver.agent?.version),
        ...connection.choice,
      };
      const { model, effort } = record;
      this.#keep(
        saveRecentChoice(this.options.host.stateFolder, { agent: agentId, model, effort }),
      );
    } catch (error) {
      this.options.log({ event: "chats.engine.turn_not_started", thread: this.id, turn: turnId });
      connection = null;
      if (agent && starting) notStarted = startFailure(agent, error);
      else notStarted = error instanceof Error ? error.message : null;
    }

    // Step 5.
    const agentName = agent?.name ?? agentId;
    await this.#written(
      turnId,
      this.parts.file.begin({
        record: indexedTurn(record),
        agentName,
        message: retryOf === undefined ? text : null,
        files: retryOf === undefined ? files : [],
      }),
    );
    // The transcript holds the message now. A failed write leaves it queued too, and a restart
    // finds its turn in the transcript and drops it then.
    const left = await this.#updateState((state) => ({
      ...state,
      queue: state.queue.filter((queued) => queued.turnId !== turnId),
    })).then(
      () => true,
      () => false,
    );
    // Keep uploads until the saved queue no longer includes the message. It may run again after a restart.
    const inNest = (message.files ?? []).filter((_, at) => files[at]?.path != null);
    if (left && inNest.length > 0) await this.options.uploads.remove(inNest.map(({ id }) => id));
    await this.#saved(turnId, "index", async () => this.#index());
    running.unseen = false;
    this.events.publish({ type: "turn", turn: record });
    if (retryOf === undefined) {
      this.events.publish({
        type: "item",
        item: {
          id: rowId(turnId, 0),
          turnId,
          kind: "message",
          text,
          ...(files.length > 0 && { files }),
          sentAt: record.startedAt,
        },
      });
    }
    this.#publishHead("running");
    if (!agent || !connection || !links) {
      const timeline = new TurnTimeline(
        turnId,
        this.events,
        this.#places,
        this.parts.file,
        this.options.log,
        () => {},
        retryOf === undefined ? 1 : 0,
      );
      if (notStarted) timeline.notice("error", notStarted);
      return this.#end(record, "failed", null, null, timeline.finish(), false);
    }
    return this.#prompt(running, record, { agent, connection, checkpoints }, { text, links }, key);
  }

  /**
   * Steps 6 to 8 of the `running` turn: the prompt with its events and requests, then the end.
   * Version 2 sends the message's `key` with it. `handedOff` is set when a restart sends a turn
   * that handed off again; `written` says the transcript has its event line already, and
   * `agentName` is the turn's heading, which its event line names, though the agent has a newer
   * name now. If the agent recognizes the key, the reply ends at `stoppedAt` because the
   * agent already received the message before the restart.
   */
  async #prompt(
    running: RunningTurn,
    started: TurnRecord,
    {
      agent,
      connection,
      checkpoints,
    }: { agent: EngineAgent; connection: AgentConnection; checkpoints: FolderCheckpoints | null },
    message: PromptMessage,
    key: string,
    handedOff: { written: boolean; agentName: string } | null = null,
    stoppedAt?: string,
  ): Promise<TurnRecord> {
    const turnId = running.id;
    let record = started;
    // Steps 6 and 7.
    const timeline = new TurnTimeline(
      turnId,
      this.events,
      this.#places,
      this.parts.file,
      this.options.log,
      (waiting) => {
        record = { ...record, status: waiting ? "waiting" : "running" };
        this.events.publish({ type: "turn", turn: record });
        this.#publishHead(waiting ? "waiting" : "running");
      },
      record.retryOf === undefined ? 1 : 0,
    );
    const handOff = await this.#handOff(turnId, connection, message.text, handedOff !== null);
    const files = connection.driver.takesImages
      ? await this.#withImages(message.links)
      : message.links;
    // A turn stopped before this point ends without its prompt.
    let status: TurnStatus = "stopped";
    let stopReason: string | null = null;
    let restarted = false;
    let endedAt: string | undefined;
    const prompted = !running.stopped;
    if (prompted) {
      running.prompted = { timeline, agent, connection };
      const named = handedOff?.agentName ?? agent.name;
      if (handedOff?.written) timeline.event(handOffEvent(named), true);
      else if (handOff) timeline.event(handOffEvent(named));
      connection.handlers = {
        onEvent: (event) => timeline.onEvent(event),
        onPermission: (request, signal) =>
          timeline.onPermission(request, signal, agent, (step) => this.#allowedByRule(step)),
      };
      try {
        const text: PromptPart[] = message.text ? [{ type: "text", text: message.text }] : [];
        const prompt = [...(handOff ?? text), ...files];
        const end = await connection.driver.prompt(connection.sessionId, prompt, key);
        status = endStatus(end);
        if (end.outcome === "ended") stopReason = end.stopReason;
        if (end.outcome === "known") {
          restarted = true;
          endedAt = stoppedAt;
        }
        if (end.outcome === "failed") {
          const lost = agent.sessionAfterError?.(end.message) ?? null;
          if (lost !== null) await this.#dropConnection(connection);
          // The chat already explains interruptions. Keep error text out of the log in either case.
          const message = lost === null ? end.message : lost.reason;
          if (message === null) status = running.stopped ? "stopped" : "interrupted";
          else timeline.notice("error", failureReason(agent, { code: end.code, message }));
          this.options.log({
            event: "chats.engine.turn_failed",
            thread: this.id,
            turn: turnId,
            agent: record.agent,
            code: end.code,
          });
        }
      } catch {
        // A lost connection can mean the agent crashed or Stop closed the session or process.
        status = running.stopped ? "stopped" : "interrupted";
        await this.#dropConnection(connection);
      } finally {
        clearTimeout(running.stopTimer);
        connection.handlers = null;
        running.prompted = null;
      }
    }

    // Step 8.
    record = {
      ...record,
      context: timeline.context,
      cost: timeline.cost,
      agentFiles: timeline.agentFiles,
    };
    const rows = timeline.finish();
    await timeline.saved();
    // When the system stops the agent with Chats, the agent quits or, like Claude Code's adapter,
    // ends the reply as cancelled. That can arrive before Chats' own stop signal, so wait for it.
    const { stopping } = this.parts;
    const cancelled = stopReason === "cancelled";
    if ((cancelled || status === "interrupted") && !running.stopped && !restarted) {
      await sleep(stopSignalMs, undefined, { signal: stopping }).catch(() => undefined);
      if (cancelled && !running.stopped && stopping.aborted) status = "interrupted";
    }
    const interruption = restarted || stopping.aborted ? "server-restarted" : "agent-stopped";
    return this.#end(
      record,
      status,
      stopReason,
      checkpoints,
      rows,
      prompted,
      status === "interrupted" ? interruption : undefined,
      endedAt,
    );
  }

  /** Let the next turn reconnect without shutting down a process other chats share. */
  async #dropConnection(connection: AgentConnection): Promise<void> {
    if (connection.process.shared) connection.leave();
    else await connection.close();
    if (this.#connection === connection) this.#connection = null;
  }

  /**
   * The hand-off's prompt for `message`, or null when the turn needs none: a session new to a chat
   * with earlier turns gets the transcript linked first. When the transcript can't be
   * found, the message goes alone. `again` sends it for a turn that handed off before a restart.
   */
  async #handOff(
    turnId: string,
    connection: AgentConnection,
    message: string,
    again = false,
  ): Promise<PromptPart[] | null> {
    const session = this.#state.sessions.find(({ agent }) => agent === connection.agentId);
    if (!again && !this.#handsOff(turnId, connection.how, session)) return null;
    try {
      return handOffPrompt(message, await this.#transcript());
    } catch {
      this.options.log({ event: "chats.engine.hand_off_not_sent", thread: this.id, turn: turnId });
      return null;
    }
  }

  #handsOff(
    turnId: string,
    how: AgentConnection["how"],
    session: AgentSessionState | undefined,
  ): boolean {
    const turns = this.parts.file.transcript.turns;
    const unanswered = nothingToHandOff(turns, turnId);
    return handsOff(
      turns.filter(({ record }) => !unanswered.has(record.id)),
      turnId,
      how,
      session,
    );
  }

  /** The transcript's full path, from its Nest's folder. A failed look is tried again next time. */
  #transcript(): Promise<string> {
    if (!this.#transcriptPath) {
      const found = this.options.host
        .nestFolder(this.parts.nestId)
        .then((nest) => path.join(nest, ...this.parts.file.path.split("/")));
      found.catch(() => {
        if (this.#transcriptPath === found) this.#transcriptPath = null;
      });
      this.#transcriptPath = found;
    }
    return this.#transcriptPath;
  }

  /**
   * Whether a rule answers `step` "allow once" without the dock: an edit inside the chat's folder
   * that touches no sensitive file, or a read of the transcript's folder.
   */
  async #allowedByRule(step: AgentStep): Promise<boolean> {
    return (await editsOnlyInside(step, this.#state.folder)) || this.#readsTranscriptFolder(step);
  }

  /**
   * Whether `step` only reads files in the transcript's folder, which counts as a "Read only"
   * folder of the chat: Chats allows those reads without the dock.
   */
  async #readsTranscriptFolder(step: AgentStep): Promise<boolean> {
    try {
      return await readsOnlyInside(step, path.dirname(await this.#transcript()));
    } catch {
      return false;
    }
  }

  /**
   * Asks the agent to cancel the turn. If the turn doesn't end in time, a shared process that can
   * close a session closes this chat's and picks it up again, and keeps running for its other
   * chats; any other process stops.
   */
  #cancel(turn: RunningTurn, connection: AgentConnection): void {
    // A connection that already closed fails the prompt by itself.
    connection.driver.cancel(connection.sessionId).catch(() => {});
    const wait = this.options.stopWaitMs ?? stopWaitMs;
    turn.stopTimer = setTimeout(() => {
      const recover = connection.process.shared && connection.driver.sessions.close;
      this.options.log({
        event: recover ? "chats.engine.stuck_session_closed" : "chats.engine.stuck_agent_stopped",
        thread: this.id,
        turn: turn.id,
      });
      if (recover) void this.#closeStuck(connection, wait);
      else void connection.close();
    }, wait);
  }

  /**
   * Closes the session of a turn the agent didn't stop, which ends the turn, then picks the
   * session up again behind it.
   */
  async #closeStuck(connection: AgentConnection, wait: number): Promise<void> {
    if (this.#connection === connection) this.#connection = null;
    await connection.closeSession(wait);
    this.#reconnect();
  }

  /**
   * The chat's process closed. A shared one that crashed or restarted gives each chat in use its
   * session back at once, on one new process; the others pick theirs up when next used.
   */
  #dropped(connection: AgentConnection): void {
    if (this.#connection === connection) this.#connection = null;
    void connection.close();
    if (connection.process.shared && connection.process.resumesChats && !this.#keepWarm.idle) {
      this.#reconnect();
    }
  }

  /** The agent may have set this mode itself, or the chat may predate approvals. */
  #unapproved(agent: EngineAgent): boolean {
    const { mode } = this.#state.next;
    return mode !== null && agent.riskyModes.includes(mode) && !this.#state.riskyModesAllowed;
  }

  /** Use the start mode if the saved mode is missing or still needs approval. */
  #choice(agent: EngineAgent): SessionChoice {
    const { model, effort, mode } = this.#state.next;
    const chosen = this.#unapproved(agent) ? null : mode;
    return { model, effort, mode: chosen ?? agent.startMode ?? null };
  }

  /** Applies the chat's settings before sending the prompt. */
  async #apply(connection: AgentConnection, agent: EngineAgent): Promise<void> {
    const known = await readAgentOptions(this.options.host.stateFolder, connection.agentId);
    await this.#inTurn(async () => {
      await connection.apply(this.#choice(agent), known);
      if (this.#unapproved(agent)) {
        // Without a known start mode, keep the live mode and its saved value in sync.
        const start = agent.startMode ?? known?.mode ?? null;
        if (start === null && connection.choice.mode === this.#state.next.mode) return;
        if (start !== null && connection.modes !== null) await connection.setMode(start);
        return this.#changeNext({ mode: null });
      }
      const { mode } = this.#choice(agent);
      if (mode === null || connection.modes === null) return;
      if (connection.offersMode(mode)) return connection.setMode(mode);
      // Switching models can remove the chosen mode. Fall back to the start mode so the
      // turn can continue, and clear the saved choice on every open screen.
      if (this.#state.next.mode === null) throw new Error("The agent has no such start mode.");
      if (agent.startMode !== undefined) await connection.setMode(agent.startMode);
      await this.#changeNext({ mode: null });
    });
  }

  /**
   * Apply settings in order so starting a turn can't overwrite a newer mode choice.
   */
  #inTurn(change: () => Promise<void>): Promise<void> {
    const done = this.#settingsChanges.then(change);
    this.#settingsChanges = done.catch(() => undefined);
    return done;
  }

  /** Tracks the write until it settles so a failed save won't interrupt the turn. */
  #keep(write: Promise<void>): void {
    this.#backgroundWrites = Promise.allSettled([this.#backgroundWrites, write]);
  }

  /**
   * Resume the saved session or open a new one without reapplying an unapproved risky mode.
   * With `replay`, a version 2 agent sends the session's history first.
   */
  async #connect(
    agentId: string,
    agent: EngineAgent,
    { replay = false } = {},
  ): Promise<AgentConnection> {
    const current = this.#connection;
    // A process a planned restart retired takes no more turns: the session moves to the new one.
    if (current?.agentId === agentId && !current.process.retiring) return current;
    await current?.close();
    this.#connection = null;
    const saved = this.#state.sessions.find((session) => session.agent === agentId);
    const process = await this.parts.processes.process(agentId, agent, this.id, this.#state.folder);
    const connection = await AgentConnection.open(
      agentId,
      process,
      this.#state.folder,
      { session: saved, choice: this.#choice(agent), replay },
      {
        idle: () => this.#keepWarm.idle,
        changed: () => this.#keepWarm.check(),
        reported: (offered, own) =>
          this.#keep(saveAgentOptions(this.options.host.stateFolder, agentId, offered, own)),
        modeChanged: (mode) => {
          if (this.#state.next.agent === agentId) this.#keep(this.#changeNext({ mode }));
        },
      },
    );
    // An agent that dies between turns is started again by the next one.
    void process.driver.closed.then(() => this.#dropped(connection));
    // A picked-up session has seen what it saw before; a new one has seen nothing.
    const session = {
      agent: agentId,
      sessionId: connection.sessionId,
      protocolVersion: connection.driver.protocolVersion,
      syncedThrough: connection.how === "new" ? null : (saved?.syncedThrough ?? null),
    };
    await this.#updateState((state) => ({
      ...state,
      sessions: [...state.sessions.filter((saved) => saved.agent !== agentId), session],
    }));
    this.#connection = connection;
    this.#keepWarm.check();
    return connection;
  }

  /** Step 8: the "after" checkpoint, the changed lines, the end marker; then step 9 follows. */
  async #end(
    started: TurnRecord,
    status: TurnStatus,
    stopReason: string | null,
    checkpoints: FolderCheckpoints | null,
    rows: ReturnType<TurnTimeline["finish"]>,
    /** Whether the agent got the prompt, so its session has seen this turn. */
    prompted: boolean,
    interruption?: Interruption,
    /** Recovery supplies the end time because the chat may reopen much later. */
    endedAt?: string,
  ): Promise<TurnRecord> {
    let record = { ...started };
    if (checkpoints && record.checkpointBefore) {
      try {
        const after = (await checkpoints.take(this.id)).id;
        const changes = await checkpoints.changes(record.checkpointBefore, after);
        record = {
          ...record,
          checkpointAfter: after,
          files: changes.slice(0, ChatsLimits.filesPerTurn),
        };
      } catch {
        // The turn still ends; it has no "after" checkpoint and no counted files.
      }
    }
    record = {
      ...record,
      status,
      stopReason: label(stopReason),
      interruption,
      endedAt: endedAt ?? now(),
    };
    await this.#written(record.id, this.parts.file.end(record.id, indexedTurn(record), rows));
    await this.#saved(record.id, "index", async () => this.#index());
    if (prompted) {
      await this.#saved(record.id, "state", () =>
        this.#updateState((state) => ({
          ...state,
          sessions: state.sessions.map((session) =>
            session.agent === record.agent ? { ...session, syncedThrough: record.id } : session,
          ),
        })),
      );
    }
    this.events.publish({ type: "turn", turn: record });
    this.#publishHead(
      status === "failed" ? "failed" : status === "interrupted" ? "interrupted" : "idle",
    );
    // A turn's end counts as use: the keep-warm time starts from it.
    this.#keepWarm.touch();
    await this.events.endTurn();
    return record;
  }

  /**
   * Waits for a transcript write. A failed one is logged and the turn goes on: the transcript file
   * already holds the change, and its next write writes the whole file again.
   */
  async #written(turnId: string, write: Promise<void>): Promise<void> {
    try {
      await write;
    } catch {
      this.options.log({
        event: "chats.engine.transcript_not_written",
        thread: this.id,
        turn: turnId,
      });
    }
  }

  /**
   * Logs a failed save and goes on. The transcript has the turn already, so stopping here would
   * leave the turn open and block the chat's next messages.
   */
  async #saved(turnId: string, what: "index" | "state", save: () => Promise<void>): Promise<void> {
    try {
      await save();
    } catch {
      this.options.log({
        event: "chats.engine.turn_not_saved",
        thread: this.id,
        turn: turnId,
        what,
      });
    }
  }

  #index(): void {
    this.parts.index.indexTranscript(indexedTranscript(this.parts.file.transcript));
  }

  /** Writes the state that `change` makes from the latest one, after every earlier write. */
  #updateState(
    change: (state: ThreadStateFile) => ThreadStateFile | Promise<ThreadStateFile>,
  ): Promise<void> {
    const write = this.#stateWrites.then(async () => {
      const state = await change(this.#state);
      await writeThreadState(this.#places, state);
      this.#state = state;
    });
    this.#stateWrites = write.catch(() => undefined);
    return write;
  }

  #publishHead(changed: ThreadState | null = this.#headState): void {
    const waiting = this.waiting();
    const { lastStatus, ...entry } = listEntry(indexedTranscript(this.parts.file.transcript));
    const state = changed ?? stateOf(lastStatus);
    this.#headState = state;
    this.events.publish({
      type: "thread",
      head: {
        ...entry,
        path: entry.turns > 0 ? this.parts.file.path : null,
        state,
        next: this.#state.next,
        riskyModesAllowed: this.#state.riskyModesAllowed,
        branch: null,
        ...(waiting.length > 0 ? { waiting } : {}),
      },
    });
  }
}

/** Undo send returns the message text and the original upload responses. */
function contentOf({ text, files }: StoredMessage): WaitingMessageAnswer {
  return { text, ...(files && { files }) };
}

/** The turn as the transcript's markers carry it. */
function indexedTurn({
  checkpointBefore: _before,
  checkpointAfter: _after,
  agentFiles: _files,
  ...turn
}: TurnRecord) {
  return turn;
}
