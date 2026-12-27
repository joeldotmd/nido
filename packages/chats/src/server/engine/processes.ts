import { setTimeout as sleep } from "node:timers/promises";
import { connectAgent, watchedOutput, type StartedAgent } from "../acp/connect";
import type { AgentDriver, DriverHandlers } from "../acp/driver";
import type { ClientInfo } from "../acp/v1";
import {
  AgentQuitError,
  restartWait,
  type EngineAgent,
  type EngineLog,
  type RestartWait,
} from "./options";

// Only agents that opt in share a process across chats with matching agent, account, version and
// startup settings. Others run one process per chat. Stop a process when all its chats are idle.
// After a shared crash, restart once for all affected chats with increasing delays between
// crashes.

/** A chat's session on a process. */
export type ProcessMember = {
  /** Whether the chat is idle, as `idle.ts` says. */
  readonly idle: boolean;
  /** Whether one of the chat's turns has its prompt with the agent. */
  readonly running: boolean;
};

/**
 * Why a process was stopped: its chats went idle, the engine closed, a planned restart, or an
 * agent that stopped answering a stuck chat. A process that closed with none crashed.
 */
type StopReason = "idle" | "close" | "restart" | "stuck";

/**
 * One running agent program and its connection. Each chat's session on it gets its own events and
 * requests, by session ID.
 */
export class AgentProcess {
  readonly #members = new Map<ProcessMember, string>();
  readonly #turnsEnded = new Set<() => void>();
  /** Chats still opening their session, which keep it running though they haven't joined. */
  #opening = 0;
  readonly startedAt = Date.now();
  #stopped: StopReason | null = null;
  #stopping: Promise<void> | null = null;
  #closed = false;
  #retiring = false;

  constructor(
    readonly agentId: string,
    /** Whether the process may serve more than one chat. */
    readonly shared: boolean,
    private readonly started: StartedAgent,
    readonly driver: AgentDriver,
    private readonly routes: Map<string, DriverHandlers>,
    private readonly log: EngineLog,
    /** Whether the program's output has ended: it quit, or closed its output. */
    readonly outputEnded: () => boolean,
  ) {
    void driver.closed.then(() => {
      this.#closed = true;
      this.#turnEnded();
    });
  }

  /** Whether the program is gone, or going. */
  get closed(): boolean {
    return this.#closed || this.#stopping !== null;
  }

  /** Whether the program closed before anything stopped it. */
  get crashed(): boolean {
    return this.#closed && this.#stopped === null;
  }

  /**
   * Whether its chats should pick up their sessions again at once on a new process: it crashed,
   * restarted, or stopped answering. One stopped for idle chats, or by the engine, waits.
   */
  get resumesChats(): boolean {
    return this.#stopped !== "idle" && this.#stopped !== "close";
  }

  /** Whether a planned restart retired it: new sessions start on a new process. */
  get retiring(): boolean {
    return this.#retiring;
  }

  /**
   * Counts a chat that's opening its session as on the process until `done` is called, once it
   * joined or failed: until then no idle neighbor and no failed open stops the process under it.
   */
  opening(): { done(): void } {
    this.#opening += 1;
    let open = true;
    return {
      done: () => {
        if (open) this.#opening -= 1;
        open = false;
      },
    };
  }

  /** Puts the chat's session on the process, with the handlers its events and requests go to. */
  join(sessionId: string, member: ProcessMember, handlers: DriverHandlers): void {
    this.#members.set(member, sessionId);
    this.routes.set(sessionId, handlers);
  }

  /** Takes the chat's session off the process, which keeps running. */
  leave(member: ProcessMember): void {
    const sessionId = this.#members.get(member);
    if (sessionId === undefined) return;
    this.#members.delete(member);
    this.routes.delete(sessionId);
    this.#turnEnded();
  }

