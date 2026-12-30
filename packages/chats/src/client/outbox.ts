// The host saves offline messages and retries when the connection returns.

/** `failure` holds the reason for refusal or `null` while the message waits. */
export type UnsentMessage = {
  chatId: string;
  key: string;
  text: string;
  failure: string | null;
};

const isUnsentMessage = (value: unknown): value is UnsentMessage => {
  if (typeof value !== "object" || value === null) return false;
  const { chatId, key, text, failure }: Partial<Record<keyof UnsentMessage, unknown>> = value;
  return (
    typeof chatId === "string" &&
    typeof key === "string" &&
    typeof text === "string" &&
    (failure === null || typeof failure === "string")
  );
};

export const isUnsentMessages = (value: unknown): value is UnsentMessage[] =>
  Array.isArray(value) && value.every(isUnsentMessage);

/** Store messages oldest first. `write` returns true only if the save succeeded. */
export type OutboxStorage = {
  read(): readonly UnsentMessage[];
  write(messages: readonly UnsentMessage[]): boolean;
};

export type Outbox = {
  /** Returns the same array until a message changes. */
  messages(): readonly UnsentMessage[];
  /** The key of the message being sent, or `null` if idle. */
  sending(): string | null;
  /** Returns false if saving fails. The sender must then keep the message. */
  add(message: Omit<UnsentMessage, "failure">): boolean;
  remove(key: string): void;
  /**
   * Sends messages in order. If `refusal` returns a reason, save it and continue.
   * If it returns `null`, stop and resolve to false so the caller can retry.
   * `send` must reuse the key in case the server received the message but the response was lost.
   */
  flush(
    send: (message: UnsentMessage) => Promise<unknown>,
    refusal: (error: unknown) => string | null,
  ): Promise<boolean>;
  /** Reads the messages again after another window changed them. */
  reload(): void;
  subscribe(listener: () => void): () => void;
};

export function createOutbox(storage: OutboxStorage): Outbox {
  let known: readonly UnsentMessage[] | null = null;
  let onItsWay: string | null = null;
  let running: Promise<boolean> | null = null;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const messages = () => (known ??= storage.read());
  const change = (next: (before: readonly UnsentMessage[]) => readonly UnsentMessage[]) => {
    // Read before writing to preserve changes from other windows.
    const before = storage.read();
    const after = next(before);
    const saved = storage.write(after);
    known = null;
    notify();
    return saved;
  };
  const remove = (key: string) => void change((all) => all.filter((each) => each.key !== key));

  const sendAll: Outbox["flush"] = async (send, refusal) => {
    for (;;) {
      const next = messages().find(({ failure }) => failure === null);
      if (!next) return true;
      onItsWay = next.key;
      notify();
      try {
        await send(next);
        onItsWay = null;
        remove(next.key);
      } catch (error) {
        onItsWay = null;
        const failure = refusal(error);
        if (failure === null) {
          notify();
          return false;
        }
        change((all) => all.map((each) => (each.key === next.key ? { ...each, failure } : each)));
      }
    }
  };

  return {
    messages,
    sending: () => onItsWay,
    add: (message) =>
      change((all) => [
        ...all.filter(({ key }) => key !== message.key),
        { ...message, failure: null },
      ]),
    remove,
    flush: (send, refusal) =>
      (running ??= sendAll(send, refusal).finally(() => {
        running = null;
      })),
    reload() {
      known = null;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
