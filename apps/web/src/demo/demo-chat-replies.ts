// The demo's live chats: each message you send gets the one recorded reply, and Stop ends it as the
// recording's stopped reply ended. Nothing is kept past the page's life.
import { canRetry } from "@nido/chats/client";
import type {
  AgentChoice,
  Attachment,
  ChangeThreadBody,
  ChatSearchAnswer,
  ChatsEvent,
  MessageFile,
  NewThreadAnswer,
  SendMessageAnswer,
  SendMessageBody,
  StopAnswer,
  ThreadHead,
  TurnRecord,
  WaitingMessageAnswer,
} from "@nido/chats/contract";
import { rowMatches } from "@nido/chats/client";
import { ChatsLimits } from "@nido/chats/contract";
import { isChatsEvent } from "@nido/chats/contract/guards";
import { replayEvents } from "@nido/chats/testing/replay";
import { demoChatReply, demoChatStarts, demoChatStreams } from "./chats-answers";

/** The recorded reply took two seconds; played this much slower, there's time to stop it. */
const PACE = 3;

type LiveReply = {
  turnId: string;
  /** The turn before it, as the reply started. */
  parent: string | null;
  retryOf?: string;
  /** The reply's turn, once its first turn event played. */
  turn: TurnRecord | null;
  stop(): void;
};

/** A retry leaves `text` empty because the original turn already shows the message. */
type Waiting = { turnId: string; text: string; files?: Attachment[]; retryOf?: string };
type Queued = Waiting & { key: string };

type LiveChat = {
  /** The events sent live, after the recorded ones. */
  log: ChatsEvent[];
  seq: number;
  head: ThreadHead;
  /** The next turn’s parent. Only this turn can be retried. */
  lastTurn: TurnRecord | null;
  playing: LiveReply | null;
  /** Messages sent while a reply plays, in order. */
  queue: Queued[];
  /** Each send's answer, by its key. */
  sent: Map<string, SendMessageAnswer>;
  /** Requests for the same turn share one retry, even with different keys. */
  retries: Map<string, SendMessageAnswer>;
  listeners: Set<(event: ChatsEvent) => void>;
};

const chats = new Map<string, LiveChat>();

/** Folder the demo uses for attachment paths in sent messages. */
const FILES_FOLDER = "resources/attachments";
/** The files attached in the demo, by upload ID. */
const uploads = new Map<string, { file: Attachment; bytes: Uint8Array<ArrayBuffer> }>();

export function addDemoUpload(file: Attachment, bytes: Uint8Array<ArrayBuffer>) {
  uploads.set(file.id, { file, bytes });
}

/** Returns the latest upload at a sent file's Nest path. Files with the same name share a path. */
export function demoUploadAt(path: string): Uint8Array<ArrayBuffer> | null {
  const found = [...uploads.values()].findLast(({ file }) => savedPath(file) === path);
  return found?.bytes ?? null;
}

const savedPath = ({ name }: Attachment) => `${FILES_FOLDER}/${name}`;

/** Returns the message's uploads or null if any upload ID is unknown. */
export function demoUploads(ids: readonly string[] = []): Attachment[] | null {
  const files = ids.flatMap((id) => uploads.get(id)?.file ?? []);
  return files.length === ids.length ? files : null;
}

/** Leaves `files` out when there are none, as the service does. */
const withFiles = <T>(files: T[] | undefined) => (files && files.length > 0 ? { files } : {});
/** The chats started in the demo, the newest first, with each first message's answer by key. */
const started: { head: ThreadHead; key: string; answer: NewThreadAnswer }[] = [];

