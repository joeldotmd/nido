import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type {
  AgentOptionsAnswer,
  NewThreadAnswer,
  ThreadHead,
  TimelineWindow,
} from "@nido/chats/contract";
import { removeFolder } from "@nido/chats/testing";
import { buildSampleHome } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { chatsEvents as events } from "./testing/chats-events.js";
import { listenLocally, openEventStream } from "./testing/event-stream.js";
import { startFakeChatsService, type FakeChatsService } from "./testing/fake-chats-service.js";

/** Set in the service's environment, and the fake agent's: no answer may hold it. */
const secret = "nido-test-secret-4f1c9a";

function startService(homePath: string, stateFolder: string): Promise<FakeChatsService> {
  return startFakeChatsService(homePath, stateFolder, {
    env: { NIDO_TEST_TOKEN: secret, ANTHROPIC_API_KEY: secret },
  });
}

type Setup = {
  dir: string;
  homePath: string;
  nestId: string;
  nestFolder: string;
  work: string;
  stateFolder: string;
};

async function setUp(): Promise<Setup> {
  const dir = await mkdtemp(join(tmpdir(), "nido-api-chats-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  const work = join(dir, "work");
  await mkdir(work);
  // Short, so the socket's path stays under macOS's limit.
  const stateFolder = await mkdtemp(join(tmpdir(), "nc-"));
  const nest = home.nests[0]!;
  const { homePath } = home;
  return { dir, homePath, nestId: nest.id, nestFolder: nest.path, work, stateFolder };
}

async function tearDown({ dir, stateFolder }: Setup): Promise<void> {
  await removeFolder(dir);
  await removeFolder(stateFolder);
}

const choice = { agent: "fake", model: null, effort: null, mode: null };
let keys = 0;
const newKey = () => `message-key-${++keys}`;

/** Every answer's text, checked for the secret at the end. */
const seen: string[] = [];

function api(app: FastifyInstance) {
  return async (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) => {
    const response = await app.inject({ method, url, payload });
    seen.push(response.body);
    return response;
  };
}

/**
 * Reads `read` until `done` holds, for up to 4 s, then fails with `what`. A chat's first reply
 * starts its agent, which takes about 2 s on a busy runner, so the wait goes by time, not by tries,
 * and stays under Bun's 5 s for a test.
 */
async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean, what: string) {
  const deadline = Date.now() + 4_000;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(what);
    await Bun.sleep(20);
  }
}

