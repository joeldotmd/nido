import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import type {
  AgentAdapter,
  AgentInstallEvent,
  InstallAsker,
  InstallEnd,
  InstallFailureReason,
  InstallStep,
} from "../../contract";
import type { ClientInfo } from "../acp/v1";
import { ChatsRequestError } from "../threads/request-error";
import {
  installAdapter,
  installedAdapterCommand,
  type InstallFailure,
  type InstallResult,
} from "./adapter-install";
import { currentAdapter } from "./installed-adapters";
import { readSavedRegistry } from "./registry";
import { listedAdapter, supportedAgent } from "./supported-agents";

// The agents' adapters as the service offers them: what each agent has installed, the version the
// ACP Registry lists, and the installs running now. A person's screen and an agent using the API
// install through the same calls, with the same checks.

export type AgentInstallsOptions = {
  /** The Chats state folder, from `chatsStateFolder`. */
  stateFolder: string;
  /** How Chats introduces itself to an adapter in its start check. */
  clientInfo: ClientInfo;
  /**
   * What an agent's adapter needs to find its own program, such as its path; null when the
   * program isn't on this computer.
   */
  programEnv(agentId: string): Promise<Record<string, string> | null>;
  /** The ACP Registry's and npm's addresses. Tests pass their own server's. */
  registryUrl?: string;
  npmRegistry?: string;
  stepTimeoutMs?: number;
  startCheckTimeoutMs?: number;
};

/** An install that is running, with the event of its latest step. */
type Running = {
  stop: AbortController;
  result: Promise<InstallResult>;
  latest: AgentInstallEvent;
  /** Whether followers have heard of it: only once it downloads. */
  announced: boolean;
  /** Settles once followers have heard of it, or once it has ended. */
  begun: PromiseWithResolvers<void>;
};

type Follower = (event: AgentInstallEvent) => void;

/** The adapters Chats installs into its state folder, for the whole Home. */
export class AgentInstalls {
  readonly #running = new Map<string, Running>();
  readonly #followers = new Set<Follower>();

  constructor(private readonly options: AgentInstallsOptions) {}

  /**
   * `agentId`'s adapter, or null for an agent Chats doesn't install. Only a version recorded in
   * `agents.json` whose folder Chats can start counts as installed, so Install writes any other again. The listed version comes from the saved registry copy, so
   * this never reaches the network.
   */
  async adapter(agentId: string): Promise<AgentAdapter | null> {
    if (supportedAgent(agentId) === null) return null;
    const places = chatsStatePlaces(this.options.stateFolder);
    // Check before reading the files. If the install finishes during those reads, the files may
    // still show the old version or no installation at all.
    const installing = this.#running.has(agentId);
    const [recorded, command, registry] = await Promise.all([
      currentAdapter(places.agents, agentId),
      installedAdapterCommand(this.options.stateFolder, agentId),
      readSavedRegistry(places.registry),
    ]);
    const current = command === null ? null : recorded;
    const listed = registry === null ? null : listedAdapter(agentId, registry);
    const installed = current === null ? "not-installed" : "installed";
    return {
      state: installing ? "installing" : installed,
      version: current?.version ?? null,
      listedVersion: listed?.ok ? listed.adapter.version : null,
      installedAt: current?.installedAt ?? null,
      askedBy: current?.askedBy ?? null,
    };
  }

