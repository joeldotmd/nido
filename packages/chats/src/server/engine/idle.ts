// When a chat's agent may stop: no turn runs or waits in the chat, the agent reports no
// work of its own still running, and nobody has touched the chat for the keep-warm time.

/**
 * A chat's keep-warm time. Each touch starts it again; once it's up, `onIdle` is called if the chat
 * is idle then. A chat that was busy when the time ran out is looked at again by `check`, when what
 * kept it busy ends.
 */
export class KeepWarm {
  #touched = Date.now();
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly keepWarmMs: number,
    /** Whether a turn runs or waits, or the agent's own work still runs. */
    private readonly busy: () => boolean,
    private readonly onIdle: () => void,
  ) {}

  /** Whether nothing runs and the keep-warm time is up. */
  get idle(): boolean {
    return !this.busy() && Date.now() - this.#touched >= this.keepWarmMs;
  }

  /** The chat was used: its keep-warm time starts again. */
  touch(): void {
    this.#touched = Date.now();
    this.check();
  }

  /** Looks again once the keep-warm time is up, or now when it already is. */
  check(): void {
    clearTimeout(this.#timer);
    const left = Math.max(0, this.#touched + this.keepWarmMs - Date.now());
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      if (this.idle) this.onIdle();
    }, left);
  }

  /** Stops looking, until the next touch or check. */
  stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
