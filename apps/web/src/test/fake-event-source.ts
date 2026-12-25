type Listener = (event: MessageEvent) => void;

/** Stands in for the browser's EventSource, which happy-dom doesn't provide. */
export class FakeEventSource {
  static instances: FakeEventSource[] = [];

  static reset(): void {
    FakeEventSource.instances = [];
  }

  readonly url: string;
  readyState = 0;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(url: string | URL) {
    this.url = String(url);
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: Listener): void {
    const listeners = this.listeners.get(type) ?? new Set<Listener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  close(): void {
    this.readyState = 2;
  }

  /** Delivers a server event. Strings are sent as-is; anything else as JSON. */
  emit(type: string, data: unknown): void {
    this.readyState = 1;
    const event = new MessageEvent(type, {
      data: typeof data === "string" ? data : JSON.stringify(data),
    });
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  /** Fails the stream: 0 means the browser will reconnect by itself, 2 means it gave up. */
  fail(readyState: 0 | 2): void {
    this.readyState = readyState;
    const event = new MessageEvent("error");
    for (const listener of this.listeners.get("error") ?? []) listener(event);
  }
}
