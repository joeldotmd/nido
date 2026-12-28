import type { IncomingMessage } from "node:http";
import {
  AgentIdSchema,
  AgentInstallAnswerSchema,
  AgentInstallBodySchema,
  AgentListAnswerSchema,
  AgentOptionsAnswerSchema,
  ChangeThreadBodySchema,
  ChatsEventsQuerySchema,
  ChatsLimits,
  ConversationIdSchema,
  FolderCheckAnswerSchema,
  FolderCheckBodySchema,
  ItemIdSchema,
  KeySchema,
  NewThreadAnswerSchema,
  NewThreadBodySchema,
  RequestAnswerBodySchema,
  RequestAnsweredSchema,
  SendMessageAnswerSchema,
  SendMessageBodySchema,
  StopAnswerSchema,
  ThreadAnswerSchema,
  ThreadListAnswerSchema,
  TimelineQuerySchema,
  StepAnswerSchema,
  TimelineWindowSchema,
} from "@nido/chats/contract";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { UploadStalledError } from "./chats-byte-body.js";
import {
  ChatsServiceUnavailableError,
  readText,
  type ChatsServiceAnswer,
  type ChatsServiceClient,
} from "./chats-service-client.js";
import { registerChatsAttachmentsRoute } from "./chats-attachments-route.js";
import { acceptByteBodies } from "./chats-byte-body.js";
import { registerChatsSearchRoute } from "./chats-search-route.js";
import { registerChatsQueueRoutes } from "./chats-queue-routes.js";
import { registerChatsRetryRoute } from "./chats-retry-route.js";
import { registerChatsSpeechRoutes } from "./chats-speech-routes.js";
import { withRegisteredNest } from "./registered-nest.js";
import { routeAction } from "./route-actions.js";

export type PassToChats = (
  reply: FastifyReply,
  nestId: string,
  send: () => Promise<ChatsServiceAnswer>,
  schema: z.ZodType,
) => Promise<unknown>;

type ChatsRoutesOptions = {
  homePath: string;
  chats: ChatsServiceClient;
};

const NestParamsSchema = z.strictObject({ nestId: z.string().min(1).max(200) });
const ThreadParamsSchema = NestParamsSchema.extend({ id: ConversationIdSchema });
const RequestParamsSchema = ThreadParamsSchema.extend({ requestId: KeySchema });
const AgentParamsSchema = z.strictObject({ agentId: AgentIdSchema });
const StepParamsSchema = ThreadParamsSchema.extend({ stepId: ItemIdSchema });

/** What the service answers when it can't do a request. Its code passes on to the browser. */
const ServiceErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.string().regex(/^[a-z-]{1,64}$/),
    message: z.string().max(ChatsLimits.labelChars).optional(),
  }),
});

const notRunning = { error: { code: "chats-not-running", message: "Chats isn't running." } };
const invalidRequest = {
  error: { code: "invalid-request", message: "Invalid request." },
};
const badAnswer = {
  error: { code: "chats-bad-answer", message: "Invalid response from Chats." },
};

/** Answers 400 `invalid-request` unless `value` matches `schema`. */
export function checked<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
  reply: FastifyReply,
): z.output<Schema> | null {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  void reply.code(400).send(invalidRequest);
  return null;
}

/**
 * Sends the service's answer on, once `schema` has checked it, so only the contract's fields reach
 * the browser. An error passes on with its code and status, and a failure inside the service as
 * 500 `internal-error`; anything else is a bad answer.
 */
function passOn(reply: FastifyReply, { status, body }: ChatsServiceAnswer, schema: z.ZodType) {
  if (status === 200) {
    const answer = schema.safeParse(body);
    return answer.success ? reply.send(answer.data) : reply.code(502).send(badAnswer);
  }
  const error = ServiceErrorSchema.safeParse(body);
  if (status >= 400 && status < 500 && error.success) return reply.code(status).send(error.data);
  // A failure inside the service, with no message, as the API's other routes answer one.
  if (status === 500 && error.success && error.data.error.code === "internal-error") {
    return reply.code(500).send({ error: { code: "internal-error" } });
  }
  return reply.code(502).send(badAnswer);
}

