import { applyChatsEvent, timelineFromWindow } from "@nido/chats/client";
import { TurnIdSchema, type ChatsEvent, type TimelineItem } from "@nido/chats/contract";
import {
  isAgentOptionsAnswer,
  isAttachment,
  isChatsEvent,
  isFolderCheckAnswer,
  isNewThreadAnswer,
  isSendMessageAnswer,
  isStopAnswer,
  isThreadAnswer,
  isThreadListAnswer,
  isTimelineWindow,
} from "@nido/chats/contract/guards";
import { replayTimes } from "@nido/chats/testing/replay";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isApiErrorBody,
  isAudioDetails,
  isEnsuredItemId,
  isItemDetails,
  isItemListing,
  isItemSummary,
  isNameSearchResult,
  isNestList,
  isNestSummary,
  isPageDocument,
  isPageGroups,
  isProjectList,
  isTextRead,
  isTrashList,
  isVideoCaptions,
} from "@/api/api-guards";
import { nestPath } from "@/api/content-queries";
import { isPageFieldsAnswer } from "@/api/page-field-queries";
import { demoChatReply, demoChatStreams } from "./chats-answers";
import chatsAnswers from "./chats-answers.json";
import { demoAnswers } from "./demo-answers";
import { resetDemoChatReplies } from "./demo-chat-replies";

// `src/test/setup.ts` serves `demoHandlers` to every unit test.
const nestId = demoAnswers.nest.id;
const nestUrl = nestPath(nestId, "");
const peeks = [
  ["shown", false],
  ["withHidden", true],
] as const;
const rawFiles = Object.keys(import.meta.glob("./raw/*")).map((file) =>
  file.slice("./raw/".length),
);

async function answer(route: string, init?: RequestInit) {
  const response = await fetch(route, init);
  const body: unknown = await response.json();
  return { status: response.status, body };
}

async function expectAnswer(route: string, guard: (value: unknown) => boolean, init?: RequestInit) {
  const { status, body } = await answer(route, init);
  expect(status, route).toBe(200);
  expect(guard(body), route).toBe(true);
}

