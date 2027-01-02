import { sameChoice } from "@nido/chats/client";
import { demoConnectedAppsHandlers } from "./demo-connected-apps";
import { demoDevicesHandlers } from "./demo-devices";
import type { CollectionAnswer } from "@nido/core/fields-contract";
import type { ApiErrorBody, PageSaveAnswer } from "@nido/core/content-contract";
import {
  ChangeFavoriteBodySchema,
  ChangeThreadBodySchema,
  attachmentKind,
  AttachmentUploadQuerySchema,
  ChatSearchQuerySchema,
  NewThreadBodySchema,
  SendMessageBodySchema,
  SendNowBodySchema,
  type Attachment,
  type ChatsEvent,
  type NewThreadBody,
  type FavoritesAnswer,
  type RecentChoice,
  type SpeechAnswer,
  type ThreadHead,
  type WaitingMessageAnswer,
} from "@nido/chats/contract";
import type { PageFieldsAnswer } from "@nido/core/fields-contract";
import { replayEvents } from "@nido/chats/testing/replay";
import { bypass, http, HttpResponse, passthrough, type HttpResponseResolver } from "msw";
import {
  demoChatAgents,
  demoChatOptions,
  demoChatStarts,
  demoChatStreams,
  demoChatThreads,
} from "./chats-answers";
import {
  changeDemoChat,
  demoMessageSent,
  addDemoUpload,
  demoUploadAt,
  demoUploads,
  demoWaitingMessage,
  followDemoChat,
  retryDemoTurn,
  searchDemoChat,
  sendDemoMessage,
  sendDemoMessageNow,
  startDemoChat,
  startedDemoChat,
  startedDemoChats,
  stopDemoChat,
  takeBackDemoMessage,
} from "./demo-chat-replies";
import { demoAnswers, type PerPeek } from "./demo-answers";

/**
 * The raw files' URLs, by file name. `no-inline` keeps the build from turning small ones into
 * `data:` URLs, which ignore ranges.
 */
const rawFileUrls = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("./raw/*", {
      query: "?url&no-inline",
      import: "default",
      eager: true,
    }),
  ).map(([file, url]) => [file.slice("./raw/".length), url]),
);

/** The real API's codes: `nest-not-found`, `item-not-found` for an ID, else `not-found`. */
const notFound = (code = "not-found") =>
  HttpResponse.json<ApiErrorBody>(
    { error: { code, message: notFoundMessages[code] ?? "Item not found." } },
    { status: 404 },
  );
const notFoundMessages: Record<string, string> = {
  "nest-not-found": "Nest not found.",
  "thread-not-found": "Chat not found.",
};

const peek = <T>(answers: PerPeek<T>, url: URL) =>
  url.searchParams.get("showHidden") === "true" ? answers.withHidden : answers.shown;

/** Demo items never move. Label item responses `demo.0` so the app can verify their paths. */
const unmoved = { headers: { "nido-move-count": "demo.0" } };