/** Runs `request` against the service, or answers 503 `chats-not-running` when it isn't there. */
async function withService<Result>(
  reply: FastifyReply,
  request: () => Promise<Result>,
): Promise<Result | FastifyReply> {
  try {
    return await request();
  } catch (error) {
    if (error instanceof ChatsServiceUnavailableError) return reply.code(503).send(notRunning);
    // Browsers may automatically retry the upload after a 408.
    if (error instanceof UploadStalledError) {
      return reply.code(409).send({ error: { code: "upload-stalled", message: error.message } });
    }
    throw error;
  }
}

const segment = encodeURIComponent;

/**
 * Chats' routes: a Nest's chats under `/v1/nests/:nestId/chats/`, and the agents under
 * `/v1/chats/agents`. Each checks its request with the contract's schemas and passes it to the
 * Chats service over its socket, which runs the agents, so a restart of the API leaves them
 * running. Without the service they answer 503 `chats-not-running`.
 */
export async function registerChatsRoutes(
  app: FastifyInstance,
  { homePath, chats }: ChatsRoutesOptions,
): Promise<void> {
  // Open streams would keep `app.close()` waiting, so end them first.
  const streams = new Set<IncomingMessage>();
  app.addHook("preClose", async () => {
    for (const stream of streams) stream.destroy();
  });

  const nestRoute = (nestId: string) => `/v1/nests/${segment(nestId)}/chats`;
  const threadRoute = (nestId: string, id: string) => `${nestRoute(nestId)}/threads/${segment(id)}`;

  /** Passes a request about one Nest's chats on, once the Nest is known. */
  const pass: PassToChats = (reply, nestId, send, schema) =>
    withRegisteredNest(homePath, nestId, reply, () =>
      withService(reply, async () => passOn(reply, await send(), schema)),
    );

  app.get("/v1/nests/:nestId/chats/threads", routeAction("chats.read"), async (request, reply) => {
    const params = checked(NestParamsSchema, request.params, reply);
    if (!params) return reply;
    const path = `${nestRoute(params.nestId)}/threads`;
    return pass(reply, params.nestId, () => chats.send("GET", path), ThreadListAnswerSchema);
  });

  app.post(
    "/v1/nests/:nestId/chats/threads",
    { ...routeAction("chats.change"), bodyLimit: ChatsLimits.messageBodyBytes },
    async (request, reply) => {
      const params = checked(NestParamsSchema, request.params, reply);
      const body = params && checked(NewThreadBodySchema, request.body, reply);
      if (!params || !body) return reply;
      const path = `${nestRoute(params.nestId)}/threads`;
      return pass(
        reply,
        params.nestId,
        () => chats.send("POST", path, body),
        NewThreadAnswerSchema,
      );
    },
  );

  app.post(
    "/v1/nests/:nestId/chats/folders",
    routeAction("chats.change"),
    async (request, reply) => {
      const params = checked(NestParamsSchema, request.params, reply);
      const body = params && checked(FolderCheckBodySchema, request.body, reply);
      if (!params || !body) return reply;
      const path = `${nestRoute(params.nestId)}/folders`;
      return pass(
        reply,
        params.nestId,
        () => chats.send("POST", path, body),
        FolderCheckAnswerSchema,
      );
    },
  );

  app.get(
    "/v1/nests/:nestId/chats/threads/:id",
    routeAction("chats.read"),
    async (request, reply) => {
      const params = checked(ThreadParamsSchema, request.params, reply);
      if (!params) return reply;
      const path = threadRoute(params.nestId, params.id);
      return pass(reply, params.nestId, () => chats.send("GET", path), ThreadAnswerSchema);
    },
  );

  app.patch(
    "/v1/nests/:nestId/chats/threads/:id",
    routeAction("chats.change"),
    async (request, reply) => {
      const params = checked(ThreadParamsSchema, request.params, reply);
      const body = params && checked(ChangeThreadBodySchema, request.body, reply);
      if (!params || !body) return reply;
      const path = threadRoute(params.nestId, params.id);
      return pass(reply, params.nestId, () => chats.send("PATCH", path, body), ThreadAnswerSchema);
    },
  );

  app.get(
    "/v1/nests/:nestId/chats/threads/:id/options",
    routeAction("chats.read"),
    async (request, reply) => {
      const params = checked(ThreadParamsSchema, request.params, reply);
      if (!params) return reply;
      const path = `${threadRoute(params.nestId, params.id)}/options`;
      return pass(reply, params.nestId, () => chats.send("GET", path), AgentOptionsAnswerSchema);
    },
  );

  app.get(
    "/v1/nests/:nestId/chats/threads/:id/timeline",
    routeAction("chats.read"),
    async (request, reply) => {
      const params = checked(ThreadParamsSchema, request.params, reply);
      const query = params && checked(TimelineQuerySchema, request.query, reply);
      if (!params || !query) return reply;
      const search = new URLSearchParams({ limit: String(query.limit) });
      if (query.before !== undefined) search.set("before", query.before);
      const path = `${threadRoute(params.nestId, params.id)}/timeline?${search}`;
      return pass(reply, params.nestId, () => chats.send("GET", path), TimelineWindowSchema);
    },
  );

  registerChatsSearchRoute(app, chats, pass);
  await app.register(async (scope) => {
    acceptByteBodies(scope);
    registerChatsAttachmentsRoute(scope, chats, pass);
    registerChatsSpeechRoutes(scope, chats, (reply, send, schema) =>
      withService(reply, async () => passOn(reply, await send(), schema)),
    );
  });

  app.get(
    "/v1/nests/:nestId/chats/threads/:id/steps/:stepId",
    routeAction("chats.read"),
    async (request, reply) => {
      const params = checked(StepParamsSchema, request.params, reply);
      if (!params) return reply;
      const path = `${threadRoute(params.nestId, params.id)}/steps/${segment(params.stepId)}`;
      return pass(reply, params.nestId, () => chats.send("GET", path), StepAnswerSchema);
    },
  );

  app.post(
    "/v1/nests/:nestId/chats/threads/:id/messages",
    { ...routeAction("chats.change"), bodyLimit: ChatsLimits.messageBodyBytes },
    async (request, reply) => {
      const params = checked(ThreadParamsSchema, request.params, reply);
      const body = params && checked(SendMessageBodySchema, request.body, reply);
      if (!params || !body) return reply;
      const path = `${threadRoute(params.nestId, params.id)}/messages`;
      return pass(
        reply,
        params.nestId,
        () => chats.send("POST", path, body),
        SendMessageAnswerSchema,
      );
    },
  );

  registerChatsRetryRoute(app, chats, pass);
  registerChatsQueueRoutes(app, chats, pass);

  app.post(
    "/v1/nests/:nestId/chats/threads/:id/stop",
    routeAction("chats.change"),
    async (request, reply) => {
      const params = checked(ThreadParamsSchema, request.params, reply);
      if (!params) return reply;
      const path = `${threadRoute(params.nestId, params.id)}/stop`;
      return pass(reply, params.nestId, () => chats.send("POST", path, {}), StopAnswerSchema);
    },
  );

  app.post(
    "/v1/nests/:nestId/chats/threads/:id/requests/:requestId",
    routeAction("chats.change"),
    async (request, reply) => {
      const params = checked(RequestParamsSchema, request.params, reply);
      const body = params && checked(RequestAnswerBodySchema, request.body, reply);
      if (!params || !body) return reply;
      const path = `${threadRoute(params.nestId, params.id)}/requests/${segment(params.requestId)}`;
      return pass(
        reply,
        params.nestId,
        () => chats.send("POST", path, body),
        RequestAnsweredSchema,
      );
    },
  );

  app.get("/v1/nests/:nestId/chats/events", routeAction("chats.read"), async (request, reply) => {
    const params = checked(NestParamsSchema, request.params, reply);
    if (!params) return reply;
    const search = eventsSearch(request.query, request.headers["last-event-id"]);
    if (!search) return reply.code(400).send(invalidRequest);
    const path = `${nestRoute(params.nestId)}/events?${search}`;
    return withRegisteredNest(homePath, params.nestId, reply, () =>
      withService(reply, async () => {
        const upstream = await chats.stream(path);
        if (upstream.statusCode === 200) return relay(reply, upstream, streams);
        const text = await readText(upstream);
        return passOn(
          reply,
          { status: upstream.statusCode ?? 502, body: parseJson(text) },
          z.never(),
        );
      }),
    );
  });

  app.get("/v1/chats/agents", routeAction("agents.read"), async (_request, reply) =>
    withService(reply, async () =>
      passOn(reply, await chats.send("GET", "/v1/chats/agents"), AgentListAnswerSchema),
    ),
  );

  app.get("/v1/chats/agents/events", routeAction("agents.read"), async (_request, reply) =>
    withService(reply, async () => {
      const upstream = await chats.stream("/v1/chats/agents/events");
      if (upstream.statusCode === 200) return relay(reply, upstream, streams);
      const text = await readText(upstream);
      return passOn(
        reply,
        { status: upstream.statusCode ?? 502, body: parseJson(text) },
        z.never(),
      );
    }),
  );

  app.get(
    "/v1/chats/agents/:agentId/options",
    routeAction("agents.read"),
    async (request, reply) => {
      const params = checked(AgentParamsSchema, request.params, reply);
      if (!params) return reply;
      const path = `/v1/chats/agents/${segment(params.agentId)}/options`;
      return withService(reply, async () =>
        passOn(reply, await chats.send("GET", path), AgentOptionsAnswerSchema),
      );
    },
  );

  const installRoute = (agentId: string) => `/v1/chats/agents/${segment(agentId)}/install`;

  app.post(
    "/v1/chats/agents/:agentId/install",
    routeAction("agents.install"),
    async (request, reply) => {
      const params = checked(AgentParamsSchema, request.params, reply);
      const body = params && checked(AgentInstallBodySchema, request.body ?? {}, reply);
      if (!params || !body) return reply;
      const path = installRoute(params.agentId);
      return withService(reply, async () =>
        passOn(reply, await chats.send("POST", path, body), AgentInstallAnswerSchema),
      );
    },
  );

  app.delete(
    "/v1/chats/agents/:agentId/install",
    routeAction("agents.install"),
    async (request, reply) => {
      const params = checked(AgentParamsSchema, request.params, reply);
      if (!params) return reply;
      const path = installRoute(params.agentId);
      return withService(reply, async () =>
        passOn(reply, await chats.send("DELETE", path), AgentInstallAnswerSchema),
      );
    },
  );
}