describe("demo handlers", () => {
  it("answer every recorded route with a body the client accepts", async () => {
    await expectAnswer("/v1/nests", isNestList);
    await expectAnswer(nestUrl, isNestSummary);
    for (const [peek, showHidden] of peeks) {
      for (const path of Object.keys(demoAnswers.listings[peek])) {
        await expectAnswer(nestPath(nestId, "/items", { path, showHidden }), isItemListing);
      }
      for (const name of Object.keys(demoAnswers.search[peek])) {
        await expectAnswer(
          nestPath(nestId, "/items/search", { name, showHidden }),
          isNameSearchResult,
        );
      }
      for (const path of Object.keys(demoAnswers.pageListings[peek])) {
        await expectAnswer(
          nestPath(nestId, "/items", { path, showHidden, pagesOnly: true }),
          isItemListing,
        );
      }
      for (const name of Object.keys(demoAnswers.pageSearch[peek])) {
        await expectAnswer(
          nestPath(nestId, "/items/search", { name, showHidden, pagesOnly: true }),
          isNameSearchResult,
        );
      }
      await expectAnswer(nestPath(nestId, "/projects", { showHidden }), isProjectList);
      await expectAnswer(nestPath(nestId, "/pages", { showHidden }), isPageGroups);
    }
    await expectAnswer(nestPath(nestId, "/trash"), isTrashList);
    for (const path of Object.keys(demoAnswers.byPath)) {
      await expectAnswer(nestPath(nestId, "/items/by-path", { path }), isItemSummary);
    }
    for (const id of Object.keys(demoAnswers.byId)) {
      await expectAnswer(`/v1/items/${id}`, isItemDetails);
    }
    for (const path of Object.keys(demoAnswers.text)) {
      await expectAnswer(nestPath(nestId, "/items/text", { path }), isTextRead);
    }
    for (const path of Object.keys(demoAnswers.documents)) {
      await expectAnswer(nestPath(nestId, "/items/document", { path }), isPageDocument);
      await expectAnswer(nestPath(nestId, "/items/fields", { path }), isPageFieldsAnswer);
    }
    for (const path of Object.keys(demoAnswers.captions)) {
      await expectAnswer(nestPath(nestId, "/items/captions", { path }), isVideoCaptions);
    }
    for (const path of Object.keys(demoAnswers.audioDetails)) {
      await expectAnswer(nestPath(nestId, "/items/audio-details", { path }), isAudioDetails);
    }
  });

  it('answer a Page document read that names its revision with "unchanged"', async () => {
    const [path, document] = Object.entries(demoAnswers.documents)[0]!;
    const route = (unlessRevision: string) =>
      nestPath(nestId, "/items/document", { path, unlessRevision });
    expect((await answer(route(document.revision))).body).toEqual({
      schema: "nido.page-document.v1",
      unchanged: true,
      revision: document.revision,
    });
    await expectAnswer(route("another revision"), isPageDocument);
  });

  it("give every item with an ID the same ID when it's opened", async () => {
    const items = Object.values(demoAnswers.listings.withHidden).flatMap(({ items }) => items);
    const withIds = items.filter((item) => item.id !== null);
    expect(withIds.length).toBeGreaterThan(0);
    for (const item of withIds) {
      const init = { method: "POST", body: JSON.stringify({ path: item.path }) };
      const { body } = await answer(`${nestUrl}/items/identify`, init);
      expect(isEnsuredItemId(body) && body.id, item.path).toBe(item.id);
      expect(demoAnswers.byId[item.id!]?.summary.path).toBe(item.path);
    }
  });

  it("answer a Page save with saved, and keep nothing", async () => {
    const [path, document] = Object.entries(demoAnswers.documents)[0]!;
    const route = `${nestUrl}/items/document/edits`;
    const save = (url: string) =>
      answer(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          path,
          id: document.pageId,
          revision: document.revision,
          edits: [{ parent: null, from: 0, to: 1, blocks: [] }],
        }),
      });
    expect(await save(route)).toEqual({
      status: 200,
      body: {
        status: "saved",
        nestId,
        path,
        revision: document.revision,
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
      },
    });
    // The Page reads as recorded.
    const read = await answer(nestPath(nestId, "/items/document", { path }));
    expect(read.body).toEqual(document);
    expect((await save(`${nestPath("another-nest", "")}/items/document/edits`)).status).toBe(404);
  });

  it("keep a file for every raw answer", () => {
    const files = [...Object.values(demoAnswers.raw), ...Object.values(demoAnswers.covers)];
    expect(files.length).toBeGreaterThan(0);
    expect(rawFiles.toSorted()).toEqual(files.toSorted());
  });

  it("keep a cover for every audio file whose details have one", () => {
    const withCovers = Object.entries(demoAnswers.audioDetails).filter(([, { cover }]) => cover);
    expect(withCovers.length).toBeGreaterThan(0);
    expect(Object.keys(demoAnswers.covers).toSorted()).toEqual(
      withCovers.map(([path]) => path).toSorted(),
    );
  });

  it("answer 404 for what wasn't recorded and for another Nest", async () => {
    for (const [route, code] of [
      [nestPath(nestId, "/items", { path: "nowhere" }), "not-found"],
      [nestPath(nestId, "/items/search", { name: "not recorded" }), "not-found"],
      [nestPath(nestId, "/items/text", { path: "inbox/quick-note.md", force: true }), "not-found"],
      [nestPath(nestId, "/raw", { path: "inbox/quick-note.md" }), "not-found"],
      [
        nestPath(nestId, "/items/audio-cover", { path: "resources/samples/sample.ogg" }),
        "not-found",
      ],
      [nestPath(nestId, "/items/document", { path: "resources/samples/notes.txt" }), "not-found"],
      [nestPath("another-nest", "/items", { path: "." }), "nest-not-found"],
      ["/v1/items/01900000-0000-7000-8000-999999999999", "item-not-found"],
    ] as const) {
      const { status, body } = await answer(route);
      expect(status, route).toBe(404);
      expect(isApiErrorBody(body) && body.error.code, route).toBe(code);
    }
  });
});

describe("demo attachments", () => {
  it("answer with the file's last name, kind and size", async () => {
    const route = nestPath(nestId, "/chats/attachments", { name: "docs/report.pdf" });
    const { status, body } = await answer(route, { method: "POST", body: "%PDF-1.7" });
    expect(status).toBe(200);
    expect(isAttachment(body)).toBe(true);
    expect(body).toMatchObject({ name: "report.pdf", kind: "pdf", size: 8 });
  });
});

