import { chmod, mkdir, rm } from "node:fs/promises";
import {
  chatsServicePlaces,
  chatsStatePlaces,
  writeTextFileAtomic,
  type ChatsServiceHealth,
} from "@nido/core";
import {
  AgentInstalls,
  ChatsEngine,
  ChatThreads,
  Uploads,
  SpeechInstalls,
  SpeechProcess,
  type AgentInstallsOptions,
  type EngineLogEvent,
  type SpeechInstallsOptions,
} from "@nido/chats/server";
import pkg from "../package.json";
import type { ChatsServiceAgent } from "./agents.js";
import { coreChatsHost } from "./host.js";
import { takeChatsServiceLock } from "./lock.js";
import { registerChatsRoutes } from "./routes.js";
import { listenChatsServer, type ChatsServer, type ChatsServerOptions } from "./server.js";

export type ChatsServiceOptions = ChatsServerOptions & {
  homePath: string;
  /** The Home's Chats state folder, from Core's `chatsStateFolder()`. */
  stateFolder: string;
  /** The agents it runs. None by default. */
  agents?: readonly ChatsServiceAgent[];
  /** Where the engine's log goes. JSON lines on stderr by default. */
  log?: (event: EngineLogEvent) => void;
  /** Where agents' adapters install from. Tests point them at their own registry and npm. */
  installs?: Pick<
    AgentInstallsOptions,
    "registryUrl" | "npmRegistry" | "stepTimeoutMs" | "startCheckTimeoutMs"
  >;
  /** Tests can supply a local catalog and download servers. */
  speech?: Omit<SpeechInstallsOptions, "stateFolder" | "release">;
};

export type ChatsService = {
  /** The socket, or the named pipe on Windows, the service answers on. */
  socket: string;
  engine: ChatsEngine;
  /** Stops answering, closes the engine, and removes the health file, the socket and the lock. */
  stop(): Promise<void>;
};

function logLine(event: EngineLogEvent): void {
  process.stderr.write(`${JSON.stringify(event)}\n`);
}

/**
 * Starts the Chats service for one Home: takes its lock, makes the engine on Core, and listens on
 * its socket. Throws `ChatsServiceRunningError` while another one runs.
 */
export async function startChatsService(options: ChatsServiceOptions): Promise<ChatsService> {
  const folder = chatsStatePlaces(options.stateFolder).service;
  const places = chatsServicePlaces(folder);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const releaseLock = await takeChatsServiceLock(places.lock);

  const agents = options.agents ?? [];
  const agent = (id: string) => agents.find((each) => each.id === id)?.agent;
  const host = coreChatsHost(options.homePath, options.stateFolder);
  const clientInfo = { name: "nido-chats", title: "Nido Chats", version: pkg.version };
  const log = options.log ?? logLine;
  const engine = new ChatsEngine({
    host,
    agent,
    clientInfo,
    log,
  });
  const threads = new ChatThreads({ engine, host, hasAgent: (id) => agent(id) !== undefined });
  const installs = new AgentInstalls({
    ...options.installs,
    stateFolder: options.stateFolder,
    clientInfo,
    programEnv: async (id) => (await agents.find((each) => each.id === id)?.programEnv?.()) ?? null,
  });
  const speech: SpeechInstalls = new SpeechInstalls({
    ...options.speech,
    stateFolder: options.stateFolder,
    release: (modelId) => speechProcess.release(modelId),
  });
  const speechProcess = new SpeechProcess({
    model: () => speech.inUse(),
    log: options.log ?? logLine,
  });
  // The lock is held, so no install runs: an install's temporary folder here is from one that
  // stopped part way.
  await Promise.all([installs.removeLeftovers(), speech.removeLeftovers()]).catch(() => {});
  const uploads = new Uploads(chatsStatePlaces(options.stateFolder).uploads, log);
  await uploads.start();
  const health: ChatsServiceHealth = {
    schema: "nido.chats-service-health.v1",
    pid: process.pid,
    startedAt: new Date().toISOString(),
    socket: places.socket,
  };
  const unix = process.platform !== "win32";

  let server: ChatsServer;
  try {
    // The lock is held, so a socket file left here is from a service that's gone.
    if (unix) await rm(places.socket, { force: true });
    server = await listenChatsServer(
      places.socket,
      () => health,
      (app) => registerChatsRoutes(app, { threads, agents, installs, uploads, speech }),
      { dateHeader: options.dateHeader },
    );
    try {
      if (unix) await chmod(places.socket, 0o600);
      await writeTextFileAtomic(places.health, `${JSON.stringify(health, null, 2)}\n`);
    } catch (error) {
      await server.close().catch(() => undefined);
      throw error;
    }
  } catch (error) {
    await releaseLock();
    throw error;
  }

  let stopped: Promise<void> | undefined;
  return {
    socket: places.socket,
    engine,
    stop() {
      stopped ??= (async () => {
        try {
          uploads.close();
          await server.close();
          await Promise.all([installs.close(), speech.close()]);
          await speechProcess.close();
          await engine.close();
          await threads.close();
        } finally {
          await rm(places.health, { force: true });
          if (unix) await rm(places.socket, { force: true });
          await releaseLock();
        }
      })();
      return stopped;
    },
  };
}