  /**
   * Starts installing the adapter the registry lists for `agentId`, or joins the install already
   * running. It answers once the install is downloading or has ended, so whoever asked can read
   * how it ended from the agents list when no event follows; the install goes on by itself. Refused,
   * before any download, for an agent off the supported list and for an agent whose program is
   * missing.
   * `askedBy` is recorded with the version installed; a request that joins keeps the first one's.
   * Followers hear of an install once it starts downloading, so one that finds the listed version
   * already in place installs nothing and sends no event. A failure or a cancel before then sends
   * only its end.
   */
  async install(agentId: string, askedBy: InstallAsker): Promise<void> {
    const joined = this.#running.get(agentId);
    if (joined) return joined.begun.promise;
    const agent = supportedAgent(agentId);
    if (agent === null) {
      throw new ChatsRequestError("agent-not-found", `Chats has no agent "${agentId}".`);
    }
    const programEnv = await this.options.programEnv(agentId);
    if (programEnv === null) {
      throw new ChatsRequestError(
        "program-not-installed",
        `Unable to install: \`${agent.program}\` isn't installed on this computer`,
      );
    }
    // Checked again: another request may have started it while the program was looked for.
    const joinedLate = this.#running.get(agentId);
    if (joinedLate) return joinedLate.begun.promise;
    const stop = new AbortController();
    const started = Date.now();
    const event = <Type extends AgentInstallEvent["type"]>(type: Type) => ({
      type,
      agentId,
      startedAt: new Date(started).toISOString(),
      elapsedMs: Math.max(0, Date.now() - started),
      askedBy,
    });
    const step = (installStep: InstallStep) => {
      running.latest = { ...event("install-step"), step: installStep };
      if (installStep.kind === "finding-version") return;
      running.announced = true;
      this.#send(running.latest);
      running.begun.resolve();
    };
    // `installAdapter` reports its first step before it returns, so `running` is in place first.
    const done = Promise.withResolvers<InstallResult>();
    const running: Running = {
      stop,
      result: done.promise,
      latest: { ...event("install-step"), step: { kind: "finding-version" } },
      announced: false,
      begun: Promise.withResolvers<void>(),
    };
    this.#running.set(agentId, running);
    void installAdapter({
      stateFolder: this.options.stateFolder,
      agentId,
      clientInfo: this.options.clientInfo,
      programEnv,
      registryUrl: this.options.registryUrl,
      npmRegistry: this.options.npmRegistry,
      stepTimeoutMs: this.options.stepTimeoutMs,
      startCheckTimeoutMs: this.options.startCheckTimeoutMs,
      signal: stop.signal,
      askedBy,
      onStep: step,
    }).then(done.resolve);
    void running.result.then((result) => {
      if (this.#running.get(agentId) === running) this.#running.delete(agentId);
      // The listed version was already in place: nothing was installed, so nothing is said.
      if (running.announced || !result.ok) {
        this.#send({ ...event("install-ended"), end: installEnd(result) });
      }
      running.begun.resolve();
    });
    return running.begun.promise;
  }

  /**
   * Sends every install's steps and end to `follower`, starting with the latest step of each one
   * running now. Returns the call that stops following.
   */
  follow(follower: Follower): () => void {
    for (const running of this.#running.values()) {
      if (running.announced) follower(running.latest);
    }
    this.#followers.add(follower);
    return () => this.#followers.delete(follower);
  }

  #send(event: AgentInstallEvent): void {
    for (const follower of this.#followers) follower(event);
  }

  /**
   * Cancels `agentId`'s running install and waits for it to end. Nothing running: nothing to do.
   * Refused for an agent off the supported list, as `install` is.
   */
  async cancel(agentId: string): Promise<void> {
    if (supportedAgent(agentId) === null) {
      throw new ChatsRequestError("agent-not-found", `Chats has no agent "${agentId}".`);
    }
    const running = this.#running.get(agentId);
    if (!running) return;
    running.stop.abort();
    await running.result;
  }

  /**
   * Removes the temporary folders of installs that were stopped part way, such as by a crash or a
   * restart. Run as the service starts, before any install: none of them is running then.
   */
  async removeLeftovers(): Promise<void> {
    const agentsFolder = path.dirname(chatsStatePlaces(this.options.stateFolder).agents);
    const agents = await readdir(agentsFolder, { withFileTypes: true }).catch(() => []);
    await Promise.all(
      agents
        .filter((entry) => entry.isDirectory())
        .map(async (agent) => {
          const folder = path.join(agentsFolder, agent.name);
          const entries = await readdir(folder).catch(() => []);
          const leftovers = entries.filter((name) => name.startsWith(".install-"));
          await Promise.all(
            leftovers.map((name) => rm(path.join(folder, name), { recursive: true, force: true })),
          );
        }),
    );
  }

  /** Cancels every running install and waits for them to end, as the service stops. */
  async close(): Promise<void> {
    await Promise.all([...this.#running.keys()].map((agentId) => this.cancel(agentId)));
  }
}

/** How an install ended, as the events say it. */
function installEnd(result: InstallResult): InstallEnd {
  if (result.ok) return { kind: "installed", version: result.adapter.version };
  if (result.failure.kind === "canceled") return { kind: "canceled" };
  return { kind: "failed", reason: failureReason(result.failure) };
}

function failureReason(failure: InstallFailure): InstallFailureReason {
  switch (failure.kind) {
    case "registry":
      if (failure.failure.kind === "unreachable" || failure.failure.kind === "timeout") {
        return failure.failure.kind;
      }
      return "registry-refused";
    // Refused before the install started, so never sent.
    case "not-supported":
    case "canceled":
      return "failed";
    default:
      return failure.kind;
  }
}