describe("demo chats stream", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** What the events route streams for `query` in `ms` of fake time: each event and its ID. */
  async function streamFor(query: Record<string, string>, ms: number, init?: RequestInit) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const response = await fetch(nestPath(nestId, "/chats/events", query), init);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    if (!response.body) throw new Error("The events route answered with no body.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const reading = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        text += decoder.decode(value, { stream: true });
      }
    })();
    await vi.advanceTimersByTimeAsync(ms);
    await reader.cancel();
    await reading;
    const frames = text.split("\n\n").filter((frame) => frame.includes("event: chats"));
    return frames.map((frame) => {
      const event: unknown = JSON.parse(/^data: (.*)$/m.exec(frame)?.[1] ?? "null");
      if (!isChatsEvent(event))
        throw new Error(`The events route sent an unreadable event: ${frame}`);
      return { id: /^id: (.*)$/m.exec(frame)?.[1], event };
    });
  }

  const chats = Object.entries(demoChatStreams);
  const longest = Math.max(...chats.map(([, events]) => replayTimes(events).at(-1) ?? 0));

  it("replays every recorded chat with the same events in the same order", async () => {
    expect(chats.length).toBeGreaterThan(0);
    for (const [thread, events] of chats) {
      const streamed = await streamFor({ threads: thread }, longest + 1_000);
      expect(streamed.map(({ event }) => event)).toEqual(events);
      expect(streamed.at(-1)?.id).toBe(`${thread}:${events.at(-1)?.seq}`);
    }
  });

  it("plays a reply over time, not at once", async () => {
    const [[thread, events] = ["", []]] = chats;
    const streamed = await streamFor({ threads: thread }, 1);
    expect(streamed.length).toBeGreaterThan(0);
    expect(streamed.length).toBeLessThan(events.length);
  });

  it("starts after the number the browser saw last", async () => {
    const [[thread, events] = ["", []]] = chats;
    const streamed = await streamFor({ threads: thread }, longest + 1_000, {
      headers: { "Last-Event-ID": `${thread}:3` },
    });
    expect(streamed.map(({ event }) => event)).toEqual(events.filter(({ seq }) => seq > 3));
  });

  it("ignores a Last-Event-ID it can't read, and starts after the number in after", async () => {
    const [[thread, events] = ["", []]] = chats;
    const streamed = await streamFor({ threads: thread, after: `${thread}:5` }, longest + 1_000, {
      headers: { "Last-Event-ID": "not-a-position" },
    });
    expect(streamed.map(({ event }) => event)).toEqual(events.filter(({ seq }) => seq > 5));
  });

  it("follows several chats in one stream", async () => {
    const threads = chats.slice(0, 2).map(([thread]) => thread);
    const streamed = await streamFor({ threads: threads.join(",") }, longest + 1_000);
    for (const thread of threads) {
      expect(streamed.map(({ event }) => event).filter((event) => event.thread === thread)).toEqual(
        demoChatStreams[thread],
      );
    }
    expect(streamed.at(-1)?.id?.split(",").toSorted()).toEqual(
      threads.map((thread) => `${thread}:${demoChatStreams[thread]?.at(-1)?.seq}`).toSorted(),
    );
  });

  it("answers 400 for a request it can't read and 404 for another Nest", async () => {
    expect((await fetch(nestPath(nestId, "/chats/events"))).status).toBe(400);
    const another = await answer(nestPath("another-nest", "/chats/events", { threads: "x" }));
    expect(another.status).toBe(404);
  });
});

describe("demo chats", () => {
  const chatUrl = (thread: string) => nestPath(nestId, `/chats/threads/${thread}`);

  it("open each chat at its start, where its stream reaches what a reload shows", async () => {
    // Thinking isn't kept in the transcript, so a window read later no longer has it.
    const shown = (items: readonly TimelineItem[]) =>
      items.filter(({ kind }) => kind !== "thinking");
    for (const [thread, events] of Object.entries(demoChatStreams)) {
      const head = await answer(chatUrl(thread));
      const window = await answer(`${chatUrl(thread)}/timeline`);
      if (!isThreadAnswer(head.body) || !isTimelineWindow(window.body)) {
        throw new Error(`The demo answered ${thread} with a body the client can't read.`);
      }
      expect(window.body.seq).toBe(0);
      const played = events.reduce(
        applyChatsEvent,
        timelineFromWindow(window.body, head.body.thread),
      );
      // A reload at the end: the window the API answered then, and the stream after its number.
      const recorded = chatsAnswers.chats[thread as keyof typeof chatsAnswers.chats];
      if (!isTimelineWindow(recorded.timeline) || !isThreadAnswer(recorded.head)) {
        throw new Error(`The recorded answers for ${thread} can't be read.`);
      }
      const reloaded = events.reduce(
        applyChatsEvent,
        timelineFromWindow(recorded.timeline, recorded.head.thread),
      );
      expect(shown(played.items)).toEqual(shown(reloaded.items));
      expect(played.requests).toEqual(reloaded.requests);
      expect(played.head).toEqual(recorded.head.thread);
      expect(played.seq).toBe(events.at(-1)?.seq);
    }
  });

  it("answer 404 for a chat that wasn't recorded and for another Nest", async () => {
    const missing = await answer(chatUrl("CONV-ffffffffffffffffffffffff"));
    expect(missing.status).toBe(404);
    expect(isApiErrorBody(missing.body) && missing.body.error.code).toBe("thread-not-found");
    const [thread = ""] = Object.keys(demoChatStreams);
    const another = await answer(nestPath("another-nest", `/chats/threads/${thread}/timeline`));
    expect(another.status).toBe(404);
  });
});

