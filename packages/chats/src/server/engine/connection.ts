import type {
  AgentDriver,
  BackgroundWork,
  ConfigOption,
  DriverHandlers,
  SessionModes,
} from "../acp/driver";
import type { AgentSessionState } from "../thread-state/state";
import { AgentQuitError } from "./options";
import type { AgentProcess, ProcessMember } from "./processes";
import {
  choiceCategories as categories,
  openSession,
  type OpenedSession,
  type SessionChoice,
} from "./sessions";

/** What a connection needs from its chat. */
export type ConnectionChat = {
  /** Whether the chat is idle, as `idle.ts` says. */
  idle(): boolean;
  /** The agent's background work changed: the chat looks again whether it's idle. */
  changed(): void;
};

/**
 * A chat's session in its agent's process, with the settings and background work the agent last
 * reported. The process may serve other chats too. Driver events go to whatever handlers the
 * running turn has set.
 */
export class AgentConnection implements ProcessMember {
  #config: ConfigOption[];
  #modes: SessionModes | null;
  #background: BackgroundWork[] = [];
  #left = false;
  private turnHandlers: DriverHandlers | null = null;

  private constructor(
    readonly agentId: string,
    readonly process: AgentProcess,
    session: OpenedSession,
    private readonly chat: ConnectionChat,
  ) {
    this.sessionId = session.sessionId;
    this.#config = session.config;
    this.#modes = session.modes;
    this.how = session.how;
    this.replayed = session.replayed;
  }

  readonly sessionId: string;
  /** Whether the session was picked up again, or is new and hasn't seen the chat. */
  readonly how: OpenedSession["how"];
  /** Whether the agent replayed the session's whole history when it was picked up. */
  readonly replayed: boolean;

  /**
   * Opens the chat's session in `process`, in the chat's folder `cwd`. It picks up the chat's
   * `saved` session with the `choice` of model, effort and mode, or opens a new session there. See
   * `sessions.ts`. The chat counts as on the process while it opens. A process left with no session
   * after a failure stops.
   */
  static async open(
    agentId: string,
    process: AgentProcess,
    cwd: string,
    saved: { session: AgentSessionState | undefined; choice: SessionChoice; replay?: boolean },
    chat: ConnectionChat,
  ): Promise<AgentConnection> {
    const opening = process.opening();
    let session: OpenedSession;
    try {
      session = await openSession(process.driver, cwd, saved.session, saved.choice, {
        replay: saved.replay,
      });
    } catch (error) {
      // Read before the stop below, whose end isn't the program's own.
      const quit = process.outputEnded();
      opening.done();
      await process.stopIfEmpty();
      if (quit) throw new AgentQuitError();
      throw error;
    }
    const connection = new AgentConnection(agentId, process, session, chat);
    process.join(connection.sessionId, connection, {
      onEvent: (event) => connection.onAgentEvent(event),
      // A request outside a turn has no one to answer it.
      onPermission: async (request, signal) =>
        connection.turnHandlers?.onPermission(request, signal) ?? "cancelled",
    });
    opening.done();
    return connection;
  }

  get driver(): AgentDriver {
    return this.process.driver;
  }

  get idle(): boolean {
    return this.chat.idle();
  }

  /** Whether a turn has its prompt with the agent. */
  get running(): boolean {
    return this.turnHandlers !== null;
  }

  /** Sends the session's events and requests to `handlers` until `null` is set. */
  set handlers(handlers: DriverHandlers | null) {
    this.turnHandlers = handlers;
    if (!handlers) this.process.turnEnded();
  }

  /** The settings the agent last reported. */
  get choice(): SessionChoice {
    const value = (category: string) => {
      const option = this.#option(category);
      return option?.type === "select" ? option.value : null;
    };
    return {
      model: value(categories.model),
      effort: value(categories.effort),
      mode: value(categories.mode) ?? this.#modes?.current ?? null,
    };
  }

  /**
   * What the agent last said still runs apart from a turn, such as a command a Stop left running.
   * It stays after the turn ends, until the agent reports otherwise. Only version 2 reports it.
   */
  get background(): BackgroundWork[] {
    return this.#background;
  }

  /** Sets each of the model, effort and mode that is chosen and differs from the session's. */
  async apply(choice: SessionChoice): Promise<void> {
    for (const key of ["model", "effort", "mode"] as const) {
      const wanted = choice[key];
      if (wanted === null || wanted === this.choice[key]) continue;
      const option = this.#option(categories[key]);
      if (option) {
        this.#config = await this.driver.setConfigOption(this.sessionId, option.id, wanted);
      } else if (key === "mode" && this.#modes) {
        await this.driver.setMode(this.sessionId, wanted);
        this.#modes = { ...this.#modes, current: wanted };
      }
    }
  }

  /** Takes the session off its process, which keeps running for its other chats. */
  leave(): void {
    if (this.#left) return;
    this.#left = true;
    this.turnHandlers = null;
    this.process.leave(this);
  }

  /** Takes the session off its process, and stops the process if no other chat is on it. */
  async close(): Promise<void> {
    if (this.#left) return;
    this.leave();
    await this.process.stopIfEmpty();
  }

  /**
   * For a turn the agent didn't stop: closes the session in the agent and takes it off the process.
   * The session stays saved, to be picked up again. Resolves true when it closed. An agent that
   * doesn't answer within `waitMs` answers no chat, so on a timeout or failure its process is
   * stopped and this resolves false.
   */
  async closeSession(waitMs: number): Promise<boolean> {
    this.leave();
    const timeout = Promise.withResolvers<never>();
    const timer = setTimeout(
      () => timeout.reject(new Error("The agent didn't close the session.")),
      waitMs,
    );
    try {
      await Promise.race([this.driver.closeSession(this.sessionId), timeout.promise]);
      return true;
    } catch {
      await this.process.stop("stuck");
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  #option(category: string): ConfigOption | undefined {
    return this.#config.find((option) => option.category === category);
  }

  private onAgentEvent(event: Parameters<DriverHandlers["onEvent"]>[0]): void {
    if (event.sessionId !== this.sessionId) return;
    if (event.type === "config") this.#config = event.config;
    if (event.type === "background") {
      this.#background = event.work;
      this.chat.changed();
    }
    if (event.type === "mode" && this.#modes)
      this.#modes = { ...this.#modes, current: event.modeId };
    this.turnHandlers?.onEvent(event);
  }
}