describe("Chats routes, with the service and the fake agent", () => {
  let setup: Setup;
  let service: FakeChatsService;
  let app: FastifyInstance;
  let request: ReturnType<typeof api>;
  let listening: Promise<string> | null = null;
  /** The app's address, listening from the first call. */
  const baseUrl = () => (listening ??= listenLocally(app));

  beforeAll(async () => {
    setup = await setUp();
    service = await startService(setup.homePath, setup.stateFolder);
    app = await createSignedInApp({ homePath: setup.homePath, chatsSocket: service.socket });
    request = api(app);
  });

  afterAll(async () => {
    await app.close();
    await service.stop();
    await tearDown(setup);
    expect(seen.join("\n")).not.toContain(secret);
  });

  const nestPath = () => `/v1/nests/${setup.nestId}/chats`;

  async function newChat(text: string): Promise<NewThreadAnswer> {
    const created = await request("POST", `${nestPath()}/threads`, {
      folder: setup.work,
      choice,
      message: { key: newKey(), text },
    });
    expect(created.statusCode).toBe(200);
    return created.json();
  }

  async function follow(base: string, query: string, headers: Record<string, string> = {}) {
    const stream = await openEventStream(`${base}${nestPath()}/events?${query}`, headers);
    expect(stream.response.status).toBe(200);
    const readUntil = async (text: string) => {
      const block = await stream.readUntil(text);
      seen.push(block);
      return block;
    };
    return { ...stream, readUntil };
  }

  test("lists the agents", async () => {
    const answer = await request("GET", "/v1/chats/agents");
    expect(answer.statusCode).toBe(200);
    expect(answer.json<unknown>()).toEqual({
      agents: [
        {
          id: "fake",
          name: "Fake agent",
          programName: "Fake agent",
          version: "1.0.0",
          status: "ready",
          adapter: null,
        },
      ],
    });
  });

  test("starts a chat, and shows its reply in the list, its head and its timeline", async () => {
    const { thread, message } = await newChat("Say pong\nplease");
    expect(thread).toMatchObject({ title: "Say pong", next: choice, archived: false });
    expect(message).toMatchObject({ queued: false });
    // The response can arrive before the first turn starts, when the transcript path is still null.
    if (thread.turns === 0) expect(thread.path).toBeNull();

    const path = `${nestPath()}/threads/${thread.id}`;
    // A turn takes two folder checkpoints, which can take seconds on a slow machine: wait for its
    // end on the chat's stream, not for a set time. The stream follows the chat before the head is
    // read, so a turn that ends after that read ends in the stream.
    const stream = await follow(await baseUrl(), `threads=${thread.id}`);
    let head = (await request("GET", path)).json().thread;
    if (head.state !== "idle" || head.turns !== 1) {
      await stream.readUntil('"status":"finished"');
      head = (await request("GET", path)).json().thread;
    }
    await stream.cancel();
    expect(head).toMatchObject({ id: thread.id, agents: ["fake"], state: "idle", turns: 1 });

    const listed = (await request("GET", `${nestPath()}/threads`)).json();
    expect(listed.threads).toContainEqual(head);
    const written = await readFile(join(setup.nestFolder, ...head.path.split("/")), "utf8");
    expect(written).toContain("Say pong\nplease");

    const window: TimelineWindow = (await request("GET", `${path}/timeline?limit=10`)).json();
    expect(window.items.map(({ kind }) => kind)).toEqual(["reply-text", "thinking", "message"]);
    expect(window.items[0]).toMatchObject({ kind: "reply-text", text: "pong" });
    expect(window.items[1]).toMatchObject({
      kind: "thinking",
      text: "The user wants one word back.",
    });
    expect(window.items[2]).toMatchObject({ kind: "message", text: "Say pong\nplease" });
    expect(window.turns).toHaveLength(1);
    expect(window.turns[0]).toMatchObject({ status: "finished" });
    expect(window).toMatchObject({ hasMore: false, requests: [] });

    // Search returns the message before the reply. The timeline lists them newest first.
    const found = await request("GET", `${path}/search?q=${encodeURIComponent("PONG")}`);
    expect(found.json()).toMatchObject({
      total: 2,
      matches: [
        { itemId: window.items[2]?.id, text: "Say pong\nplease", start: 4, length: 4 },
        { itemId: window.items[0]?.id, text: "pong", start: 0, length: 4 },
      ],
    });
    const second = (await request("GET", `${path}/search?q=pong&after=1`)).json();
    expect(second).toMatchObject({ total: 2, matches: [{ itemId: window.items[0]?.id }] });
    expect((await request("GET", `${path}/search?q=%20`)).statusCode).toBe(400);

    const older = (await request("GET", `${path}/timeline?limit=1`)).json();
    expect(older).toMatchObject({ hasMore: true });
    const rest = await request("GET", `${path}/timeline?limit=1&before=${older.items[0].id}`);
    expect(rest.json()).toMatchObject({ hasMore: true, items: [{ kind: "thinking" }] });
    const first = await request(
      "GET",
      `${path}/timeline?limit=1&before=${rest.json().items[0].id}`,
    );
    expect(first.json()).toMatchObject({ hasMore: false, items: [{ kind: "message" }] });
    // The turn's two checkpoints run 14 Git processes, which take 100–200 ms each on the macOS
    // runner: past Bun's 5s for a test when the runner is slow.
  }, 15_000);

  test("lists models and accepts effort levels once the agent reports them", async () => {
    const { thread } = await newChat("Say pong");
    const path = `${nestPath()}/threads/${thread.id}`;
    const head = async () => (await request("GET", path)).json().thread;
    const idle = (turns: number) =>
      waitFor(
        head,
        (each) => each.state === "idle" && each.turns === turns,
        "The turn didn't end.",
      );
    await idle(1);

    const agent = await request("GET", "/v1/chats/agents/fake/options");
    expect(agent.statusCode).toBe(200);
    expect(agent.json()).toMatchObject({
      model: "default",
      recent: [{ agent: "fake", model: "default", effort: "medium" }],
    });
    expect(agent.json<AgentOptionsAnswer>().models[0]).toEqual({
      id: "default",
      name: "Default (recommended)",
      description: null,
      efforts: [
        { id: "low", name: "Low" },
        { id: "medium", name: "Medium" },
      ],
      defaultEffort: "medium",
    });

    const change = (model: string | null, effort: string | null) =>
      request("PATCH", path, { next: { model, effort } });
    // The agent reports Sonnet's effort levels only after a session switches to Sonnet.
    const changed = await change("sonnet", "high");
    expect(changed.statusCode).toBe(200);
    expect(changed.json().thread.next).toEqual({ ...choice, model: "sonnet", effort: null });
    await request("POST", `${path}/messages`, { key: newKey(), text: "Again" });
    await idle(2);
    expect((await request("GET", `${path}/options`)).json()).toMatchObject({ model: "sonnet" });
    expect((await change("sonnet", "high")).json().thread.next).toMatchObject({ effort: "high" });
    expect((await change("default", "high")).json().thread.next).toMatchObject({ effort: null });

    // The default model supports Low but lacks Sonnet's High. Mini has no effort levels.
    expect((await change(null, "low")).json().thread.next).toMatchObject({ effort: "low" });
    expect((await change(null, "high")).json().thread.next).toMatchObject({ effort: null });
    await change("mini", null);
    await request("POST", `${path}/messages`, { key: newKey(), text: "Again" });
    await idle(3);
    expect((await change(null, "low")).json().thread.next).toMatchObject({
      model: null,
      effort: "low",
    });

    const refused = await change("no-such-model", null);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: { code: "model-not-offered" } });
    expect((await request("PATCH", path, { title: "Other" })).statusCode).toBe(400);
    const unknown = await request("GET", "/v1/chats/agents/no-such-agent/options");
    expect(unknown.json()).toMatchObject({ error: { code: "agent-not-found" } });
  }, 15_000);

  test("lists the agent's modes and changes a chat's mode at once", async () => {
    const { thread } = await newChat("Say pong");
    const path = `${nestPath()}/threads/${thread.id}`;
    await waitFor(
      async () => (await request("GET", path)).json().thread,
      (each) => each.state === "idle" && each.turns === 1,
      "The turn didn't end.",
    );
    const options = async (url: string) =>
      (await request("GET", `${url}/options`)).json<AgentOptionsAnswer>();
    const agent = await options("/v1/chats/agents/fake");
    expect(agent.mode).toBe("default");
    expect(agent.modes.map(({ id, risky }) => [id, risky])).toEqual([
      ["default", false],
      ["acceptEdits", false],
      ["plan", false],
      ["auto", false],
      ["bypassPermissions", true],
    ]);
    expect(agent.modes.map(({ name, description }) => [name, description])).toEqual([
      ["Standard", "Asks before running commands"],
      ["Accept edits", "Edits files without asking"],
      ["Plan", "Makes a plan for you to approve"],
      ["Auto", "Asks only when needed"],
      ["Bypass permissions", "Runs almost everything without asking"],
    ]);

    const change = (mode: string) => request("PATCH", path, { next: { mode } });
    expect((await change("plan")).json().thread.next).toEqual({ ...choice, mode: "plan" });
    expect((await options(path)).mode).toBe("plan");
    // Changing the model must preserve the mode if the new model still offers it.
    const model = await request("PATCH", path, { next: { model: "mini", effort: null } });
    expect(model.json().thread.next).toEqual({ ...choice, model: "mini", mode: "plan" });

    // Approval sent with an ordinary mode doesn't count.
    const ordinary = await request("PATCH", path, {
      next: { mode: "plan", allowRiskyModes: true },
    });
    expect(ordinary.json().thread.riskyModesAllowed).toBe(false);

    const refused = await change("no-such-mode");
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: { code: "mode-not-offered" } });

    // Approval applies to the whole chat, even after switching modes.
    const bypass = await change("bypassPermissions");
    expect(bypass.statusCode).toBe(409);
    expect(bypass.json()).toMatchObject({
      error: { code: "mode-not-allowed", message: "Mode not allowed." },
    });
    expect((await options(path)).mode).toBe("plan");
    const allowed = await request("PATCH", path, {
      next: { mode: "bypassPermissions", allowRiskyModes: true },
    });
    expect(allowed.json().thread).toMatchObject({
      next: { mode: "bypassPermissions" },
      riskyModesAllowed: true,
    });
    await change("plan");
    expect((await change("bypassPermissions")).json().thread.next.mode).toBe("bypassPermissions");

    const both = { next: { model: null, effort: null, mode: "plan" } };
    expect((await request("PATCH", path, both)).statusCode).toBe(400);
    const started = await request("POST", `${nestPath()}/threads`, {
      folder: thread.folder,
      choice: { ...choice, mode: "no-such-mode" },
      message: { key: newKey(), text: "Hi" },
    });
    expect(started.json()).toMatchObject({ error: { code: "mode-not-offered" } });

    // Only a risky starting mode should save approval from the first message.
    const start = async (mode: string, allowRiskyModes?: true) =>
      (
        await request("POST", `${nestPath()}/threads`, {
          folder: thread.folder,
          choice: { ...choice, mode },
          ...(allowRiskyModes && { allowRiskyModes }),
          message: { key: newKey(), text: "Say pong" },
        })
      ).json();
    expect(await start("bypassPermissions")).toMatchObject({ error: { code: "mode-not-allowed" } });
    expect(await start("bypassPermissions", true)).toMatchObject({
      thread: { next: { mode: "bypassPermissions" }, riskyModesAllowed: true },
    });
    expect(await start("plan", true)).toMatchObject({ thread: { riskyModesAllowed: false } });
  }, 15_000);

  test("streams a running turn, and a reconnect gets what it missed", async () => {
    const base = await baseUrl();
    const { thread, message } = await newChat("slow");
    const first = await follow(base, `threads=${thread.id}`);
    const block = await first.readUntil("Working on it");
    const read = events(block);
    const started = read.find(({ data }) => data.type === "turn")?.data;
    if (started?.type !== "turn") throw new Error("The stream sent no turn.");
    expect(read.at(-1)?.id).toBe(`${thread.id}:${read.at(-1)?.data.seq}`);
    await first.cancel();

    // Back from the first event: the rest of what came is sent again.
    const resumed = await follow(base, `threads=${thread.id}`, { "last-event-id": read[0]!.id });
    const again = events(await resumed.readUntil("Working on it"));
    expect(again.map(({ data }) => data.seq)).toEqual(read.slice(1).map(({ data }) => data.seq));

    const threadPath = `${nestPath()}/threads/${thread.id}`;
    const key = newKey();
    const long = "Then this. ".repeat(30);
    const queued = await request("POST", `${threadPath}/messages`, { key, text: long });
    expect(queued.json()).toMatchObject({ queued: true });
    const { waiting } = (await request("GET", threadPath)).json().thread;
    expect(waiting).toEqual([
      { key, turnId: queued.json().turnId, text: long.slice(0, 200), cut: true },
    ]);
    const whole = await request("GET", `${threadPath}/queue/${key}`);
    expect(whole.json<unknown>()).toEqual({ text: long });
    const taken = await request("DELETE", `${threadPath}/queue/${key}`);
    expect(taken.json<unknown>()).toEqual({ text: long });
    const gone = await request("GET", `${threadPath}/queue/${key}`);
    expect(gone.statusCode).toBe(409);
    expect(gone.json()).toMatchObject({
      error: { code: "message-not-waiting", message: "Message not found." },
    });
    const running = await request("DELETE", `${threadPath}/queue/${message.key}`);
    expect(running.statusCode).toBe(409);
    expect(running.json()).toMatchObject({
      error: { code: "message-not-waiting", message: "Message already sent." },
    });
    const repeated = await request("DELETE", `${threadPath}/queue/${key}`);
    expect(repeated.json<unknown>()).toEqual({ text: long });

    const sendNow = (key: string, body: object) =>
      request("POST", `${threadPath}/queue/${key}/send-now`, body);
    const missing = await sendNow(key, { turnId: started.turn.id });
    expect(missing.statusCode).toBe(409);
    expect(missing.json()).toMatchObject({
      error: { code: "message-not-waiting", message: "Message not found." },
    });
    expect((await sendNow(key, {})).statusCode).toBe(400);
    const next = newKey();
    await request("POST", `${threadPath}/messages`, { key: next, text: "Ping" });
    expect((await sendNow(next, { turnId: null })).json<unknown>()).toEqual({ turnId: null });
    await request("DELETE", `${threadPath}/queue/${next}`);

    const stopped = await request("POST", `${nestPath()}/threads/${thread.id}/stop`);
    expect(stopped.json<unknown>()).toEqual({ turnId: started.turn.id });
    await resumed.readUntil('"status":"stopped"');

    const retryPath = (turnId: string) =>
      `${nestPath()}/threads/${thread.id}/turns/${turnId}/retry`;
    const retried = await request("POST", retryPath(started.turn.id), { key: "retry-key-1" });
    expect(retried.statusCode).toBe(200);
    await resumed.readUntil(`"retryOf":"${started.turn.id}"`);
    const refused = await request("POST", retryPath(retried.json<{ turnId: string }>().turnId), {
      key: "retry-key-2",
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: { code: "retry-not-offered" } });
    await request("POST", `${nestPath()}/threads/${thread.id}/stop`);
    await resumed.cancel();
  });

  test("answers a request the turn waits on", async () => {
    const base = await baseUrl();
    const { thread } = await newChat("permission");
    const stream = await follow(base, `threads=${thread.id}`);
    const asked = events(await stream.readUntil('"type":"request"')).find(
      ({ data }) => data.type === "request",
    )?.data;
    if (asked?.type !== "request") throw new Error("The stream sent no request.");
    const requestId = asked.request.id;
    const path = `${nestPath()}/threads/${thread.id}/requests`;

    // The list follows the open chat's live state, as its own head does.
    await waitFor(
      async () => (await request("GET", `${nestPath()}/threads`)).json(),
      (listed) =>
        listed.threads.find(({ id }: { id: string }) => id === thread.id)?.state === "waiting",
      "The list didn't show the chat waiting.",
    );

    const window: TimelineWindow = (
      await request("GET", `${nestPath()}/threads/${thread.id}/timeline`)
    ).json();
    expect(window.requests.map(({ id }) => id)).toEqual([requestId]);

    const unknown = await request("POST", `${path}/no-such-request`, { answer: "allow-once" });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ error: { code: "request-not-found" } });

    const answered = await request("POST", `${path}/${requestId}`, { answer: "allow-once" });
    expect(answered.json<unknown>()).toEqual({ requestId, answer: "allow-once" });
    await stream.readUntil('"status":"finished"');
    await stream.cancel();
  });

  test("returns a step's request and response, 404 for a missing step and 400 for an invalid ID", async () => {
    const { thread } = await newChat("steps");
    const path = `${nestPath()}/threads/${thread.id}`;
    // The turn takes two folder checkpoints, so this waits for its end, not a set time.
    await waitFor(
      async () => (await request("GET", path)).json().thread,
      (head) => head.state === "idle" && head.turns === 1,
      "The turn didn't end.",
    );
    const window: TimelineWindow = (await request("GET", `${path}/timeline`)).json();
    const run = window.items.find((item) => item.kind === "step" && item.stepKind === "execute");
    if (!run) throw new Error("The timeline has no command step.");

    const opened = await request("GET", `${path}/steps/${encodeURIComponent(run.id)}`);
    expect(opened.statusCode).toBe(200);
    expect(opened.json<unknown>()).toMatchObject({
      step: {
        id: run.id,
        kind: "execute",
        title: "bun test",
        request: JSON.stringify({ command: "bun test", description: "Run the tests" }),
        // Like Claude Code, the fake agent sends command output through a terminal.
        response: "1 pass\n0 fail\n",
        responseCut: null,
        status: "finished",
      },
    });

    const missing = await request("GET", `${path}/steps/${encodeURIComponent(`${run.turnId}:99`)}`);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: "step-not-found" } });
    const bad = await request("GET", `${path}/steps/not%20a%20step`);
    expect(bad.statusCode).toBe(400);
  }, 15_000);

  test("restarting the API leaves a running turn running", async () => {
    const { thread } = await newChat("slow");
    const first = await follow(await baseUrl(), `threads=${thread.id}`);
    await first.readUntil("Working on it");
    await app.close();

    app = await createSignedInApp({ homePath: setup.homePath, chatsSocket: service.socket });
    request = api(app);
    listening = null;
    const head = (await request("GET", `${nestPath()}/threads/${thread.id}`)).json();
    expect(head.thread.state).toBe("running");
    const again = await follow(await baseUrl(), `threads=${thread.id}`);
    await again.readUntil("Working on it");
    await request("POST", `${nestPath()}/threads/${thread.id}/stop`);
    await again.readUntil('"status":"stopped"');
    await again.cancel();
  });

  test("two windows each hold three streams, and a request still answers", async () => {
    const base = await baseUrl();
    const { thread } = await newChat("Hello");
    const opened = await Promise.all(
      [1, 2].flatMap(() => [
        openEventStream(`${base}/v1/nests/${setup.nestId}/events`),
        openEventStream(`${base}/v1/settings/events`),
        openEventStream(`${base}${nestPath()}/events?threads=${thread.id}`),
      ]),
    );
    expect(opened.map(({ response }) => response.status)).toEqual([200, 200, 200, 200, 200, 200]);
    const answer = await fetch(`${base}${nestPath()}/threads`, {
      signal: AbortSignal.timeout(2_000),
    });
    expect(answer.status).toBe(200);
    await Promise.all(opened.map((stream) => stream.cancel()));
  });

  test("checks a new chat's folder, typed or in the Nest", async () => {
    const check = (body: object) => request("POST", `${nestPath()}/folders`, body);
    const typed = await check({ path: setup.work, in: "computer" });
    expect(typed.statusCode).toBe(200);
    expect(basename(typed.json<{ folder: string }>().folder)).toBe("work");

    const inNest = await check({ path: ".", in: "nest" });
    expect(inNest.statusCode).toBe(200);
    expect(inNest.json<{ folder: string }>().folder).not.toBe(".");

    for (const body of [
      { path: join(setup.work, "missing"), in: "computer" },
      { path: "relative/path", in: "computer" },
      { path: "../..", in: "nest" },
    ]) {
      const refused = await check(body);
      expect(refused.statusCode).toBe(400);
      expect(refused.json<unknown>()).toEqual({
        error: { code: "folder-not-found", message: "Folder not found." },
      });
    }
    expect((await check({ path: setup.work, in: "elsewhere" })).statusCode).toBe(400);
  });

  test("checks requests at the edge, and names what it doesn't know", async () => {
    const bad = await request("GET", `${nestPath()}/threads/not-a-chat`);
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ error: { code: "invalid-request" } });

    const missing = await request("GET", `${nestPath()}/threads/CONV-000000000000000000000000`);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: "thread-not-found" } });

    const nest = await request("GET", "/v1/nests/no-such-nest/chats/threads");
    expect(nest.statusCode).toBe(404);
    expect(nest.json()).toMatchObject({ error: { code: "nest-not-found" } });

    const agent = await request("POST", `${nestPath()}/threads`, {
      folder: setup.work,
      choice: { ...choice, agent: "nobody" },
      message: { key: newKey(), text: "Hello" },
    });
    expect(agent.statusCode).toBe(400);
    expect(agent.json()).toMatchObject({ error: { code: "agent-not-found" } });

    const extra = await request("POST", `${nestPath()}/threads`, {
      folder: setup.work,
      choice,
      message: { key: newKey(), text: "Hello" },
      env: { HOME: "/" },
    });
    expect(extra.statusCode).toBe(400);
  });
});

