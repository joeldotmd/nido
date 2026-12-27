import type {
  AgentListAnswer,
  AgentOptionsAnswer,
  ChatsEvent,
  ThreadHead,
  ThreadListAnswer,
} from "@nido/chats/contract";
import {
  isAgentListAnswer,
  isAgentOptionsAnswer,
  isChatsEvent,
  isThreadHead,
  isThreadListAnswer,
} from "@nido/chats/contract/guards";
import { isRecord } from "@nido/ui";
import answers from "./chats-answers.json";

/**
 * What the Chats routes streamed for each demo chat, by chat ID. `bun run demo-answers` writes it
 * (`apps/api/scripts/demo-chats.ts`).
 */
export type DemoChatStreams = Record<string, readonly ChatsEvent[]>;

/** Checks each recorded stream with the client's own guard. */
function loadDemoChatStreams(value: unknown): DemoChatStreams {
  const unreadable = new Error(
    "Unable to load the demo chats. Run `bun run demo-answers` to rewrite them.",
  );
  if (!isRecord(value) || !isRecord(value.chats)) throw unreadable;
  const streams: DemoChatStreams = {};
  for (const [id, chat] of Object.entries(value.chats)) {
    const events = isRecord(chat) ? chat.events : undefined;
    if (!Array.isArray(events) || !events.every(isChatsEvent)) throw unreadable;
    streams[id] = events;
  }
  return streams;
}

export const demoChatStreams = loadDemoChatStreams(answers);

/** What the Chats list route answered, checked with the client's own guard. */
function loadDemoChatThreads(value: unknown): ThreadListAnswer {
  if (!isRecord(value) || !isThreadListAnswer(value.threads)) {
    throw new Error("Unable to load the demo chats. Run `bun run demo-answers` to rewrite them.");
  }
  return value.threads;
}

export const demoChatThreads = loadDemoChatThreads(answers);

/**
 * Each demo chat's head as it was made, before its first event. The demo opens a chat there so its
 * whole recorded stream plays.
 */
function loadDemoChatStarts(value: unknown): Record<string, ThreadHead> {
  const unreadable = new Error(
    "Unable to load the demo chats. Run `bun run demo-answers` to rewrite them.",
  );
  if (!isRecord(value) || !isRecord(value.chats)) throw unreadable;
  const heads: Record<string, ThreadHead> = {};
  for (const [id, chat] of Object.entries(value.chats)) {
    const created = isRecord(chat) && isRecord(chat.created) ? chat.created.thread : undefined;
    if (!isThreadHead(created)) throw unreadable;
    heads[id] = created;
  }
  return heads;
}

export const demoChatStarts = loadDemoChatStarts(answers);

/**
 * The one recorded reply the demo plays after each message: played to its end (`events`), or
 * stopped after its first words (`stopped`).
 */
export type DemoChatReply = { events: readonly ChatsEvent[]; stopped: readonly ChatsEvent[] };

function loadDemoChatReply(value: unknown): DemoChatReply {
  const reply = isRecord(value) ? value.reply : undefined;
  const events = isRecord(reply) ? reply.events : undefined;
  const stopped = isRecord(reply) ? reply.stopped : undefined;
  if (
    !Array.isArray(events) ||
    !events.every(isChatsEvent) ||
    !Array.isArray(stopped) ||
    !stopped.every(isChatsEvent)
  ) {
    throw new Error("Unable to load the demo chats. Run `bun run demo-answers` to rewrite them.");
  }
  return { events, stopped };
}

export const demoChatReply = loadDemoChatReply(answers);

/** What the agents route answered: the fake agent the demo chats ran. */
function loadDemoChatAgents(value: unknown): AgentListAnswer {
  if (!isRecord(value) || !isAgentListAnswer(value.agents)) {
    throw new Error("Unable to load the demo chats. Run `bun run demo-answers` to rewrite them.");
  }
  return value.agents;
}

export const demoChatAgents = loadDemoChatAgents(answers);

/** Reads the fake agent's options from the recorded demo response. */
function loadDemoChatOptions(value: unknown): AgentOptionsAnswer {
  if (!isRecord(value) || !isAgentOptionsAnswer(value.options)) {
    throw new Error("Unable to load the demo chats. Run `bun run demo-answers` to rewrite them.");
  }
  return value.options;
}

export const demoChatOptions = loadDemoChatOptions(answers);
