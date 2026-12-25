import type { ChatsThreadPlaces } from "@nido/core";
import { ChatsEventSchema, type ChatsEvent } from "../../contract";
import { appendEvents, clearEvents } from "../thread-state/events";
import type { EngineLog } from "./options";

/** An event as the engine makes it, before it gets its chat and number. */
export type NewEvent = ChatsEvent extends infer Event
  ? Event extends ChatsEvent
    ? Omit<Event, "thread" | "seq">
    : never
  : never;

export type EventListener = (event: ChatsEvent) => void;

/**
 * Number events sequentially per chat. Keep the active turn in memory for reconnects and write
 * batches to the thread's `events.jsonl` in the background for crash recovery. Clear both only
 * after the turn ends and reaches the transcript.
 */
export class ChatEvents {
  #seq: number;
  #kept: ChatsEvent[] = [];
  #listeners = new Set<EventListener>();
  #unsaved: ChatsEvent[] = [];
  #saving: Promise<void> = Promise.resolve();

  constructor(
    readonly thread: string,
    private readonly places: ChatsThreadPlaces,
    private readonly log: EngineLog,
    /** The last number already used in this chat, such as by events saved before a crash. */
    lastSeq = 0,
  ) {
    this.#seq = lastSeq;
  }

  /** The last number given. */
  get seq(): number {
    return this.#seq;
  }

  /** Numbers `event`, keeps it, saves it and sends it to every listener. */
  publish(event: NewEvent): ChatsEvent {
    const numbered = ChatsEventSchema.parse({ ...event, thread: this.thread, seq: this.#seq + 1 });
    this.#seq = numbered.seq;
    this.#kept.push(numbered);
    this.#unsaved.push(numbered);
    if (this.#unsaved.length === 1) this.#saving = this.#saving.then(() => this.#save());
    for (const listener of this.#listeners) listener(numbered);
    return numbered;
  }

  /**
   * The running turn's events after number `after`, or all of them when `after` is left out. When
   * events after `after` are gone, one `resync` with the last number instead: the browser loads the
   * chat's timeline again and carries on from there.
   */
  since(after?: number): ChatsEvent[] {
    if (after === undefined) return [...this.#kept];
    if (after >= this.#seq) return [];
    const first = this.#kept[0]?.seq ?? this.#seq + 1;
    if (after + 1 < first) return [{ thread: this.thread, seq: this.#seq, type: "resync" }];
    return this.#kept.filter(({ seq }) => seq > after);
  }

  /** Sends each new event to `listener` until the returned function is called. */
  subscribe(listener: EventListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Forgets the turn's events, in memory and in `events.jsonl`, once its transcript is written. */
  async endTurn(): Promise<void> {
    this.#kept = [];
    await this.#saving;
    await clearEvents(this.places);
  }

  async #save(): Promise<void> {
    const batch = this.#unsaved;
    this.#unsaved = [];
    try {
      await appendEvents(this.places, batch);
    } catch {
      // The events stay in memory for reconnects; only a crash right now would lose them.
      this.log({
        event: "chats.engine.events_not_saved",
        thread: this.thread,
        count: batch.length,
      });
    }
  }
}