describe("demo chat replies", () => {
  const [thread = "", recorded = []] = Object.entries(demoChatStreams)[0] ?? [];
  const last = recorded.at(-1)?.seq ?? 0;
  const lastTurn = recorded.findLast((event) => event.type === "turn");
  const replyText = demoChatReply.events.flatMap((event) =>
    event.type === "text" ? [event.append] : [],
  );
  const chatUrl = (path: string) => nestPath(nestId, `/chats/threads/${thread}${path}`);

  afterEach(() => {
    resetDemoChatReplies();
    vi.useRealTimers();
  });

  it("returns chat matches oldest first and skips the first `after` matches", async () => {
    const search = async (after: number) =>
      (await (await fetch(chatUrl(`/search?q=PONG&after=${after}`))).json()) as {
        total: number;
        matches: { text: string }[];
      };
    const { total, matches } = await search(0);
    expect(total).toBeGreaterThan(1);
    expect(matches).toHaveLength(total);
    expect((await search(1)).matches).toEqual(matches.slice(1));
    expect((await fetch(chatUrl("/search?q="))).status).toBe(400);
  });

  /** Follows the chat after `after`; `events()` gives what it streamed so far. */
  async function follow(after: number) {
    const response = await fetch(
      nestPath(nestId, "/chats/events", { threads: thread, after: `${thread}:${after}` }),
    );
    if (!response.body) throw new Error("The events route answered with no body.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const reading = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        text += decoder.decode(value, { stream: true });
      }
    })();
    return {
      events: (): ChatsEvent[] =>
        text
          .split("\n\n")
          .filter((frame) => frame.includes("event: chats"))
          .map((frame) => {
            const event: unknown = JSON.parse(/^data: (.*)$/m.exec(frame)?.[1] ?? "null");
            if (!isChatsEvent(event)) throw new Error(`An unreadable event: ${frame}`);
            return event;
          }),
      close: async () => {
        await reader.cancel();
        await reading;
      },
    };
  }

  const send = async (key: string, text: string) => {
    const { status, body } = await answer(chatUrl("/messages"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key, text }),
    });
    expect(status).toBe(200);
    if (!isSendMessageAnswer(body)) throw new Error("The demo's send answer can't be read.");
    return body;
  };

  const stop = async () => {
    const { status, body } = await answer(chatUrl("/stop"), { method: "POST" });
    expect(status).toBe(200);
    if (!isStopAnswer(body)) throw new Error("The demo's stop answer can't be read.");
    return body;
  };

  const texts = (events: readonly ChatsEvent[]) =>
    events.flatMap((event) => (event.type === "text" ? [event.append] : []));
  const messages = (events: readonly ChatsEvent[]) =>
    events.flatMap((event) =>
      event.type === "item" && event.item.kind === "message" ? [event.item.text] : [],
    );
  const heads = (events: readonly ChatsEvent[]) =>
    events.flatMap((event) => (event.type === "thread" ? [event.head.state] : []));

  it("plays the recorded reply after a message, in the chat, after its recorded stream", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stream = await follow(last);
    const sent = await send("demo-test-1", "Hello there");
    expect(sent).toMatchObject({ key: "demo-test-1", queued: false });
    expect(TurnIdSchema.safeParse(sent.turnId).success).toBe(true);
    // Slower than recorded, so there's time to stop it.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(texts(stream.events()).length).toBeLessThan(replyText.length);
    await vi.advanceTimersByTimeAsync(20_000);
    const events = stream.events();
    await stream.close();

    expect(events.map(({ seq }) => seq)).toEqual(events.map((_, index) => last + index + 1));
    expect(events.every((event) => event.thread === thread)).toBe(true);
    expect(messages(events)).toEqual(["Hello there"]);
    expect(texts(events)).toEqual(replyText);
    expect(heads(events)).toEqual(["running", "idle"]);
    const turns = events.flatMap((event) => (event.type === "turn" ? [event.turn] : []));
    expect(turns.map(({ id, parent, status }) => ({ id, parent, status }))).toEqual([
      { id: sent.turnId, parent: lastTurn?.turn.id, status: "running" },
      { id: sent.turnId, parent: lastTurn?.turn.id, status: "finished" },
    ]);
    // The chat's own timeline takes them after its recorded stream.
    const played = [...recorded, ...events].reduce(
      applyChatsEvent,
      timelineFromWindow({
        items: [],
        turns: [],
        requests: [],
        hasMore: false,
        seq: 0,
        start: "00000000-0000-4000-9000-000000000001",
      }),
    );
    expect(played.stale).toBe(false);
    expect(played.head?.state).toBe("idle");
    expect(played.items.at(-1)).toMatchObject({ kind: "reply-text", text: replyText.join("") });
  });

  it("gives a key the same answer, and a message sent while a reply plays waits for it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stream = await follow(last);
    const first = await send("demo-test-1", "First");
    expect(await send("demo-test-1", "First")).toEqual(first);
    const second = await send("demo-test-2", "Second");
    expect(second.queued).toBe(true);
    await vi.advanceTimersByTimeAsync(40_000);
    const events = stream.events();
    await stream.close();
    expect(messages(events)).toEqual(["First", "Second"]);
    expect(texts(events)).toEqual([...replyText, ...replyText]);
    // The first event still says "idle" because "Second" joins the queue before
    // the reply to "First" starts.
    expect(heads(events)).toEqual(["idle", "running", "idle", "running", "idle"]);
    const secondStart = events.find(
      (event) => event.type === "turn" && event.turn.id === second.turnId,
    );
    expect(secondStart?.type === "turn" && secondStart.turn.parent).toBe(first.turnId);
  });

  it("ends the reply on Stop as the recorded stop did, then plays the message waiting", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stream = await follow(last);
    expect(await stop()).toEqual({ turnId: null });
    const first = await send("demo-test-1", "First");
    const second = await send("demo-test-2", "Second");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await stop()).toEqual({ turnId: first.turnId });
    const stoppedAt = stream.events().length;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await stop()).toEqual({ turnId: second.turnId });
    await vi.advanceTimersByTimeAsync(20_000);
    const events = stream.events();
    await stream.close();
    expect(events.length).toBeGreaterThan(stoppedAt);
    const ended = events.flatMap((event) =>
      event.type === "turn" && event.turn.status !== "running" ? [event.turn] : [],
    );
    expect(ended.map(({ id, status, stopReason }) => ({ id, status, stopReason }))).toEqual([
      { id: first.turnId, status: "stopped", stopReason: "cancelled" },
      { id: second.turnId, status: "stopped", stopReason: "cancelled" },
    ]);
    expect(texts(events).length).toBeLessThan(replyText.length * 2);
    expect(heads(events).at(-1)).toBe("idle");
    expect(await stop()).toEqual({ turnId: null });
  });

  it("keeps the turn before as the parent of a reply stopped before its turn started", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stream = await follow(last);
    const sent = await send("demo-test-1", "Hello");
    expect(await stop()).toEqual({ turnId: sent.turnId });
    await vi.advanceTimersByTimeAsync(20_000);
    const events = stream.events();
    await stream.close();
    const turns = events.flatMap((event) => (event.type === "turn" ? [event.turn] : []));
    expect(turns.map(({ id, parent, status }) => ({ id, parent, status }))).toEqual([
      { id: sent.turnId, parent: lastTurn?.turn.id, status: "stopped" },
    ]);
    expect(texts(events)).toEqual([]);
  });

  it("sends a stream opened again what was sent live, at once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await send("demo-test-1", "Hello");
    await vi.advanceTimersByTimeAsync(20_000);
    const again = await follow(last);
    await vi.advanceTimersByTimeAsync(1);
    const events = again.events();
    await again.close();
    expect(messages(events)).toEqual(["Hello"]);
    expect(texts(events)).toEqual(replyText);
  });

  it("answers 400 for a message it can't read and 404 for a chat that wasn't recorded", async () => {
    const post = (url: string, body: object) =>
      answer(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await post(chatUrl("/messages"), { key: "demo-test-1" })).status).toBe(400);
    const missing = nestPath(nestId, "/chats/threads/CONV-ffffffffffffffffffffffff");
    expect((await post(`${missing}/messages`, { key: "demo-test-1", text: "Hi" })).status).toBe(
      404,
    );
    expect((await post(`${missing}/stop`, {})).status).toBe(404);
  });
});