const EventsSearchSchema = z.strictObject({ threads: z.string(), after: z.string().optional() });

/**
 * The query to follow the chats `query` names, or null when it doesn't read. A browser that
 * reconnects sends its last event's ID, which holds each chat's last number: it replaces `after`.
 */
function eventsSearch(query: unknown, lastEventId: unknown): URLSearchParams | null {
  const asked = EventsSearchSchema.safeParse(query);
  if (!asked.success || !ChatsEventsQuerySchema.safeParse(asked.data).success) return null;
  const { threads } = asked.data;
  const resumed =
    typeof lastEventId === "string" &&
    ChatsEventsQuerySchema.safeParse({ threads, after: lastEventId }).success
      ? lastEventId
      : undefined;
  const after = resumed ?? asked.data.after;
  return new URLSearchParams(after ? { threads, after } : { threads });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Passes the service's event stream on to the browser as it arrives. The stream ends when either
 * side goes: a browser that leaves closes it at the service, and a service that stops ends it here,
 * so the browser reconnects with its last event's ID.
 */
function relay(reply: FastifyReply, upstream: IncomingMessage, streams: Set<IncomingMessage>) {
  reply.hijack();
  const response = reply.raw;
  streams.add(upstream);
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const finish = () => {
    streams.delete(upstream);
    upstream.destroy();
    response.end();
  };
  upstream.on("data", (chunk: Buffer) => response.write(chunk));
  upstream.on("end", finish);
  upstream.on("error", finish);
  upstream.on("close", finish);
  response.on("close", finish);
  if (response.destroyed) finish();
}