describe("Retrying the first message in a new chat", () => {
  test("returns the same chat for simultaneous requests and after a restart", async () => {
    const setup = await setUp();
    const threads = `/v1/nests/${setup.nestId}/chats/threads`;
    const payload = { folder: setup.work, choice, message: { key: newKey(), text: "Say pong" } };
    /** Each run restarts the API and Chats service with the same Home and state folder. */
    const run = async (use: (app: FastifyInstance) => Promise<void>) => {
      const service = await startService(setup.homePath, setup.stateFolder);
      const app = await createSignedInApp({
        homePath: setup.homePath,
        chatsSocket: service.socket,
      });
      try {
        await use(app);
      } finally {
        await app.close();
        await service.stop();
      }
    };
    const send = async (app: FastifyInstance, body: object = payload) => {
      const answer = await app.inject({ method: "POST", url: threads, payload: body });
      expect(answer.statusCode).toBe(200);
      return answer.json<NewThreadAnswer>();
    };
    /** Waits for each chat to finish at least one turn and go idle before counting turns. */
    const settled = (app: FastifyInstance) =>
      waitFor(
        async () =>
          (await app.inject({ method: "GET", url: threads })).json().threads as ThreadHead[],
        (heads) => heads.every(({ state, turns }) => state === "idle" && turns > 0),
        "The reply didn't end.",
      ).then((heads) => heads.map(({ id, turns }) => ({ id, turns })));
    try {
      let first: NewThreadAnswer | null = null;
      await run(async (app) => {
        const [one, two] = await Promise.all([send(app), send(app)]);
        expect(two.thread.id).toBe(one.thread.id);
        expect(two.message).toEqual(one.message);
        first = one;
        expect(await settled(app)).toEqual([{ id: one.thread.id, turns: 1 }]);
      });
      await run(async (app) => {
        const again = await send(app);
        expect(again.thread.id).toBe(first!.thread.id);
        expect(again.message).toEqual(first!.message);
        // A different key starts a new chat even when the text is identical.
        const other = await send(app, { ...payload, message: { key: newKey(), text: "Say pong" } });
        expect(other.thread.id).not.toBe(again.thread.id);
        // Changing the folder starts another chat even if the client reuses the key.
        const elsewhere = await send(app, { ...payload, folder: setup.homePath });
        expect([again.thread.id, other.thread.id]).not.toContain(elsewhere.thread.id);
        expect(elsewhere.thread.folder).not.toBe(again.thread.folder);
        expect(await settled(app)).toEqual(
          expect.arrayContaining([
            { id: again.thread.id, turns: 1 },
            { id: other.thread.id, turns: 1 },
            { id: elsewhere.thread.id, turns: 1 },
          ]),
        );
      });
    } finally {
      await tearDown(setup);
    }
  }, 30_000);
});