describe("demo new chats", () => {
  const post = (path: string, body: object) =>
    answer(nestPath(nestId, path), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const start = (key: string, text: string) =>
    post("/chats/threads", {
      folder: "~/code/shop-web",
      choice: { agent: "claude", model: null, effort: null, mode: null },
      message: { key, text },
    });

  afterEach(() => {
    resetDemoChatReplies();
    vi.useRealTimers();
  });

  it("name a folder in the Nest or on the computer, and refuse a path that isn't one", async () => {
    const folder = async (body: object) => {
      const { status, body: checked } = await post("/chats/folders", body);
      expect(status).toBe(200);
      if (!isFolderCheckAnswer(checked)) throw new Error("The demo's folder answer can't be read.");
      return checked.folder;
    };
    expect(await folder({ path: ".", in: "nest" })).toBe("~/nido/nests/personal");
    expect(await folder({ path: "projects/software-project", in: "nest" })).toBe(
      "~/nido/nests/personal/projects/software-project",
    );
    expect(await folder({ path: "~/code/shop-web/", in: "computer" })).toBe("~/code/shop-web");
    for (const body of [
      { path: "code", in: "computer" },
      { path: "../..", in: "nest" },
    ]) {
      expect(await post("/chats/folders", body)).toEqual({
        status: 400,
        body: { error: { code: "folder-not-found", message: "Folder not found." } },
      });
    }
    expect((await post("/chats/folders", { path: ".", in: "elsewhere" })).status).toBe(400);
  });

  it("list available models and save the selected model for the next turn", async () => {
    const options = await answer("/v1/chats/agents/fake/options");
    if (!isAgentOptionsAnswer(options.body)) throw new Error("The demo's options can't be read.");
    const { models } = options.body;
    expect(models.length).toBeGreaterThan(1);
    const { body } = await start("demo-model-1", "Fix the checkout");
    if (!isNewThreadAnswer(body)) throw new Error("The demo's new chat answer can't be read.");
    const chat = nestPath(nestId, `/chats/threads/${body.thread.id}`);
    expect((await answer(`${chat}/options`)).body).toEqual(options.body);
    const next = { model: models[1]?.id ?? null, effort: null };
    const changed = await answer(chat, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ next }),
    });
    expect(isThreadAnswer(changed.body) && changed.body.thread.next).toMatchObject(next);
  });

  it("start a chat titled by its first line, first in the list, and play the reply in it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { status, body } = await start("demo-new-1", "\nFix the checkout\nIt double-charges.");
    expect(status).toBe(200);
    if (!isNewThreadAnswer(body)) throw new Error("The demo's new chat answer can't be read.");
    expect(body.thread).toMatchObject({ title: "Fix the checkout", folder: "~/code/shop-web" });
    expect(body.thread.path).toBeNull();
    expect((await start("demo-new-1", "Fix the checkout")).body).toEqual(body);

    const list = await answer(nestPath(nestId, "/chats/threads"));
    if (!isThreadListAnswer(list.body)) throw new Error("The demo's chats can't be read.");
    expect(list.body.threads[0]?.id).toBe(body.thread.id);
    const head = await answer(nestPath(nestId, `/chats/threads/${body.thread.id}`));
    expect(isThreadAnswer(head.body) && head.body.thread.id).toBe(body.thread.id);

    await vi.advanceTimersByTimeAsync(20_000);
    const after = await answer(nestPath(nestId, "/chats/threads"));
    if (!isThreadListAnswer(after.body)) throw new Error("The demo's chats can't be read.");
    expect(after.body.threads[0]?.turns).toBe(1);
    expect(after.body.threads[0]?.path).toContain(`/${body.thread.id}/transcript.md`);
  });

  it("refuse a new chat it can't read", async () => {
    expect((await post("/chats/threads", { folder: "~/code" })).status).toBe(400);
  });
});
