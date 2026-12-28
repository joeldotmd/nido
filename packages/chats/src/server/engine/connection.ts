import type {
  AgentDriver,
  BackgroundWork,
  ConfigOption,
  DriverHandlers,
  SessionModes,
} from "../acp/driver";
import type { AgentOptions, OfferedSettings, OwnSettings } from "../agents/agent-options";
import type { AgentSessionState } from "../thread-state/state";
import { AgentQuitError, ModeRefusedError } from "./options";
import type { AgentProcess, ProcessMember } from "./processes";
import {
  choiceCategories as categories,
  modesOf,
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
  /** Reports session options and flags the settings that reflect the agent's defaults. */
  reported(offered: OfferedSettings, own: OwnSettings): void;
  /** A mode change initiated by the agent never grants approval for risky modes. */
  modeChanged(mode: string): void;
};

/**
 * A chat's session in its agent's process, with the settings and background work the agent last
 * reported. The process may serve other chats too. Driver events go to whatever handlers the
 * running turn has set.
 */
export class AgentConnection implements ProcessMember {
  #config: ConfigOption[];
  #modes: SessionModes | null;
  /** Ignore the agent's echo of a mode change that Chats requested. */
  #settingMode: string | null = null;
  #background: BackgroundWork[] = [];
  #left = false;
  /** Tracks which settings to restore when the chat clears a choice. */
  #chosen: { model: boolean; effort: boolean };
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
    // Resumed or loaded sessions can report the model and effort used for the last reply.
    // Only a new session tells us the agent's defaults.
    const pickedUp = session.how !== "new";
    this.#chosen = { model: pickedUp, effort: pickedUp };
    chat.reported(session, { model: !pickedUp, effort: !pickedUp, mode: !pickedUp });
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
      mode: this.modes?.current ?? null,
    };
  }

  /** The modes the session offers now, with the current one. Null for an agent without modes. */
  get modes(): SessionModes | null {
    return modesOf({ config: this.#config, modes: this.#modes });
  }

  /**
   * What the agent last said still runs apart from a turn, such as a command a Stop left running.
   * It stays after the turn ends, until the agent reports otherwise. Only version 2 reports it.
   */
  get background(): BackgroundWork[] {
    return this.#background;
  }

  /**
   * Set the model first because switching models can change the available effort levels.
   * When the chat clears a choice, restore the agent's default if we know it. Use `setMode` separately
   * so the mode can change during a turn.
   */
  async apply(choice: Omit<SessionChoice, "mode">, known: AgentOptions | null): Promise<void> {
    const model = choice.model ?? (this.#chosen.model ? (known?.model ?? null) : null);
    if (model !== null && model !== this.choice.model) {
      await this.#set("model", model);
      this.#report({ model: false, effort: !this.#chosen.effort, mode: false });
    }
    this.#chosen.model = choice.model !== null;

    const levels = this.#option(categories.effort);
    const has = (level: string | null) =>
      level !== null &&
      levels?.type === "select" &&
      levels.choices.some(({ value }) => value === level);
    const own = known?.models.find(({ id }) => id === this.choice.model)?.defaultEffort;
    // Some models offer a "default" level we can use when the saved default is unknown.
    const effort = has(choice.effort)
      ? choice.effort
      : this.#chosen.effort
        ? (own ?? "default")
        : null;
    if (effort !== null && has(effort) && effort !== this.choice.effort) {
      // A rejected effort level shouldn't stop the turn. If the agent exited, the prompt will fail.
      await this.#set("effort", effort).catch(() => undefined);
    }
    if (has(choice.effort)) this.#chosen.effort = true;
    else if (effort !== null && effort === this.choice.effort) this.#chosen.effort = false;
  }

  /** Whether the session lists this mode. */
  offersMode(mode: string): boolean {
    return this.modes?.available.some(({ id }) => id === mode) ?? false;
  }

  /** Throws if the agent keeps the old mode, even if the request succeeded. */
  async setMode(mode: string): Promise<void> {
    if (mode === this.choice.mode) return;
    this.#settingMode = mode;
    try {
      await this.#set("mode", mode);
    } catch (error) {
      // A numeric RPC error code means the agent replied. A disconnect has no such code.
      if (error instanceof Error && "code" in error && typeof error.code === "number") {
        throw new ModeRefusedError(error.message, { cause: error });
      }
      throw error;
    } finally {
      this.#settingMode = null;
    }
    // Claude Code can acknowledge a request for an unlisted mode without switching modes.
    if (this.choice.mode !== mode) throw new ModeRefusedError("The agent didn't take the mode.");
  }

  #report(own: OwnSettings): void {
    this.chat.reported({ config: this.#config, modes: this.#modes }, own);
  }

  async #set(key: keyof SessionChoice, wanted: string): Promise<void> {
    const option = this.#option(categories[key]);
    if (option) {
      this.#config = await this.driver.setConfigOption(this.sessionId, option.id, wanted);
    } else if (key === "mode" && this.#modes) {
      await this.driver.setMode(this.sessionId, wanted);
      this.#modes = { ...this.#modes, current: wanted };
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
    const before = this.choice.mode;
    if (event.type === "config") {
      this.#config = event.config;
      this.#report({ model: false, effort: false, mode: false });
    }
    if (event.type === "background") {
      this.#background = event.work;
      this.chat.changed();
    }
    if (event.type === "mode") {
      const { modeId } = event;
      if (this.#modes) this.#modes = { ...this.#modes, current: modeId };
      this.#config = this.#config.map((option) =>
        option.category === categories.mode && option.type === "select"
          ? { ...option, value: modeId }
          : option,
      );
    }
    const { mode } = this.choice;
    if (mode !== null && mode !== before && mode !== this.#settingMode) this.chat.modeChanged(mode);
    this.turnHandlers?.onEvent(event);
  }
}
