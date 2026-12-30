import {
  AgentIdSchema,
  AgentInstallBodySchema,
  ChangeThreadBodySchema,
  ChatsEventsQuerySchema,
  ConversationIdSchema,
  FolderCheckBodySchema,
  ItemIdSchema,
  KeySchema,
  NewThreadBodySchema,
  RequestAnswerBodySchema,
  SendMessageBodySchema,
  TimelineQuerySchema,
  type AgentInstallAnswer,
  type AgentListAnswer,
  type ChatsEvent,
} from "@nido/chats/contract";
import {
  ChatsRequestError,
  type AgentInstalls,
  type ChatThreads,
  type Uploads,
  type Dictations,
  type Favorites,
  type SpeechInstalls,
} from "@nido/chats/server";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { ChatsServiceAgent } from "./agents.js";
import { registerAttachmentsRoute } from "./attachments-route.js";
import { checked } from "./checked.js";
import { registerFavoritesRoutes } from "./favorites-routes.js";
import { registerSearchRoute } from "./search-route.js";
import { registerQueueRoutes } from "./queue-routes.js";
import { registerRetryRoute } from "./retry-route.js";
import { registerSpeechRoutes } from "./speech-routes.js";

type ChatsRoutesOptions = {
  threads: ChatThreads;
  agents: readonly ChatsServiceAgent[];
  favorites: Favorites;
  installs: AgentInstalls;
  uploads: Uploads;
  speech: SpeechInstalls;
  dictations: Dictations;
};

const NestParamsSchema = z.strictObject({ nestId: z.string().min(1).max(200) });
const ThreadParamsSchema = NestParamsSchema.extend({ id: ConversationIdSchema });
const RequestParamsSchema = ThreadParamsSchema.extend({ requestId: KeySchema });
const AgentParamsSchema = z.strictObject({ agentId: AgentIdSchema });
const StepParamsSchema = ThreadParamsSchema.extend({ stepId: ItemIdSchema });

/** How long the browser waits before it reconnects after the stream drops. */
const retryMs = 2_000;
/** Comment lines that keep an idle stream open. */
const heartbeatMs = 25_000;

/**
 * The service uses the same paths as the API. Each Nest has chats under
 * `/v1/nests/:nestId/chats/`. The Home shares agents at `/v1/chats/agents`
 * and favorites at `/v1/chats/favorites`.
 */