/** Answers `answer(url)` for the demo Nest; anything it doesn't know, or another Nest, is 404. */
function nestAnswer(answer: (url: URL) => object | undefined): HttpResponseResolver {
  return ({ request, params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const body = answer(new URL(request.url));
    return body ? HttpResponse.json(body, unmoved) : notFound();
  };
}

/** Reloading the demo clears uploads. Report which ones the message is missing. */
const uploadsNotFound = (ids: readonly string[] = []) =>
  HttpResponse.json(
    {
      error: {
        code: "attachment-not-found",
        message: "File not found.",
        attachments: ids.filter((id) => !demoUploads([id])),
      },
    },
    { status: 404 },
  );

/** A demo item's facts. Its Collections count the Pages in their listing. */
function demoFacts(path: string) {
  const summary = demoAnswers.byPath[path];
  if (!summary) return null;
  const inside = demoAnswers.listings.shown[path]?.items ?? [];
  return summary.collectionLayout
    ? { summary, itemCount: inside.filter(({ kind }) => kind === "page").length }
    : { summary };
}

const pathOf = (url: URL) => url.searchParams.get("path") ?? ".";

/** The Pages sidebar's answers when the request asks for Pages only, else `all`. */
const pagesOnlyOr = <T>(url: URL, all: T, pagesOnly: T) =>
  url.searchParams.get("pagesOnly") === "true" ? pagesOnly : all;

/** The stored file that `files` names for the request's path. */
async function sendRawFile(
  request: Request,
  params: Record<string, unknown>,
  files: Record<string, string>,
) {
  if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
  const file = files[pathOf(new URL(request.url))];
  const fileUrl = file && rawFileUrls[file];
  if (!fileUrl) return notFound();
  // The stored file, asked for with the request's own headers, so a `Range` still applies.
  const stored = await fetch(
    bypass(new Request(new URL(fileUrl, request.url), { headers: request.headers })),
  );
  // As the real API says, ranges work, which a video needs to seek.
  const headers = new Headers(stored.headers);
  headers.set("Accept-Ranges", "bytes");
  return new Response(stored.body, { status: stored.status, headers });
}

/** Each chat's last number in `CONV-…:12,CONV-…:4`, as `after` and `Last-Event-ID` give it. */
function lastSeen(list: string | null): Map<string, number> | null {
  const seen = new Map<string, number>();
  for (const pair of list ? list.split(",") : []) {
    const [, thread, seq] = /^(CONV-[0-9a-f]{24}):(\d{1,15})$/.exec(pair) ?? [];
    if (thread === undefined || seq === undefined) return null;
    seen.set(thread, Number(seq));
  }
  return seen;
}

/**
 * The Chats events route. It plays each chat's recorded stream at the recording's pace, from the
 * number `Last-Event-ID` or else `after` gives, then what was sent live. As on the real API, each
 * event's ID holds every chat's last number, and the stream stays open after a recording ends.
 */
const replayChats: HttpResponseResolver = ({ request, params }) => {
  if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
  const url = new URL(request.url);
  const threads = url.searchParams.get("threads")?.split(",") ?? [];
  // As on the real API, a `Last-Event-ID` that doesn't read is ignored, and `after` counts instead.
  const lastEventId = request.headers.get("Last-Event-ID");
  const seen = (lastEventId && lastSeen(lastEventId)) || lastSeen(url.searchParams.get("after"));
  if (threads.length === 0 || !seen) {
    return HttpResponse.json(
      { error: { code: "invalid-request", message: "Invalid request." } },
      { status: 400 },
    );
  }
  const encoder = new TextEncoder();
  const position = () => [...seen].map(([thread, seq]) => `${thread}:${seq}`).join(",");
  const stops: (() => void)[] = [];
  const stopAll = () => stops.splice(0).forEach((stop) => stop());
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(`retry: 2000\n${seen.size ? `id: ${position()}\n` : ""}\n`),
      );
      const send = (event: ChatsEvent) => {
        seen.set(event.thread, event.seq);
        const frame = `id: ${position()}\nevent: chats\ndata: ${JSON.stringify(event)}\n\n`;
        controller.enqueue(encoder.encode(frame));
      };
      for (const thread of threads) {
        const after = seen.get(thread) ?? 0;
        const recorded = demoChatStreams[thread] ?? [];
        const recordedLast = recorded.at(-1)?.seq ?? 0;
        // What's sent live waits for the recording to reach its end.
        let following: (() => void) | null = null;
        const followLive = () => {
          following ??= followDemoChat(thread, Math.max(after, recordedLast), send);
        };
        stops.push(
          replayEvents(
            recorded,
            (event) => {
              send(event);
              if (event.seq === recordedLast) followLive();
            },
            { after },
          ),
          () => following?.(),
        );
        if (after >= recordedLast) followLive();
      }
      request.signal.addEventListener("abort", stopAll);
    },
    cancel: stopAll,
  });
  return new HttpResponse(body, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" },
  });
};

/** The request's JSON body, or null when it doesn't read. */
const bodyOf = (request: Request): Promise<unknown> => request.json().catch(() => null);

const folderNotFound = () =>
  HttpResponse.json<ApiErrorBody>(
    { error: { code: "folder-not-found", message: "Folder not found." } },
    { status: 400 },
  );

const isNewThreadBody = (body: unknown): body is NewThreadBody =>
  NewThreadBodySchema.safeParse(body).success;