/** The chat `thread` as its recording leaves it, or null when the demo has no such chat. */
function liveChat(thread: string): LiveChat | null {
  const known = chats.get(thread);
  if (known) return known;
  const start = demoChatStarts[thread];
  if (!start) return null;
  const recorded = demoChatStreams[thread] ?? [];
  let head = start;
  let lastTurn: TurnRecord | null = null;
  for (const event of recorded) {
    if (event.type === "thread") head = event.head;
    if (event.type === "turn") lastTurn = event.turn;
  }
  const chat: LiveChat = {
    log: [],
    seq: recorded.at(-1)?.seq ?? 0,
    head,
    lastTurn,
    playing: null,
    queue: [],
    sent: new Map(),
    retries: new Map(),
    listeners: new Set(),
  };
  chats.set(thread, chat);
  return chat;
}

/** Forgets what was sent, so each test starts from the recordings. */
export function resetDemoChatReplies() {
  for (const chat of chats.values()) {
    chat.playing?.stop();
    chat.playing = null;
  }
  chats.clear();
  uploads.clear();
  started.length = 0;
}

/** The heads of the chats started in the demo, the newest first, as they are now. */
export function startedDemoChats(): ThreadHead[] {
  return started.map(({ head }) => chats.get(head.id)?.head ?? head);
}

/** A chat started in the demo, as it was made: its head, before its first message's turn. */
export function startedDemoChat(thread: string): ThreadHead | null {
  return started.find(({ head }) => head.id === thread)?.head ?? null;
}

/**
 * Starts a demo chat titled by the message's first line, playing the recorded reply. The same key
 * gets the same answer.
 */
export function startDemoChat(
  folder: string,
  next: AgentChoice,
  { key, text }: SendMessageBody,
  files: Attachment[],
  riskyModesAllowed = false,
): NewThreadAnswer {
  const known = started.find((chat) => chat.key === key);
  if (known) return known.answer;
  const now = new Date().toISOString();
  const hex = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const head: ThreadHead = {
    id: `CONV-${hex}`,
    // As the service titles it: the first line with words on it, cut to fit.
    title: (
      (text.split(/\r?\n/).find((line) => line.trim()) ?? text).trim() ||
      files[0]?.name ||
      ""
    ).slice(0, 500),
    folder,
    path: null,
    createdAt: now,
    lastActivityAt: now,
    archived: false,
    state: "idle",
    next,
    riskyModesAllowed,
    agents: [next.agent],
    branch: null,
    turns: 0,
  };
  const chat: LiveChat = {
    log: [],
    seq: 0,
    head,
    lastTurn: null,
    playing: null,
    queue: [],
    sent: new Map(),
    retries: new Map(),
    listeners: new Set(),
  };
  chats.set(head.id, chat);
  const turnId = newTurnId();
  const answer: NewThreadAnswer = { thread: head, message: { key, turnId, queued: false } };
  chat.sent.set(key, answer.message);
  started.unshift({ head, key, answer });
  play(chat, head.id, { turnId, text, files });
  return answer;
}