export function registerChatsRoutes(
  app: FastifyInstance,
  { threads, agents, favorites, installs, uploads, speech, dictations }: ChatsRoutesOptions,
) {
  const nestPath = "/v1/nests/:nestId/chats";

  app.get(`${nestPath}/threads`, async (request) => {
    const { nestId } = checked(NestParamsSchema, request.params);
    return { threads: await threads.list(nestId) };
  });

  app.post(`${nestPath}/threads`, async (request) => {
    const { nestId } = checked(NestParamsSchema, request.params);
    return threads.create(nestId, checked(NewThreadBodySchema, request.body));
  });

  app.post(`${nestPath}/folders`, async (request) => {
    const { nestId } = checked(NestParamsSchema, request.params);
    return threads.checkFolder(nestId, checked(FolderCheckBodySchema, request.body));
  });

  app.get(`${nestPath}/threads/:id`, async (request) => {
    const { nestId, id } = checked(ThreadParamsSchema, request.params);
    return { thread: await threads.head(nestId, id) };
  });

  app.patch(`${nestPath}/threads/:id`, async (request) => {
    const { nestId, id } = checked(ThreadParamsSchema, request.params);
    return {
      thread: await threads.change(nestId, id, checked(ChangeThreadBodySchema, request.body)),
    };
  });

  app.get(`${nestPath}/threads/:id/options`, async (request) => {
    const { nestId, id } = checked(ThreadParamsSchema, request.params);
    return threads.threadOptions(nestId, id);
  });

  app.get(`${nestPath}/threads/:id/timeline`, async (request) => {
    const { nestId, id } = checked(ThreadParamsSchema, request.params);
    return threads.timeline(nestId, id, checked(TimelineQuerySchema, request.query));
  });

  registerSearchRoute(app, threads);
  registerAttachmentsRoute(app, uploads);
  registerFavoritesRoutes(app, favorites);
  registerSpeechRoutes(app, speech, dictations);

  app.get(`${nestPath}/threads/:id/steps/:stepId`, async (request) => {
    const { nestId, id, stepId } = checked(StepParamsSchema, request.params);
    return threads.step(nestId, id, stepId);
  });

  app.post(`${nestPath}/threads/:id/messages`, async (request) => {
    const { nestId, id } = checked(ThreadParamsSchema, request.params);
    return threads.send(nestId, id, checked(SendMessageBodySchema, request.body));
  });

  registerRetryRoute(app, threads);
  registerQueueRoutes(app, threads);

  app.post(`${nestPath}/threads/:id/stop`, async (request) => {
    const { nestId, id } = checked(ThreadParamsSchema, request.params);
    return threads.stop(nestId, id);
  });

  app.post(`${nestPath}/threads/:id/requests/:requestId`, async (request) => {
    const { nestId, id, requestId } = checked(RequestParamsSchema, request.params);
    const { answer } = checked(RequestAnswerBodySchema, request.body);
    return threads.answer(nestId, id, requestId, answer);
  });

  app.get(`${nestPath}/events`, async (request, reply) => {
    const { nestId } = checked(NestParamsSchema, request.params);
    const query = checked(ChatsEventsQuerySchema, request.query);
    return followEvents(reply, query.after, (send) => threads.follow(nestId, query, send));
  });

  app.get("/v1/chats/agents", async (): Promise<AgentListAnswer> => {
    const summary = async (agent: ChatsServiceAgent) => ({
      ...(await agent.summary()),
      adapter: await installs.adapter(agent.id),
    });
    return { agents: await Promise.all(agents.map(summary)) };
  });

  app.get("/v1/chats/agents/:agentId/options", async (request) => {
    const { agentId } = checked(AgentParamsSchema, request.params);
    return threads.agentOptions(agentId);
  });

  /** `agentId`'s adapter, or `agent-not-found` for an agent Chats doesn't install. */
  const installable = async (agentId: string) => {
    const adapter = await installs.adapter(agentId);
    if (adapter === null) {
      throw new ChatsRequestError("agent-not-found", "Agent not found.");
    }
    return adapter;
  };

  /** One of the service's agents, or `agent-not-found`. */
  const knownAgent = (params: unknown): string => {
    const { agentId } = checked(AgentParamsSchema, params);
    if (!agents.some(({ id }) => id === agentId)) {
      throw new ChatsRequestError("agent-not-found", "Agent not found.");
    }
    return agentId;
  };

  // Starts installing the agent's adapter, or joins the install already running, and answers once
  // it downloads or has ended: the steps follow as events. An install that found the listed version
  // in place sends none, so the answer's `installed` is how its asker learns it ended.
  app.post("/v1/chats/agents/:agentId/install", async (request): Promise<AgentInstallAnswer> => {
    const agentId = knownAgent(request.params);
    const body = checked(AgentInstallBodySchema, request.body ?? {});
    // Only Nido's screens mark their requests; anything else counts as an agent.
    await installs.install(agentId, body.fromScreen ? "screen" : "agent");
    return { adapter: await installable(agentId) };
  });

  // Every install's steps and end, for the whole Home, starting with the latest step of each one
  // running now. A reconnect gets those again; the agents list says how the others ended.
  app.get("/v1/chats/agents/events", async (_request, reply) => {
    reply.hijack();
    const response = reply.raw;
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    });
    response.write(`retry: ${retryMs}\n\n`);
    const heartbeat = setInterval(() => response.write(": ping\n\n"), heartbeatMs);
    heartbeat.unref();
    const unfollow = installs.follow((event) => {
      response.write(`event: install\ndata: ${JSON.stringify(event)}\n\n`);
    });
    // Reuse the agent event stream because browsers limit concurrent connections to one origin.
    const unfollowSpeech = speech.follow((event) => {
      response.write(`event: speech-install\ndata: ${JSON.stringify(event)}\n\n`);
    });
    const unfollowFavorites = favorites.follow((answer) => {
      response.write(`event: favorites\ndata: ${JSON.stringify(answer)}\n\n`);
    });
    const finish = () => {
      clearInterval(heartbeat);
      unfollow();
      unfollowSpeech();
      unfollowFavorites();
    };
    response.on("close", finish);
    if (response.destroyed) finish();
  });

  // Cancels the agent's install and answers once it has stopped and left nothing behind.
  app.delete("/v1/chats/agents/:agentId/install", async (request): Promise<AgentInstallAnswer> => {
    const agentId = knownAgent(request.params);
    await installable(agentId);
    await installs.cancel(agentId);
    return { adapter: await installable(agentId) };
  });
}

/**
 * Answers with the events `follow` sends, as server-sent `chats` events. Each event's ID is the last
 * number of every chat so far (`CONV-…:12,CONV-…:4`), so a browser that reconnects sends it back as
 * `Last-Event-ID` and gets what it missed.
 */
async function followEvents(
  reply: FastifyReply,
  after: Record<string, number>,
  follow: (send: (event: ChatsEvent) => void) => Promise<() => void>,
): Promise<void> {
  const seen = new Map(Object.entries(after));
  const position = () => [...seen].map(([thread, seq]) => `${thread}:${seq}`).join(",");
  // Events sent before the stream opens wait here, so an error can still answer as an error.
  const waiting: ChatsEvent[] = [];
  let write = (event: ChatsEvent) => void waiting.push(event);
  const unfollow = await follow((event) => write(event));

  reply.hijack();
  const response = reply.raw;
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    "x-accel-buffering": "no",
  });
  response.write(`retry: ${retryMs}\n${seen.size ? `id: ${position()}\n` : ""}\n`);
  const heartbeat = setInterval(() => response.write(": ping\n\n"), heartbeatMs);
  heartbeat.unref();
  write = (event) => {
    seen.set(event.thread, event.seq);
    response.write(`id: ${position()}\nevent: chats\ndata: ${JSON.stringify(event)}\n\n`);
  };
  for (const event of waiting.splice(0)) write(event);

  const finish = () => {
    clearInterval(heartbeat);
    unfollow();
  };
  response.on("close", finish);
  if (response.destroyed) finish();
}