  /** Stops the program when no chat's session is left on it. */
  async stopIfEmpty(): Promise<void> {
    if (this.#members.size === 0 && this.#opening === 0) await this.stop("close");
  }

  /** Stops the program when every chat on it is idle. */
  stopIfIdle(): void {
    const members = [...this.#members.keys()];
    if (this.closed || this.#opening > 0 || !members.every((member) => member.idle)) return;
    this.log({
      event: "chats.engine.idle_agent_stopped",
      agent: this.agentId,
      chats: members.length,
    });
    void this.stop("idle");
  }

  /** A chat's turn ended or left: a planned restart looks again. */
  turnEnded(): void {
    this.#turnEnded();
  }

  /** Settles once none of its chats has a turn with the agent. */
  noTurnRuns(): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    const check = () => {
      if (!this.#closed && [...this.#members.keys()].some((member) => member.running)) return;
      this.#turnsEnded.delete(check);
      resolve();
    };
    this.#turnsEnded.add(check);
    check();
    return promise;
  }

  retire(): void {
    this.#retiring = true;
  }

  /** Stops the program. Its chats' sessions stay saved, to be picked up again. */
  stop(reason: StopReason): Promise<void> {
    if (!this.#stopping) {
      this.#stopped = this.#closed ? null : reason;
      this.driver.close();
      this.#stopping = this.started.stop().then(() => undefined);
    }
    return this.#stopping;
  }

  #turnEnded(): void {
    for (const check of [...this.#turnsEnded]) check();
  }
}

/** A process's key: its agent and identity when shared, else its agent and chat. */
function processKey(agentId: string, agent: EngineAgent, chatId: string): string {
  const shared = agent.sharedProcess;
  if (!shared) return JSON.stringify([agentId, "chat", chatId]);
  const { account, version, command, args, env } = shared;
  const settings = Object.entries(env).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify([agentId, account, version, command, args, settings]);
}

/** The wait before the next start after `crashes` crashes in a row: it doubles each time. */
function crashWait(crashes: number, wait: RestartWait): number {
  return Math.min(wait.maxMs, wait.firstMs * 2 ** Math.max(0, crashes - 1));
}

/** Every agent process the engine runs. */
export class AgentProcesses {
  readonly #processes = new Map<string, Promise<AgentProcess>>();
  /** Crashes in a row of each shared process, and when the last was. */
  readonly #crashes = new Map<string, { count: number; at: number }>();

  constructor(
    private readonly options: {
      clientInfo: ClientInfo;
      log: EngineLog;
      restartWait?: RestartWait;
    },
  ) {}

  /**
   * Reuses a running process or starts one for the chat. Chats that ask at once wait
   * for the same start. Only the first chat supplies `cwd` for startup settings.
   */
  async process(
    agentId: string,
    agent: EngineAgent,
    chatId: string,
    cwd: string,
  ): Promise<AgentProcess> {
    const key = processKey(agentId, agent, chatId);
    for (;;) {
      const known = this.#processes.get(key);
      if (!known) break;
      const process = await known;
      if (!process.closed && !process.retiring) return process;
      if (this.#processes.get(key) === known) this.#processes.delete(key);
    }
    const starting = this.#start(key, agentId, agent, cwd);
    this.#processes.set(key, starting);
    starting.then(
      (process) =>
        void process.driver.closed.then(() => {
          if (this.#processes.get(key) === starting) this.#processes.delete(key);
          if (process.shared && process.crashed) this.#crashed(key, process);
        }),
      () => {
        if (this.#processes.get(key) === starting) this.#processes.delete(key);
      },
    );
    return starting;
  }

  /**
   * Restarts every process of the agent, as a new version needs. New sessions start on a new
   * process at once; each old one stops once none of its chats has a running turn.
   */
  async restart(agentId: string): Promise<void> {
    const retired: AgentProcess[] = [];
    for (const [key, known] of [...this.#processes]) {
      const process = await known.catch(() => null);
      if (process?.agentId !== agentId) continue;
      process.retire();
      if (this.#processes.get(key) === known) this.#processes.delete(key);
      retired.push(process);
    }
    await Promise.all(
      retired.map(async (process) => {
        await process.noTurnRuns();
        await process.stop("restart");
      }),
    );
  }

  /** Stops every process. */
  async close(): Promise<void> {
    const processes = await Promise.allSettled(this.#processes.values());
    this.#processes.clear();
    await Promise.all(
      processes.map((known) =>
        known.status === "fulfilled" ? known.value.stop("close") : undefined,
      ),
    );
  }

  async #start(
    key: string,
    agentId: string,
    agent: EngineAgent,
    cwd: string,
  ): Promise<AgentProcess> {
    const wait = this.#waitBeforeStart(key);
    if (wait > 0) {
      this.options.log({ event: "chats.engine.agent_restarting", agent: agentId, waitMs: wait });
      await sleep(wait);
    }
    const routes = new Map<string, DriverHandlers>();
    const handlers: DriverHandlers = {
      onEvent: (event) => routes.get(event.sessionId)?.onEvent(event),
      // A request for no session on it has no one to answer it.
      onPermission: async (request, signal) =>
        routes.get(request.sessionId)?.onPermission(request, signal) ?? "cancelled",
    };
    // The program connectAgent started last, which is the one that failed when it fails.
    const last = { ended: () => false };
    const start = async () => {
      last.ended = () => false;
      const watched = watchedOutput(await agent.start(cwd));
      last.ended = watched.ended;
      return watched.agent;
    };
    let connected: Awaited<ReturnType<typeof connectAgent>>;
    try {
      connected = await connectAgent(start, handlers, this.options.clientInfo);
    } catch (error) {
      if (last.ended()) throw new AgentQuitError();
      throw error;
    }
    return new AgentProcess(
      agentId,
      agent.sharedProcess !== undefined,
      connected.agent,
      connected.driver,
      routes,
      this.options.log,
      last.ended,
    );
  }

  #crashed(key: string, process: AgentProcess): void {
    const wait = this.options.restartWait ?? restartWait;
    const ran = Date.now() - process.startedAt;
    const last = this.#crashes.get(key);
    const count = !last || ran >= wait.steadyMs ? 1 : last.count + 1;
    this.#crashes.set(key, { count, at: Date.now() });
  }

  /** How long a start waits after the key's last crash. */
  #waitBeforeStart(key: string): number {
    const last = this.#crashes.get(key);
    if (!last) return 0;
    const wait = crashWait(last.count, this.options.restartWait ?? restartWait);
    return Math.max(0, last.at + wait - Date.now());
  }
}
