import { randomUUID } from "node:crypto";
import {
  watchNestChanges,
  type NestChangeEvent,
  type NestChangeFeed,
  type RegisteredNest,
  type WatchNestChangesOptions,
} from "@nido/core";
import type { FastifyReply } from "fastify";
import { openServerSentEvents, type ServerSentEventStream } from "./server-sent-events.js";

export type NestChangeHubOptions = {
  /** How many recent events each Nest keeps for a browser that reconnects. */
  bufferSize?: number;
  watch?: WatchNestChangesOptions;
};

/** What a watched Nest has seen, for caches that must not outlive a change. */
export type NestWatchState = {
  /** Advances when the watch starts, when the watcher is ready, and on every event. */
  generation: number;
  /**
   * Advances when the watch starts, when the watcher is ready, and on folder changes or resets.
   * Index updates alone leave it unchanged.
   */
  filesGeneration: number;
};

export type NestChangeHub = {
  /** Takes over `reply` as the Nest's event stream, resuming after `lastEventId` when it can. */
  subscribe(nest: RegisteredNest, reply: FastifyReply, lastEventId?: string): Promise<void>;
  /** The Nest's state while someone watches it, else null. */
  state(nestId: string): NestWatchState | null;
  /**
   * The newest generation handed out across all Nests: no Nest's is ever above it.
   * The counter also advances when a watcher is ready. This keeps new requests from reusing lookups
   * that started before the watcher was ready.
   */
  position(): number;
  /** Returns the current counter as an event ID that identifies the API process. */
  label(): string;
  /** Ends every stream and closes every watcher, including those still starting. */
  close(): void;
};

type Channel = {
  /** Settles once the watcher has started, or failed to. */
  ready: Promise<void>;
  feed: NestChangeFeed | null;
  streams: Set<ServerSentEventStream>;
  buffer: Array<{ sequence: number; event: NestChangeEvent }>;
  /** A stream at or after this sequence missed nothing the buffer can't replay. */
  coveredFrom: number;
  state: NestWatchState;
  /** Its last stream ended, or the hub closed. */
  closed: boolean;
};

const DEFAULT_BUFFER_SIZE = 500;

/**
 * One change watcher per Nest, shared by its streams and closed with the last. Event IDs are
 * `<process>:<sequence>`, so an ID from before a restart, or older than the buffer, gets `reset`.
 * Once the watcher is ready, a new stream sends the latest position for this Nest in `start`. Reads
 * that began at or after that position already cover the gap before live updates began.
 */
export function createNestChangeHub(options: NestChangeHubOptions = {}): NestChangeHub {
  const bufferSize = options.bufferSize ?? DEFAULT_BUFFER_SIZE;
  const processId = randomUUID();
  const channels = new Map<string, Channel>();
  let sequence = 0;
  let hubClosed = false;
  const eventId = (at: number) => `${processId}:${at}`;

  function closeChannel(nestId: string, channel: Channel): void {
    channel.closed = true;
    channel.feed?.close();
    if (channels.get(nestId) === channel) channels.delete(nestId);
  }

  function record(channel: Channel, event: NestChangeEvent): void {
    const at = ++sequence;
    channel.buffer.push({ sequence: at, event });
    if (channel.buffer.length > bufferSize) channel.coveredFrom = channel.buffer.shift()!.sequence;
    channel.state.generation = at;
    // The other events come from an index write and say nothing new about the files.
    if (event.type === "folder-changed" || event.type === "reset") {
      channel.state.filesGeneration = at;
    }
    for (const stream of channel.streams) stream.send("change", event, eventId(at));
  }

  function openChannel(nest: RegisteredNest): Channel {
    // Taken up front, so an ID from before this watch started is older than anything it covers.
    const start = ++sequence;
    const channel: Channel = {
      ready: Promise.resolve(),
      feed: null,
      streams: new Set(),
      buffer: [],
      coveredFrom: start,
      state: { generation: start, filesGeneration: start },
      closed: false,
    };
    channel.ready = watchNestChanges(
      nest.rootPath,
      (event) => record(channel, event),
      options.watch,
    )
      .then((feed) => {
        if (channel.closed) feed.close();
        else channel.feed = feed;
        // A file can change during startup without triggering a watcher event.
        // Advance both generations so the Nest won't reuse data read during startup.
        const at = ++sequence;
        channel.state = { generation: at, filesGeneration: at };
      })
      // A watcher that failed to start is tried again by the next stream.
      .catch((error: unknown) => {
        closeChannel(nest.id, channel);
        throw error;
      });
    channels.set(nest.id, channel);
    return channel;
  }

  /** The sequence after which `lastEventId` missed nothing, or null when it may have. */
  function resumableFrom(channel: Channel, lastEventId: string): number | null {
    const [process, at] = lastEventId.split(":");
    const position = Number(at);
    if (process !== processId || !Number.isSafeInteger(position)) return null;
    return position >= channel.coveredFrom ? position : null;
  }

  return {
    async subscribe(nest, reply, lastEventId) {
      let channel: Channel;
      do {
        if (hubClosed) return openServerSentEvents(reply).close();
        channel = channels.get(nest.id) ?? openChannel(nest);
        await channel.ready;
        // Its last stream may have ended while this one waited.
      } while (channel.closed);

      const position = eventId(channel.state.generation);
      // Send the first event ID with `start`. If the connection drops sooner, the browser
      // reconnects without an ID and still receives `start`.
      const stream = openServerSentEvents(reply, lastEventId === undefined ? {} : { id: position });
      channel.streams.add(stream);
      stream.onClose(() => {
        channel.streams.delete(stream);
        if (channel.streams.size === 0) closeChannel(nest.id, channel);
      });

      if (lastEventId === undefined) {
        stream.send("start", { position }, position);
        return;
      }
      const from = resumableFrom(channel, lastEventId);
      if (from === null) {
        stream.send("change", { type: "reset" }, position);
        return;
      }
      for (const { sequence: at, event } of channel.buffer) {
        if (at > from) stream.send("change", event, eventId(at));
      }
    },
    state(nestId) {
      const channel = channels.get(nestId);
      return channel?.feed ? { ...channel.state } : null;
    },
    position() {
      return sequence;
    },
    label() {
      return eventId(sequence);
    },
    close() {
      hubClosed = true;
      for (const [nestId, channel] of [...channels]) {
        for (const stream of channel.streams) stream.close();
        closeChannel(nestId, channel);
      }
    },
  };
}
