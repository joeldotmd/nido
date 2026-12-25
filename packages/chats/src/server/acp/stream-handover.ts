import type { AnyMessage, Stream } from "@agentclientprotocol/sdk/unstable";

// Lend the agent's stream to one SDK connection at a time. If version 2 fails, release its lease
// so the version 1 driver can reuse the stream without restarting the agent.
//
// Closing an SDK connection cancels its readable. Treat cancellation as a release so it doesn't
// permanently stop reads from the agent. Only `close()` stops reading.

/** A loan of the stream to one connection. */
export type StreamLease = {
  stream: Stream;
  /**
   * Ends the loan: the lease's readable ends, its writable refuses messages, and what the agent
   * sends next waits for the next lease. Also happens when the connection cancels the readable.
   */
  release(): void;
};

export class StreamHandover {
  readonly #stopReading: () => void;
  readonly #writer: WritableStreamDefaultWriter<AnyMessage>;
  /** What the agent sent while no lease was open, in order. */
  readonly #held: AnyMessage[] = [];
  #lent: ReadableStreamDefaultController<AnyMessage> | undefined;
  #ended = false;
  #closed = false;

  constructor(stream: Stream) {
    const reader = stream.readable.getReader();
    this.#stopReading = () => void reader.cancel().catch(() => {});
    this.#writer = stream.writable.getWriter();
    void (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (this.#lent) this.#lent.enqueue(value);
          else this.#held.push(value);
        }
      } catch {
        // The agent's stream failed or was cancelled: it ends here for the lease too.
      }
      this.#ended = true;
      this.#lent?.close();
    })();
  }

  /** Lends the stream to a new connection. Fails while another lease is open. */
  lend(): StreamLease {
    if (this.#lent) throw new Error("The agent's stream is already lent.");
    if (this.#closed) throw new Error("The agent's stream is closed.");
    let released = false;
    let controller: ReadableStreamDefaultController<AnyMessage> | undefined;
    const release = () => {
      if (released) return;
      released = true;
      if (this.#lent === controller) this.#lent = undefined;
      try {
        controller?.close();
      } catch {
        // Already closed or cancelled.
      }
    };
    const readable = new ReadableStream<AnyMessage>({
      start: (lent) => {
        controller = lent;
        for (const message of this.#held.splice(0)) lent.enqueue(message);
        if (this.#ended) lent.close();
        else this.#lent = lent;
      },
      cancel: () => release(),
    });
    const writable = new WritableStream<AnyMessage>({
      write: (message) => {
        if (released) throw new Error("This loan of the agent's stream was released.");
        return this.#writer.write(message);
      },
    });
    return { stream: { readable, writable }, release };
  }

  /** Stops reading the agent, as an SDK connection does when it closes on its own stream. */
  close() {
    if (this.#closed) return;
    this.#closed = true;
    this.#writer.releaseLock();
    this.#stopReading();
  }
}
