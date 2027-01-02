import { chatsStatePlaces } from "@nido/core";
import type { ChatIndex } from "../index/chat-index";
import { eventsSavedAt, readEvents } from "../thread-state/events";
import { readThreadState } from "../thread-state/state";
import type { Transcript } from "../transcript/format";
import { TranscriptFile } from "../transcript/transcript-file";
import { Chat } from "./chat";
import { ChatEvents } from "./events";
import type { EngineOptions } from "./options";
import { AgentProcesses } from "./processes";
import { withOpenTurn } from "./recover";

/** A chat to open: its transcript as read from its Nest, or a new one with no turns. */
export type OpenChat = {
  nestId: string;
  transcript: Transcript;
  /** The Nest's chat index. */
  index: ChatIndex;
  /** The working folder's item ID when it's inside a Nest. */
  folderItemId?: string;
};

/** Runs chats on the server. Each chat is open at most once, and keeps its own queue. */
export class ChatsEngine {
  #chats = new Map<string, Promise<Chat>>();
  readonly #processes: AgentProcesses;
  readonly #stopping = new AbortController();

  constructor(private readonly options: EngineOptions) {
    this.#processes = new AgentProcesses(options);
  }

  /**
   * The caller must save the chat's thread state first. On first use, `Chat.recover` marks an
   * unfinished turn interrupted unless the agent is still working on it. Requeue saved messages
   * that never started. The agent stays stopped until `Chat.wake` or a message starts it.
   */
  open(chat: OpenChat): Promise<Chat> {
    const id = chat.transcript.head.id;
    let opened = this.#chats.get(id);
    if (!opened) {
      opened = this.#open(chat);
      this.#chats.set(id, opened);
      opened.catch(() => this.#chats.delete(id));
    }
    return opened;
  }

  /**
   * Restarts the agent's processes, as a new version needs. New sessions start on a new process at
   * once; an old process stops once none of its chats has a running turn.
   */
  restartAgent(agentId: string): Promise<void> {
    return this.#processes.restart(agentId);
  }

  /**
   * Call this as soon as Chats is asked to stop. The system can stop the agents at the same time,
   * and their replies then ended because of the restart.
   */
  expectStop(): void {
    this.#stopping.abort();
  }

  /** Stops every chat's agent once its queue is empty. */
  async close(): Promise<void> {
    this.expectStop();
    const chats = await Promise.allSettled(this.#chats.values());
    this.#chats.clear();
    await Promise.all(
      chats.map((chat) => (chat.status === "fulfilled" ? chat.value.close() : undefined)),
    );
    await this.#processes.close();
  }

  async #open({ nestId, transcript, index, folderItemId }: OpenChat): Promise<Chat> {
    const id = transcript.head.id;
    const places = chatsStatePlaces(this.options.host.stateFolder).thread(nestId, id);
    const state = await readThreadState(places);
    if (!state) throw new Error(`Chat ${id} has no thread state.`);
    // Events a crash left behind keep their numbers; the chat's next event comes after them.
    const saved = await readEvents(places);
    // Recovery saves new events and changes the file's modification time.
    const savedAt = await eventsSavedAt(places);
    const lastSeq = saved.at(-1)?.seq ?? 0;
    const opened = new Chat(this.options, {
      nestId,
      file: new TranscriptFile(this.options.host, nestId, withOpenTurn(transcript)),
      state,
      index,
      events: new ChatEvents(id, places, this.options.log, lastSeq),
      folderItemId,
      processes: this.#processes,
      stopping: this.#stopping.signal,
    });
    await opened.recover(saved, savedAt);
    await opened.restoreQueue();
    return opened;
  }
}