describe("Chats routes without the service", () => {
  test("answer that Chats isn't running once the service stops", async () => {
    const setup = await setUp();
    const service = await startService(setup.homePath, setup.stateFolder);
    const app = await createSignedInApp({ homePath: setup.homePath, chatsSocket: service.socket });
    try {
      expect((await app.inject({ method: "GET", url: "/v1/chats/agents" })).statusCode).toBe(200);
      await service.stop();
      for (const url of [
        "/v1/chats/agents",
        `/v1/nests/${setup.nestId}/chats/threads`,
        `/v1/nests/${setup.nestId}/chats/events?threads=CONV-000000000000000000000000`,
      ]) {
        const answer = await app.inject({ method: "GET", url });
        expect(answer.statusCode).toBe(503);
        expect(answer.json<unknown>()).toEqual({
          error: { code: "chats-not-running", message: "Chats isn't running." },
        });
      }
    } finally {
      await app.close();
      await tearDown(setup);
    }
  });
});

test("after a restart, only the old start ID triggers a resync", async () => {
  const setup = await setUp();
  const nestPath = `/v1/nests/${setup.nestId}/chats`;
  const run = async <T>(use: (request: ReturnType<typeof api>, base: string) => Promise<T>) => {
    const service = await startService(setup.homePath, setup.stateFolder);
    const app = await createSignedInApp({ homePath: setup.homePath, chatsSocket: service.socket });
    try {
      return await use(api(app), await listenLocally(app));
    } finally {
      await app.close();
      await service.stop();
    }
  };
  const firstEvent = async (base: string, query: string) => {
    const stream = await openEventStream(`${base}${nestPath}/events?${query}`);
    const [first] = events(await stream.readUntil("event: chats"));
    await stream.cancel();
    return first?.data.type;
  };
  try {
    const { id, before } = await run(async (request) => {
      const created = await request("POST", `${nestPath}/threads`, {
        folder: setup.work,
        choice,
        message: { key: newKey(), text: "Hello" },
      });
      const { id } = created.json<NewThreadAnswer>().thread;
      await waitFor(
        async () => (await request("GET", `${nestPath}/threads/${id}`)).json().thread,
        (head) => head.state === "idle" && head.turns === 1,
        "The turn didn't end.",
      );
      const window = await request("GET", `${nestPath}/threads/${id}/timeline`);
      return { id, before: window.json<TimelineWindow>() };
    });
    await run(async (request, base) => {
      const window = await request("GET", `${nestPath}/threads/${id}/timeline`);
      const now = window.json<TimelineWindow>();
      expect(now.start).not.toBe(before.start);
      // Both runs can have a sequence number of 0, so only the start ID reveals the restart.
      const old = `threads=${id}&after=${id}:0&start=${before.start}`;
      expect(await firstEvent(base, old)).toBe("resync");

      // With the current start ID, the stream can continue from the last event.
      const next = firstEvent(base, `threads=${id}&after=${id}:${now.seq}&start=${now.start}`);
      await request("POST", `${nestPath}/threads/${id}/messages`, { key: newKey(), text: "Hello" });
      expect(await next).not.toBe("resync");
    });
  } finally {
    await tearDown(setup);
  }
}, 30_000);