const invalidRequest = () =>
  HttpResponse.json<ApiErrorBody>(
    { error: { code: "invalid-request", message: "Invalid request." } },
    { status: 400 },
  );

/**
 * A demo chat's head, or its timeline, as the chat was made: no items yet, at number 0, so the
 * events route plays its whole recorded stream.
 */
function demoChat(answer: (head: ThreadHead) => object): HttpResponseResolver {
  return ({ params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const head =
      typeof params.id === "string"
        ? (demoChatStarts[params.id] ?? startedDemoChat(params.id))
        : undefined;
    if (!head) return notFound("thread-not-found");
    return HttpResponse.json(answer(head));
  };
}

/** Both queue routes return 409 if the message is no longer waiting. */
function demoWaiting(
  read: (thread: string, key: string) => WaitingMessageAnswer | null,
): HttpResponseResolver {
  return ({ params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const { id, key } = params;
    if (typeof id !== "string" || typeof key !== "string") return notFound("thread-not-found");
    const waiting = read(id, key);
    if (waiting !== null) return HttpResponse.json(waiting);
    const message = demoMessageSent(id, key) ? "Message already sent." : "Message not found.";
    return HttpResponse.json({ error: { code: "message-not-waiting", message } }, { status: 409 });
  };
}

/** The demo keeps favorites in memory until the page reloads. */
let demoFavorites: RecentChoice[] = [];

const TABLE: CollectionAnswer["view"] = {
  name: "Table",
  layout: "table",
  filter: null,
  sort: [],
  group: null,
  hiddenGroups: [],
  show: [],
};
/** The answer for a page that isn't a Collection. */
const NO_COLLECTION: CollectionAnswer = {
  collection: null,
  views: [TABLE],
  view: TABLE,
  run: { items: [], group: null, needsGroupField: false, dates: null, needsDateField: false },
  issues: [],
};

/**
 * The API's answers for the demo Nest. Nothing is written: identify answers with the recorded ID,
 * and a save answers "saved" but keeps nothing, so the Page reads as recorded again. Settings
 * aren't part of the demo, so their requests go on to the API.
 */
export const demoHandlers = [
  http.all("/v1/settings*", () => passthrough()),
  ...demoDevicesHandlers,
  ...demoConnectedAppsHandlers,
  http.get("/v1/nests", () => HttpResponse.json(demoAnswers.nests)),
  http.get(
    "/v1/nests/:nestId",
    nestAnswer(() => demoAnswers.nest),
  ),
  http.get(
    "/v1/nests/:nestId/items",
    nestAnswer(
      (url) =>
        peek(pagesOnlyOr(url, demoAnswers.listings, demoAnswers.pageListings), url)[pathOf(url)],
    ),
  ),
  http.get(
    "/v1/nests/:nestId/items/by-path",
    // The Nest's top folder isn't in a listing, so it wasn't recorded by path; its listing has it.
    nestAnswer((url) =>
      pathOf(url) === "."
        ? demoAnswers.listings.shown["."]?.parent
        : demoAnswers.byPath[pathOf(url)],
    ),
  ),
  // An item the demo didn't record answers as one that couldn't be read.
  http.post("/v1/nests/:nestId/items/facts", async ({ request, params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const body = await bodyOf(request);
    const paths = typeof body === "object" && body !== null ? Reflect.get(body, "paths") : null;
    if (!Array.isArray(paths)) return invalidRequest();
    return HttpResponse.json({
      items: Object.fromEntries(paths.map((path) => [path, demoFacts(String(path))])),
    });
  }),
  http.get(
    "/v1/nests/:nestId/items/search",
    nestAnswer((url) => {
      const found = peek(pagesOnlyOr(url, demoAnswers.search, demoAnswers.pageSearch), url)[
        url.searchParams.get("name") ?? ""
      ];
      if (found === undefined) return found;
      // Match the API. `type` restricts results to the types it lists. `canContain` excludes files and
      // single-file pages. `outside` excludes an item and its contents.
      const types = url.searchParams.get("type")?.split(",") ?? [];
      const holders = url.searchParams.get("canContain") === "true";
      const outside = url.searchParams.get("outside");
      if (types.length === 0 && !holders && outside === null) return found;
      return {
        ...found,
        items: found.items.filter(
          (item) =>
            (types.length === 0 ||
              types.includes(item.kind === "container" ? "folder" : item.kind)) &&
            (!holders || item.canContain) &&
            (outside === null || !`${item.path}/`.startsWith(`${outside}/`)),
        ),
      };
    }),
  ),
  // No page of the demo Nest is a Collection.
  http.get(
    "/v1/nests/:nestId/items/collection",
    nestAnswer((url) =>
      demoAnswers.byPath[pathOf(url)]?.pageRepresentation === "page-container"
        ? NO_COLLECTION
        : undefined,
    ),
  ),
  // Only the answers without `force` were recorded.
  http.get(
    "/v1/nests/:nestId/items/text",
    nestAnswer((url) =>
      url.searchParams.has("force") ? undefined : demoAnswers.text[pathOf(url)],
    ),
  ),
  http.get(
    "/v1/nests/:nestId/items/document",
    nestAnswer((url) => {
      const document = demoAnswers.documents[pathOf(url)];
      // As the real API: the revision the client already has gets "unchanged".
      if (document && url.searchParams.get("unlessRevision") === document.revision) {
        return { schema: document.schema, unchanged: true, revision: document.revision };
      }
      return document;
    }),
  ),
  // No demo page has properties.
  http.get(
    "/v1/nests/:nestId/items/fields",
    nestAnswer((url): PageFieldsAnswer | undefined => {
      const document = demoAnswers.documents[pathOf(url)];
      return (
        document && {
          revision: document.revision,
          fields: [],
          collection: null,
          issues: [],
          cut: false,
        }
      );
    }),
  ),
  http.get(
    "/v1/nests/:nestId/items/captions",
    nestAnswer((url) => demoAnswers.captions[pathOf(url)]),
  ),
  http.get(
    "/v1/nests/:nestId/items/audio-details",
    nestAnswer((url) => demoAnswers.audioDetails[pathOf(url)]),
  ),
  http.get("/v1/nests/:nestId/items/audio-cover", ({ request, params }) =>
    sendRawFile(request, params, demoAnswers.covers),
  ),
  http.post("/v1/nests/:nestId/items/identify", async ({ request, params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const body: unknown = await request.json().catch(() => null);
    const path = typeof body === "object" && body !== null && "path" in body ? body.path : null;
    const ensured = typeof path === "string" ? demoAnswers.identified[path] : undefined;
    return ensured ? HttpResponse.json(ensured) : notFound();
  }),
  http.post("/v1/nests/:nestId/items/document/edits", async ({ request, params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const body: unknown = await request.json().catch(() => null);
    const field = (name: string) =>
      typeof body === "object" && body !== null && name in body
        ? Reflect.get(body, name)
        : undefined;
    const path = field("path");
    const revision = field("revision");
    const document = typeof path === "string" ? demoAnswers.documents[path] : undefined;
    if (!document || typeof revision !== "string") return notFound();
    // Nothing is stored, so the file keeps its text and its revision.
    const saved: PageSaveAnswer = {
      status: "saved",
      nestId: demoAnswers.nest.id,
      path,
      revision,
      change: { from: 0, to: 0, text: "" },
      retake: [],
      report: {
        fromOutside: false,
        keptBoth: [],
        kept: [],
        keptAgainstDelete: [],
        tableRows: [],
        strayCellsDropped: 0,
      },
    };
    return HttpResponse.json(saved);
  }),
  http.get(
    "/v1/nests/:nestId/projects",
    nestAnswer((url) => peek(demoAnswers.projects, url)),
  ),
  http.get(
    "/v1/nests/:nestId/pages",
    nestAnswer((url) => peek(demoAnswers.pages, url)),
  ),
  http.get(
    "/v1/nests/:nestId/trash",
    nestAnswer(() => demoAnswers.trash),
  ),
  http.get("/v1/nests/:nestId/raw", ({ request, params }) => {
    const attached = demoUploadAt(pathOf(new URL(request.url)));
    return attached ? new HttpResponse(attached) : sendRawFile(request, params, demoAnswers.raw);
  }),
  http.get(
    "/v1/nests/:nestId/chats/threads",
    nestAnswer(() => ({ threads: [...startedDemoChats(), ...demoChatThreads.threads] })),
  ),
  // The Nest's folders go under `~/nido/nests/personal`, as the recorded chats' folders say. A
  // computer path is taken as typed, because the demo has no folders to look in.
  http.post("/v1/nests/:nestId/chats/folders", async ({ request, params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const body = await bodyOf(request);
    const path = typeof body === "object" && body !== null ? Reflect.get(body, "path") : undefined;
    const where = typeof body === "object" && body !== null ? Reflect.get(body, "in") : undefined;
    if (typeof path !== "string" || path === "") return invalidRequest();
    if (where === "computer") {
      return path.startsWith("~") || path.startsWith("/")
        ? HttpResponse.json({ folder: path.replace(/(.)\/+$/, "$1") })
        : folderNotFound();
    }
    if (where !== "nest") return invalidRequest();
    const inside = path.split("/").filter((part) => part !== "" && part !== ".");
    if (inside.includes("..")) return folderNotFound();
    return HttpResponse.json({ folder: ["~/nido/nests/personal", ...inside].join("/") });
  }),
  // A new chat plays the demo's one recorded reply to its first message (`demo-chat-replies.ts`).
  http.post("/v1/nests/:nestId/chats/threads", async ({ request, params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const body = await bodyOf(request);
    if (!isNewThreadBody(body)) return invalidRequest();
    const { folder, choice, message, allowRiskyModes } = body;
    const files = demoUploads(message.files);
    return files
      ? HttpResponse.json(startDemoChat(folder, choice, message, files, allowRiskyModes))
      : uploadsNotFound(message.files);
  }),
  http.get(
    "/v1/nests/:nestId/chats/threads/:id",
    demoChat((thread) => ({ thread })),
  ),
  http.patch("/v1/nests/:nestId/chats/threads/:id", async ({ request, params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const body = ChangeThreadBodySchema.safeParse(await bodyOf(request));
    if (!body.success) return invalidRequest();
    const thread = typeof params.id === "string" ? changeDemoChat(params.id, body.data.next) : null;
    return thread ? HttpResponse.json({ thread }) : notFound("thread-not-found");
  }),
  http.get(
    "/v1/nests/:nestId/chats/threads/:id/options",
    demoChat(() => demoChatOptions),
  ),
  http.get(
    "/v1/nests/:nestId/chats/threads/:id/timeline",
    demoChat(() => ({
      items: [],
      turns: [],
      requests: [],
      hasMore: false,
      seq: 0,
      start: "00000000-0000-4000-9000-000000000001",
    })),
  ),
  http.get("/v1/nests/:nestId/chats/threads/:id/search", ({ request, params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const query = ChatSearchQuerySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!query.success) return invalidRequest();
    const { q, after } = query.data;
    const answer = typeof params.id === "string" ? searchDemoChat(params.id, q, after) : null;
    return answer ? HttpResponse.json(answer) : notFound("thread-not-found");
  }),
  http.get("/v1/nests/:nestId/chats/events", replayChats),
  // Each message gets the demo's one recorded reply (`demo-chat-replies.ts`).
  http.post("/v1/nests/:nestId/chats/threads/:id/messages", async ({ request, params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const body = SendMessageBodySchema.safeParse(await bodyOf(request));
    if (!body.success) return invalidRequest();
    const files = demoUploads(body.data.files);
    if (!files) return uploadsNotFound(body.data.files);
    const answer =
      typeof params.id === "string" ? sendDemoMessage(params.id, body.data, files) : null;
    return answer ? HttpResponse.json(answer) : notFound("thread-not-found");
  }),
  http.get("/v1/nests/:nestId/chats/threads/:id/queue/:key", demoWaiting(demoWaitingMessage)),
  http.delete("/v1/nests/:nestId/chats/threads/:id/queue/:key", demoWaiting(takeBackDemoMessage)),
  http.post(
    "/v1/nests/:nestId/chats/threads/:id/queue/:key/send-now",
    async ({ params, request }) => {
      if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
      const { id, key } = params;
      const body = SendNowBodySchema.safeParse(await bodyOf(request));
      if (!body.success) return invalidRequest();
      const answer =
        typeof id === "string" && typeof key === "string"
          ? sendDemoMessageNow(id, key, body.data.turnId)
          : null;
      if (answer) return HttpResponse.json(answer);
      const error = { code: "message-not-waiting", message: "Message not found." };
      return HttpResponse.json({ error }, { status: 409 });
    },
  ),
  http.post(
    "/v1/nests/:nestId/chats/threads/:id/turns/:turnId/retry",
    async ({ request, params }) => {
      if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
      const { id, turnId } = params;
      const body = await bodyOf(request);
      const key = typeof body === "object" && body !== null ? Reflect.get(body, "key") : undefined;
      if (typeof key !== "string") return invalidRequest();
      if (typeof id !== "string" || typeof turnId !== "string") return notFound("thread-not-found");
      const answer = retryDemoTurn(id, turnId, key);
      if (answer === null) return notFound("thread-not-found");
      if (answer !== false) return HttpResponse.json(answer);
      return HttpResponse.json(
        { error: { code: "retry-not-offered", message: "Reply can't be retried." } },
        { status: 409 },
      );
    },
  ),
  http.post("/v1/nests/:nestId/chats/threads/:id/stop", ({ params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const answer = typeof params.id === "string" ? stopDemoChat(params.id) : null;
    return answer ? HttpResponse.json(answer) : notFound("thread-not-found");
  }),
  http.post("/v1/nests/:nestId/chats/attachments", async ({ request, params }) => {
    if (params.nestId !== demoAnswers.nest.id) return notFound("nest-not-found");
    const query = AttachmentUploadQuerySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!query.success) return invalidRequest();
    const bytes = new Uint8Array(await request.arrayBuffer());
    const answer: Attachment = {
      id: crypto.randomUUID(),
      name: query.data.name,
      kind: attachmentKind(bytes),
      size: bytes.length,
    };
    const picture = await globalThis.createImageBitmap?.(new Blob([bytes])).catch(() => null);
    if (picture) answer.dimensions = { width: picture.width, height: picture.height };
    addDemoUpload(answer, bytes);
    return HttpResponse.json(answer);
  }),
  // The demo keeps every upload in memory until the page reloads.
  http.delete("/v1/nests/:nestId/chats/attachments/:uploadId", ({ params }) =>
    params.nestId === demoAnswers.nest.id
      ? HttpResponse.json({ removed: true })
      : notFound("nest-not-found"),
  ),
  http.get("/v1/chats/agents", () => HttpResponse.json(demoChatAgents)),
  http.get("/v1/chats/agents/:agentId/options", ({ params }) =>
    demoChatAgents.agents.some(({ id }) => id === params.agentId)
      ? HttpResponse.json(demoChatOptions)
      : HttpResponse.json(
          { error: { code: "agent-not-found", message: "Agent not found." } },
          { status: 400 },
        ),
  ),
  http.get("/v1/chats/favorites", () => HttpResponse.json({ favorites: demoFavorites })),
  http.put("/v1/chats/favorites", async ({ request }) => {
    const body = ChangeFavoriteBodySchema.safeParse(await bodyOf(request));
    if (!body.success) return invalidRequest();
    const { choice, saved } = body.data;
    const others = demoFavorites.filter((each) => !sameChoice(each, choice));
    demoFavorites = saved ? [...others, choice] : others;
    return HttpResponse.json({ favorites: demoFavorites } satisfies FavoritesAnswer);
  }),
  // The demo has no service to run a speech model.
  http.get("/v1/chats/speech", () =>
    HttpResponse.json({ supported: false, inUse: null, models: [] } satisfies SpeechAnswer),
  ),
  http.get("/v1/items", ({ request }) => {
    const ids = new URL(request.url).searchParams.get("ids")?.split(",") ?? [];
    const items = Object.fromEntries(
      ids.map((id) => {
        const details = demoAnswers.byId[id];
        return [id, details ? { ...details, seen: unmoved.headers["nido-move-count"] } : null];
      }),
    );
    return HttpResponse.json({ items }, unmoved);
  }),
  http.get("/v1/items/:id", ({ params }) => {
    const details = typeof params.id === "string" ? demoAnswers.byId[params.id] : undefined;
    return details ? HttpResponse.json(details, unmoved) : notFound("item-not-found");
  }),
];