/** A version 7 UUID for a new turn, as the service makes. */
function newTurnId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let time = Date.now();
  for (let index = 5; index >= 0; index--) {
    bytes[index] = time % 256;
    time = Math.floor(time / 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Copies of `events` with the turn `from` renamed `to`, and each time in a field ending in `At`
 * moved by `move`.
 */
function copied(
  events: readonly ChatsEvent[],
  { from, to }: { from: string; to: string },
  move: (time: number) => number,
): ChatsEvent[] {
  const copies: unknown = JSON.parse(
    JSON.stringify(events).replaceAll(from, to),
    (key, each: unknown) =>
      key.endsWith("At") && typeof each === "string" && !Number.isNaN(Date.parse(each))
        ? new Date(move(Date.parse(each))).toISOString()
        : each,
  );
  if (!Array.isArray(copies) || !copies.every(isChatsEvent)) {
    throw new Error("The demo's recorded reply can't be read.");
  }
  return copies;
}

type Placing = {
  thread: string;
  chat: LiveChat;
  turnId: string;
  /** The turn before it, or null for the chat's first. */
  parent: string | null;
  text: string;
  files?: Attachment[];
  /** The recorded time that is now. */
  from: number;
};

/**
 * Copies of `events`, recorded in another chat, placed in `thread` as this turn after `parent`,
 * with `text` as the message. Times start now, `PACE` times as far apart as recorded.
 */
function placed(
  events: readonly ChatsEvent[],
  { thread, chat, turnId, parent, text, files, from }: Placing,
): ChatsEvent[] {
  const now = Date.now();
  const renamed = { from: recordedTurnOf(events), to: turnId };
  const turnsBefore = chat.head.turns;
  let started = false;
  // Each keeps its recorded number until `publish` gives it the chat's next.
  return copied(events, renamed, (time) => now + (time - from) * PACE).map((event) => {
    if (event.type === "turn") return { ...event, thread, turn: { ...event.turn, parent } };
    if (event.type === "item" && event.item.kind === "message") {
      const saved = files?.map((file): MessageFile => ({
        name: file.name,
        kind: file.kind,
        size: file.size,
        path: savedPath(file),
      }));
      return { ...event, thread, item: { ...event.item, text, ...withFiles(saved) } };
    }
    if (event.type === "thread") {
      // The chat's own head, with the recording's state and time; the turn starting counts.
      started ||= event.head.state === "running";
      const { id, path: recordedPath, state, lastActivityAt } = event.head;
      const turns = turnsBefore + (started ? 1 : 0);
      // On the first turn, replace the recorded chat ID in the transcript path with the new demo
      // chat ID.
      const path =
        chat.head.path ?? (turns > 0 ? (recordedPath?.replace(id, thread) ?? null) : null);
      return { ...event, thread, head: { ...chat.head, path, state, lastActivityAt, turns } };
    }
    return { ...event, thread };
  });
}

/** Rebuilds the waiting list from the demo queue using the service preview limit. */
function withWaiting({ queue }: LiveChat, head: ThreadHead): ThreadHead {
  const { waiting: _, ...rest } = head;
  if (queue.length === 0) return rest;
  const most = ChatsLimits.waitingTextChars;
  return {
    ...rest,
    waiting: queue.map(({ key, turnId, text, files }) => ({
      key,
      turnId,
      text: text.slice(0, most),
      cut: text.length > most,
      ...withFiles(files?.map(({ id: _, size: _size, ...shown }) => shown)),
    })),
  };
}

const publishHead = (chat: LiveChat, thread: string) =>
  publish(chat, { thread, seq: 0, type: "thread", head: chat.head });

/** Returns the full message or null if it has left the queue. */
export function demoWaitingMessage(thread: string, key: string): WaitingMessageAnswer | null {
  const found = liveChat(thread)?.queue.find((message) => message.key === key);
  return found ? { text: found.text, ...withFiles(found.files) } : null;
}

/** Taking a message back removes its key from the demo chat's sent messages. */
export function demoMessageSent(thread: string, key: string): boolean {
  return liveChat(thread)?.sent.has(key) ?? false;
}

/** Removes the message and returns it in full, or null if it was already gone. */
export function takeBackDemoMessage(thread: string, key: string): WaitingMessageAnswer | null {
  const message = demoWaitingMessage(thread, key);
  const chat = liveChat(thread);
  if (message === null || !chat) return null;
  chat.queue = chat.queue.filter((each) => each.key !== key);
  chat.sent.delete(key);
  publishHead(chat, thread);
  return message;
}

/** Sends `event` as the chat's next, numbered so, to every stream following it. */
function publish(chat: LiveChat, event: ChatsEvent) {
  const numbered = { ...event, seq: chat.seq + 1 };
  const sent: ChatsEvent =
    numbered.type === "thread" ? { ...numbered, head: withWaiting(chat, numbered.head) } : numbered;
  chat.seq = sent.seq;
  chat.log.push(sent);
  if (sent.type === "thread") chat.head = sent.head;
  if (sent.type === "turn") chat.lastTurn = sent.turn;
  for (const listener of chat.listeners) listener(sent);
}

const recordedTurnOf = (events: readonly ChatsEvent[]) =>
  events.find((event) => event.type === "turn")?.turn.id ?? "";

/** Plays the recorded reply for `turnId` in `thread`, then the next message waiting. */
function play(chat: LiveChat, thread: string, { turnId, text, files, retryOf }: Waiting) {
  const first = demoChatReply.events.find((event) => event.type === "turn");
  const parent = chat.lastTurn?.id ?? null;
  const message = placed(demoChatReply.events, {
    thread,
    chat,
    turnId,
    parent,
    text,
    files,
    from: first?.type === "turn" ? Date.parse(first.turn.startedAt) : 0,
  });
  const events = retryOf === undefined ? message : asRetry(message, retryOf);
  const reply: LiveReply = { turnId, parent, retryOf, turn: null, stop: () => {} };
  chat.playing = reply;
  const last = events.at(-1);
  reply.stop = replayEvents(events, (event) => {
    if (event.type === "turn") reply.turn = event.turn;
    publish(chat, event);
    if (event === last) next(chat, thread);
  });
}

/**
 * A retry shares the original message. Drop the recorded message row and renumber the
 * remaining rows from 0, including references to them in text events.
 */
function asRetry(events: readonly ChatsEvent[], retryOf: string): ChatsEvent[] {
  const placeBefore = (id: string) =>
    id.replace(/:(\d+)$/, (_, place: string) => `:${Number(place) - 1}`);
  return events.flatMap((event): ChatsEvent[] => {
    if (event.type === "turn") return [{ ...event, turn: { ...event.turn, retryOf } }];
    if (event.type === "text") return [{ ...event, itemId: placeBefore(event.itemId) }];
    if (event.type !== "item") return [event];
    if (event.item.kind === "message") return [];
    return [{ ...event, item: { ...event.item, id: placeBefore(event.item.id) } }];
  });
}

/**
 * Replay the recorded reply if the last attempt ended early. Repeated requests return the
 * same answer. Return `null` for a missing chat and `false` when Retry is unavailable.
 */
export function retryDemoTurn(
  thread: string,
  turnId: string,
  key: string,
): SendMessageAnswer | false | null {
  const chat = liveChat(thread);
  if (!chat) return null;
  const known = chat.sent.get(key) ?? chat.retries.get(turnId);
  if (known) return known;
  const last = chat.lastTurn;
  if (chat.playing || last?.id !== turnId || !canRetry(last)) return false;
  const answer: SendMessageAnswer = { key, turnId: newTurnId(), queued: false };
  chat.sent.set(key, answer);
  chat.retries.set(turnId, answer);
  play(chat, thread, { turnId: answer.turnId, text: "", retryOf: turnId });
  return answer;
}

/** The reply ended: plays the next message waiting, if any. */
function next(chat: LiveChat, thread: string) {
  chat.playing = null;
  const waiting = chat.queue.shift();
  if (waiting) play(chat, thread, waiting);
}

/**
 * A message sent while a reply plays waits in the queue. The same key gets the same answer. Null
 * means no such chat.
 */
export function sendDemoMessage(
  thread: string,
  { key, text }: SendMessageBody,
  files: Attachment[],
): SendMessageAnswer | null {
  const chat = liveChat(thread);
  if (!chat) return null;
  const known = chat.sent.get(key);
  if (known) return known;
  const turnId = newTurnId();
  const answer: SendMessageAnswer = { key, turnId, queued: chat.playing !== null };
  chat.sent.set(key, answer);
  if (answer.queued) {
    chat.queue.push({ key, turnId, text, files });
    publishHead(chat, thread);
  } else play(chat, thread, { turnId, text, files });
  return answer;
}

/** Moves the message to the front and stops playback only if `turnId` matches the current reply. */
export function sendDemoMessageNow(
  thread: string,
  key: string,
  turnId: string | null,
): StopAnswer | null {
  const chat = liveChat(thread);
  const message = chat?.queue.find((each) => each.key === key);
  if (!chat || !message) return demoMessageSent(thread, key) ? { turnId: null } : null;
  chat.queue = [message, ...chat.queue.filter((each) => each !== message)];
  publishHead(chat, thread);
  return chat.playing?.turnId === turnId ? stopDemoChat(thread) : { turnId: null };
}

/** Publishes the settings for the next turn. Returns null if the chat doesn't exist. */
export function changeDemoChat(thread: string, next: ChangeThreadBody["next"]): ThreadHead | null {
  const chat = liveChat(thread);
  if (!chat) return null;
  const allowed = "mode" in next && next.allowRiskyModes === true;
  const choice = "mode" in next ? { mode: next.mode } : next;
  const head = {
    ...chat.head,
    next: { ...chat.head.next, ...choice },
    riskyModesAllowed: chat.head.riskyModesAllowed || allowed,
  };
  publish(chat, { type: "thread", thread, seq: 0, head });
  return head;
}

/**
 * Ends the reply playing as the recorded stopped reply ended, then starts the next message waiting.
 * A null `turnId` means nothing was playing; a null answer, no such chat.
 */
export function stopDemoChat(thread: string): StopAnswer | null {
  const chat = liveChat(thread);
  if (!chat) return null;
  const reply = chat.playing;
  if (!reply) return { turnId: null };
  reply.stop();
  const { stopped } = demoChatReply;
  const ending = stopped.slice(
    stopped.findIndex(
      (event) =>
        event.type === "turn" && event.turn.status !== "running" && event.turn.status !== "waiting",
    ),
  );
  const end = ending[0]?.type === "turn" ? ending[0].turn.endedAt : null;
  const placing = {
    thread,
    chat,
    turnId: reply.turnId,
    // Stopped before its turn started too: the parent it started with.
    parent: reply.parent,
    text: "",
    from: end ? Date.parse(end) : 0,
  };
  const events = placed(ending, placing);
  for (const event of reply.retryOf === undefined ? events : asRetry(events, reply.retryOf)) {
    // The turn keeps the time it started.
    publish(
      chat,
      event.type === "turn" && reply.turn
        ? { ...event, turn: { ...event.turn, startedAt: reply.turn.startedAt } }
        : event,
    );
  }
  next(chat, thread);
  return { turnId: reply.turnId };
}

/** Return matches for `words` in messages and replies, oldest first, just as the service does. */
export function searchDemoChat(
  thread: string,
  words: string,
  after: number,
): ChatSearchAnswer | null {
  const chat = liveChat(thread);
  if (!chat) return null;
  const rows = new Map<string, { turnId: string; kind: string; text: string }>();
  for (const event of [...(demoChatStreams[thread] ?? []), ...chat.log]) {
    if (event.type === "text") {
      const row = rows.get(event.itemId);
      if (row) row.text += event.append;
    } else if (event.type === "item") {
      const { item } = event;
      if (item.kind !== "message" && item.kind !== "reply-text") continue;
      if (item.turnId === null) continue;
      rows.set(item.id, { turnId: item.turnId, kind: item.kind, text: item.text });
    }
  }
  const matches = [...rows].flatMap(([itemId, { turnId, kind, text }]) =>
    rowMatches({ kind, text }, words).map(({ from, to }, place) => ({
      itemId,
      turnId,
      place,
      text: text.slice(from, Math.max(to, from + ChatsLimits.searchTextChars)),
      start: 0,
      length: to - from,
    })),
  );
  return {
    total: matches.length,
    matches: matches.slice(after, after + ChatsLimits.searchMatches),
  };
}

/**
 * Sends `listener` what was sent live in `thread` after number `after`, then each new event.
 * Returns a function that stops following.
 */
export function followDemoChat(
  thread: string,
  after: number,
  listener: (event: ChatsEvent) => void,
): () => void {
  const chat = liveChat(thread);
  if (!chat) return () => {};
  for (const event of chat.log) if (event.seq > after) listener(event);
  chat.listeners.add(listener);
  return () => chat.listeners.delete(listener);
}
