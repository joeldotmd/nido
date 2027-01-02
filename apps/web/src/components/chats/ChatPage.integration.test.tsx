import { resetKeptReplies } from "@nido/chats/screens";
import { compactId } from "@nido/core/addresses";
import { FOLLOW_REPLIES_NOTICE } from "@nido/core/setting-choices";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  waitForElementToBeRemoved,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetInstallProgress } from "@/api/agent-installs";
import { demoChatStreams } from "@/demo/chats-answers";
import chatsAnswers from "@/demo/chats-answers.json";
import { resetDemoChatReplies } from "@/demo/demo-chat-replies";
import { demoAnswers } from "@/demo/demo-answers";
import { FakeEventSource } from "@/test/fake-event-source";
import { server } from "@/test/msw-server";
import { stubElementSize } from "@/test/element-size";
import { firstPage, renderNido } from "@/test/render-nido";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { apiConnection } from "@/api/api-connection";
import { COMMAND_SHORTCUTS } from "../nido/keyboard-shortcuts";
import { resetKeptChats } from "./kept-chats";
import { resetDrafts } from "./use-draft";
import { resetOutboxes } from "./use-outbox";
import { resetUndos } from "./use-waiting";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const chatId = "CONV-000000000000000000000001";
const recorded = chatsAnswers.chats[chatId];
const events = demoChatStreams[chatId] ?? [];

/** The chat's stream, as last opened. */
const chatStream = () =>
  waitFor(() => {
    const source = FakeEventSource.instances.findLast(
      ({ url, readyState }) => url.includes("/chats/events") && readyState !== 2,
    );
    expect(source).toBeDefined();
    return source!;
  });
const after = (source: FakeEventSource) =>
  new URL(source.url, "http://localhost").searchParams.get("after");
const startOf = (source: FakeEventSource) =>
  new URL(source.url, "http://localhost").searchParams.get("start");

/**
 * Waits until the open stream continues after `seq`. A load that just answered draws first, and
 * its new stream opens in an effect after that, so the stream before it can still be open a moment.
 */
const streamsAfter = (seq: number) =>
  waitFor(() => {
    const source = FakeEventSource.instances.findLast(
      ({ url, readyState }) => url.includes("/chats/events") && readyState !== 2,
    );
    expect(source && after(source)).toBe(`${chatId}:${seq}`);
  });

/**
 * When a live stream closes, the app requests settings to check whether the user
 * is still signed in. Without a response, it treats the whole server as unreachable
 * and hides “Reconnecting…” in the chat.
 */
const answerSettings = () =>
  server.use(
    http.get("/v1/settings", () =>
      HttpResponse.json({
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: DEFAULT_SETTING_VALUES,
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      }),
    ),
  );

let visibility: DocumentVisibilityState = "visible";
const showTab = (state: DocumentVisibilityState) => {
  visibility = state;
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
};

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "clipboard");
  Reflect.deleteProperty(navigator, "mediaDevices");
  resetInstallProgress();
  resetDrafts();
  resetOutboxes();
  resetKeptChats();
  resetKeptReplies();
  resetUndos();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a chat in its tab", () => {
  it("hides Dictate on unsupported computers and reports missing HTTPS with a model in use", async () => {
    renderNido(`${nest}/chats/${chatId}`);
    await screen.findByRole("textbox", { name: /^Message / }, firstPage);
    expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
    cleanup();

    server.use(
      http.get("/v1/chats/speech", () =>
        HttpResponse.json({ supported: true, inUse: "sample-model", models: [] }),
      ),
    );
    vi.stubGlobal("isSecureContext", false);
    renderNido(`${nest}/chats/${chatId}`);
    fireEvent.click(await screen.findByRole("button", { name: "Dictate" }, firstPage));
    expect(await screen.findByRole("alert")).toHaveTextContent("Dictation requires HTTPS.");
    expect(screen.getByRole("textbox", { name: /^Message / })).toBeInTheDocument();
  });

  it("checks HTTPS before offering to install dictation from the microphone button", async () => {
    const model = {
      id: "sample-model",
      name: "Sample",
      shortName: "Sample",
      maker: "Sample",
      license: "MIT",
      credit: null,
      downloadBytes: 716_000_000,
      installedBytes: null,
      memoryBytes: 830_000_000,
      wordErrorRate: null,
      speed: null,
      languages: ["English"],
      state: "not-installed",
    };
    const requests: string[] = [];
    let answer: object = { supported: true, inUse: null, models: [model] };
    server.use(
      http.get("/v1/chats/speech", () => HttpResponse.json(answer)),
      http.all("/v1/chats/speech/models/sample-model/install", async ({ request }) => {
        requests.push(`${request.method} ${await request.text()}`);
        return HttpResponse.json({
          supported: true,
          inUse: null,
          models: [{ ...model, state: "installing" }],
        });
      }),
    );
    // On an insecure page, Dictate explains why the microphone is unavailable.
    vi.stubGlobal("isSecureContext", false);
    renderNido(`${nest}/chats/${chatId}`);
    const mic = await screen.findByRole("button", { name: "Dictate" }, firstPage);
    fireEvent.click(mic);
    expect(await screen.findByRole("alert")).toHaveTextContent("Dictation requires HTTPS.");
    expect(screen.queryByRole("region", { name: "Dictation" })).toBeNull();

    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("AudioWorkletNode", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {} });
    await new Promise((done) => setTimeout(done, 600));
    fireEvent.click(mic);
    const card = await screen.findByRole("region", { name: "Dictation" });
    expect(mic).toHaveAttribute("aria-controls", card.id);
    const install = within(card).getByRole("button", { name: "Install" });
    expect(install).toHaveFocus();
    await new Promise((done) => setTimeout(done, 600));
    fireEvent.click(install);
    expect(card.textContent).toMatch(/Installing · 0s.*Downloading 0 of 716 MB…/);
    // Double-clicking Install should leave the download running.
    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    await new Promise((done) => setTimeout(done, 600));
    expect(requests).toHaveLength(1);
    const cancel = within(card).getByRole("button", { name: "Cancel" });
    cancel.focus();
    fireEvent.click(cancel);
    await waitFor(() => expect(requests).toEqual(['POST {"fromScreen":true}', "DELETE {}"]));

    answer = { supported: true, inUse: model.id, models: [{ ...model, state: "installed" }] };
    const ended = { modelId: model.id, startedAt: "2026-12-28T08:00:00.000Z", elapsedMs: 1 };
    const stream = FakeEventSource.instances.findLast(
      ({ url }) => url === "/v1/chats/agents/events",
    );
    act(() =>
      stream?.emit("speech-install", {
        ...ended,
        type: "install-ended",
        end: { kind: "installed" },
      }),
    );
    expect(card).toHaveTextContent("Dictation is ready.");
    expect(mic).toHaveFocus();
    await waitForElementToBeRemoved(card, { timeout: 5_000 });
  });

  it("catches up after a hidden tab misses the end of a dictation install", async () => {
    const model = {
      id: "sample-model",
      name: "Sample",
      shortName: "Sample",
      maker: "Sample",
      license: "MIT",
      credit: null,
      downloadBytes: 716_000_000,
      installedBytes: null,
      memoryBytes: 830_000_000,
      wordErrorRate: null,
      speed: null,
      languages: ["English"],
      state: "installing",
    };
    let answer: object = { supported: true, inUse: null, models: [model] };
    server.use(http.get("/v1/chats/speech", () => HttpResponse.json(answer)));
    vi.stubGlobal("AudioWorkletNode", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {} });
    vi.stubGlobal("isSecureContext", true);
    renderNido(`${nest}/chats/${chatId}`);
    fireEvent.click(await screen.findByRole("button", { name: "Dictate" }, firstPage));
    const card = await screen.findByRole("region", { name: "Dictation" });
    // The simulated click has detail 0, just like a keyboard click.
    expect(within(card).getByRole("button", { name: "Cancel" })).toHaveFocus();
    const stream = () =>
      FakeEventSource.instances.findLast(({ url }) => url === "/v1/chats/agents/events");
    act(() =>
      stream()?.emit("speech-install", {
        modelId: model.id,
        startedAt: "2026-12-28T08:00:00.000Z",
        elapsedMs: 1_000,
        type: "install-step",
        step: { kind: "downloading", bytes: 212_000_000, totalBytes: 716_000_000 },
      }),
    );
    expect(card).toHaveTextContent("Downloading 212 of 716 MB…");
    const first = stream();

    showTab("hidden");
    answer = { supported: true, inUse: model.id, models: [{ ...model, state: "installed" }] };
    showTab("visible");
    await waitFor(() => expect(stream()).not.toBe(first));
    act(() => stream()?.emit("open", ""));
    await waitFor(() => expect(card).not.toBeInTheDocument());

    // Another window removes the model while this tab is visible.
    answer = {
      supported: true,
      inUse: null,
      models: [{ ...model, state: "not-installed" }],
    };
    act(() => stream()?.emit("speech-install", { type: "removed", modelId: model.id }));
    await waitFor(() => {
      const open = screen.queryByRole("region", { name: "Dictation" });
      if (!open) fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
      expect(open).toHaveTextContent("Not installed");
    });
  });

  it("catches up on a reload: what the window holds, then the stream after its number", async () => {
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () =>
        HttpResponse.json(recorded.timeline),
      ),
    );
    renderNido(`${nest}/chats/${chatId}`);
    expect(await screen.findByText("pong", {}, firstPage)).toBeInTheDocument();
    await streamsAfter(recorded.timeline.seq);
  });

  /** Counts timeline requests and leaves them unanswered while `held` is true. */
  const countLoads = (answer: () => object = () => recorded.timeline) => {
    stubElementSize();
    const loads = { count: 0, held: false };
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", async () => {
        loads.count += 1;
        if (loads.held) await new Promise(() => {});
        return HttpResponse.json(answer());
      }),
    );
    return loads;
  };
  /** Opens a folder in a second tab, then shows the chat's tab again. */
  const leaveAndReturn = async () => {
    const tabs = () =>
      within(screen.getByRole("tablist", { name: "Open tabs" })).queryAllByRole("tab");
    await waitFor(() => expect(tabs()).toHaveLength(1));
    const explorer = screen.getByRole("navigation", { name: "Explorer" });
    fireEvent(
      await within(explorer).findByRole("button", { name: "resources" }),
      new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
    );
    await screen.findByRole("heading", { level: 1, name: "resources" }, firstPage);
    expect(screen.queryByText("pong")).toBeNull();
    await waitFor(() => expect(tabs()).toHaveLength(2));
    fireEvent.click(tabs()[0]!);
  };

  it("shows messages when you switch back, then adds missed updates", async () => {
    const loads = countLoads();
    renderNido(`${nest}/chats/${chatId}`);
    await screen.findByText("pong", {}, firstPage);
    await streamsAfter(recorded.timeline.seq);
    const before = loads.count;
    loads.held = true;

    await leaveAndReturn();
    expect(await screen.findByText("pong", {}, firstPage)).toBeInTheDocument();
    await streamsAfter(recorded.timeline.seq);
    const stream = await chatStream();
    const reply = recorded.timeline.items.find(({ kind }) => kind === "reply-text");
    act(() =>
      stream.emit("chats", {
        thread: chatId,
        seq: recorded.timeline.seq + 1,
        type: "item",
        item: { ...reply, id: "while-away", text: "Sent while away" },
      }),
    );
    expect(await screen.findByText("Sent while away")).toBeInTheDocument();
    expect(screen.getByText("pong")).toBeInTheDocument();
    expect(loads.count).toBe(before);
  });

  it("shows messages without reloading when you use Back in the same tab", async () => {
    const loads = countLoads();
    const router = renderNido(`${nest}/chats/${chatId}`);
    await screen.findByText("pong", {}, firstPage);
    await streamsAfter(recorded.timeline.seq);
    const before = loads.count;
    loads.held = true;

    act(() => void router.navigate({ to: `${nest}/open?path=resources` }));
    await screen.findByRole("heading", { level: 1, name: "resources" }, firstPage);
    expect(screen.queryByText("pong")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    expect(await screen.findByText("pong", {}, firstPage)).toBeInTheDocument();
    await streamsAfter(recorded.timeline.seq);
    expect(loads.count).toBe(before);
  });

  it("reloads when the server can no longer replay missed updates", async () => {
    let text = "pong";
    const loads = countLoads(() => ({
      ...recorded.timeline,
      seq: text === "pong" ? recorded.timeline.seq : 40,
      items: recorded.timeline.items.map((item) =>
        item.kind === "reply-text" ? { ...item, text } : item,
      ),
      turns: recorded.timeline.turns.map((turn) =>
        text === "pong" ? turn : { ...turn, status: "stopped", stopReason: "cancelled" },
      ),
    }));
    renderNido(`${nest}/chats/${chatId}`);
    await screen.findByText("pong", {}, firstPage);
    await streamsAfter(recorded.timeline.seq);
    const before = loads.count;

    text = "The stopped reply";
    await leaveAndReturn();
    await screen.findByText("pong", {}, firstPage);
    const stream = await chatStream();
    act(() => stream.emit("chats", { thread: chatId, seq: 40, type: "resync" }));
    expect(await screen.findByText("The stopped reply")).toBeInTheDocument();
    expect(loads.count).toBe(before + 1);
    await streamsAfter(40);
    // The reply stopped while the user was away.
    expect(screen.getByRole("button", { name: /^Copy/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("sends the saved start ID and reloads the chat on resync", async () => {
    let start = recorded.timeline.start;
    const loads = countLoads(() => ({ ...recorded.timeline, start }));
    renderNido(`${nest}/chats/${chatId}`);
    await screen.findByText("pong", {}, firstPage);
    await streamsAfter(recorded.timeline.seq);
    const before = loads.count;

    const old = start;
    start = "00000000-0000-4000-9000-000000000002";
    await leaveAndReturn();
    await screen.findByText("pong", {}, firstPage);
    await streamsAfter(recorded.timeline.seq);
    const stream = await chatStream();
    expect(startOf(stream)).toBe(old);
    // Simulate the service rejecting the old start ID.
    act(() => stream.emit("chats", { thread: chatId, seq: 1, type: "resync" }));
    await waitFor(async () => expect(startOf(await chatStream())).toBe(start));
    expect(loads.count).toBe(before + 1);
  });

  it("loads the chat again when its closed tab is reopened", async () => {
    const loads = countLoads();
    renderNido(`${nest}/chats/${chatId}`);
    await screen.findByText("pong", {}, firstPage);
    await leaveAndReturn();
    await screen.findByText("pong", {}, firstPage);
    const before = loads.count;

    const [tab] = within(screen.getByRole("tablist", { name: "Open tabs" })).getAllByRole("tab");
    act(() => tab!.focus());
    fireEvent.keyDown(tab!, { key: "Delete", code: "Delete" });
    await screen.findByRole("heading", { level: 1, name: "resources" }, firstPage);
    fireEvent.keyDown(document.body, { key: "T", code: "KeyT", altKey: true, shiftKey: true });
    await screen.findByText("pong", {}, firstPage);
    expect(loads.count).toBe(before + 1);
  });

  it("restores all 500 rows and the scroll position without waiting for a response", async () => {
    const [message] = recorded.timeline.items.filter(({ kind }) => kind === "message");
    const items = Array.from({ length: 500 }, (_, index) => ({
      ...message,
      id: `${message!.turnId}:${500 - index}`,
      text: index === 0 ? "pong" : `Row ${500 - index}`,
    }));
    const loads = countLoads(() => ({ ...recorded.timeline, items }));
    renderNido(`${nest}/chats/${chatId}`);
    const last = await screen.findByText("pong", {}, firstPage);
    await streamsAfter(recorded.timeline.seq);
    const scroller = last.closest(".overflow-y-auto")!;
    // A wheel event stops the chat from scrolling to the latest message.
    fireEvent.wheel(scroller);
    scroller.scrollTop = 1_234;
    fireEvent.scroll(scroller);
    loads.held = true;

    await leaveAndReturn();
    const back = await screen.findByText("pong", {}, firstPage);
    expect(document.querySelectorAll("p[data-row-id]")).toHaveLength(500);
    expect(back.closest(".overflow-y-auto")!.scrollTop).toBe(1_234);
  });

  it("shows older messages even if you keep typing as the chat opens", async () => {
    stubElementSize();
    // Make the first rows fill the view so Chats defers the older rows.
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(10_000);
    const [turn] = recorded.timeline.turns;
    const turns = Array.from({ length: 40 }, (_, index) => ({ ...turn, id: `turn-${index}` }));
    const items = turns
      .flatMap(({ id }, index) => [
        {
          kind: "message",
          id: `${id}:0`,
          turnId: id,
          text: `Question ${index}`,
          sentAt: turn!.startedAt,
        },
        {
          kind: "reply-text",
          id: `${id}:1`,
          turnId: id,
          // The footnote keeps replies out of the formatting cache, so each draw starts over.
          text: `Answer ${index}[^1]\n\n${"- A **long** list with `code`\n".repeat(15)}`,
        },
      ])
      .toReversed();
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () =>
        HttpResponse.json({ ...recorded.timeline, items, turns }),
      ),
    );
    // Dispatch input directly so typing can interrupt rendering. `fireEvent` flushes pending updates.
    let typed = "";
    const typing = setInterval(() => {
      const box = document.querySelector("textarea");
      if (!box) return;
      typed += "a";
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        box,
        typed,
      );
      box.dispatchEvent(new Event("input", { bubbles: true }));
    }, 5);
    renderNido(`${nest}/chats/${chatId}`);
    try {
      expect(await screen.findByText("Question 39", {}, firstPage)).toBeInTheDocument();
      // Without the limit, each keystroke restarts the render until it times out after about 5s.
      expect(await screen.findByText("Question 0", {}, { timeout: 3_000 })).toBeInTheDocument();
    } finally {
      clearInterval(typing);
    }
  });

  it("closes its stream while hidden and opens it again after the last event it holds", async () => {
    renderNido(`${nest}/chats/${chatId}`);
    const first = await chatStream();
    expect(after(first)).toBe(`${chatId}:0`);
    const half = events.slice(0, 8);
    for (const event of half) act(() => first.emit("chats", event));

    showTab("hidden");
    await waitFor(() => expect(first.readyState).toBe(2));
    showTab("visible");
    const second = await chatStream();
    expect(second).not.toBe(first);
    expect(after(second)).toBe(`${chatId}:${half.at(-1)?.seq}`);

    for (const event of events) act(() => second.emit("chats", event));
    expect(await screen.findByText("pong")).toBeInTheDocument();
  });

  it("shows Reconnecting… and displays the full reply once when updates resume", async () => {
    answerSettings();
    // Stop just before the last text event so the reply is still in progress.
    const half = events.findLastIndex((event) => event.type === "text");
    renderNido(`${nest}/chats/${chatId}`);
    const stream = await chatStream();
    for (const event of events.slice(0, half)) act(() => stream.emit("chats", event));
    await screen.findByText("Writing", { selector: "span" });

    // Reopen immediately, then wait past 1s to catch a delayed Reconnecting… message.
    act(() => stream.fail(0));
    act(() => stream.emit("open", ""));
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(screen.queryByText("Reconnecting…")).toBeNull();

    act(() => stream.fail(2));
    const words = await screen.findByText("Reconnecting…", { selector: "span" }, { timeout: 3000 });
    expect(words.parentElement?.textContent).toBe("Reconnecting…");

    // Check the resume point, then replay earlier events to catch duplicate text.
    const again = await chatStream();
    expect(again).not.toBe(stream);
    expect(after(again)).toBe(`${chatId}:${events[half - 1]?.seq}`);
    act(() => again.emit("open", ""));
    expect(screen.queryByText("Reconnecting…")).toBeNull();
    for (const event of events) act(() => again.emit("chats", event));
    expect(await screen.findByText("pong")).toBeInTheDocument();
  });

  it("shows Reconnecting… when a chat opens mid-reply without live updates", async () => {
    answerSettings();
    const thread = { ...recorded.head.thread, state: "running" };
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id", () => HttpResponse.json({ thread })),
    );
    renderNido(`${nest}/chats/${chatId}`);
    const stream = await chatStream();
    act(() => stream.fail(2));
    await screen.findByText("Reconnecting…", { selector: "span" }, { timeout: 3000 });
  });

  it("loads the window again when the server has lost the events after its number", async () => {
    let reads = 0;
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () => {
        reads++;
        return HttpResponse.json(
          reads === 1 ? { ...recorded.timeline, items: [], seq: 0 } : recorded.timeline,
        );
      }),
    );
    renderNido(`${nest}/chats/${chatId}`);
    const stream = await chatStream();
    act(() => stream.emit("chats", { thread: chatId, seq: 1, type: "resync" }));
    // A reply still streaming doesn't start the load again.
    for (const event of events.slice(1, 6)) act(() => stream.emit("chats", event));
    expect(await screen.findByText("pong")).toBeInTheDocument();
    expect(reads).toBe(2);
    await streamsAfter(recorded.timeline.seq);
  });

  it("copies a finished reply, and offers no Copy when the reply's start isn't loaded", async () => {
    const writeText = vi.fn((_text: string) => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    let { items } = recorded.timeline;
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () =>
        HttpResponse.json({ ...recorded.timeline, items }),
      ),
    );
    renderNido(`${nest}/chats/${chatId}`);
    fireEvent.click(await screen.findByRole("button", { name: "Copy" }, firstPage));
    expect(writeText).toHaveBeenCalledWith("pong");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();

    cleanup();
    resetKeptChats();
    items = items.filter(({ kind }) => kind !== "message");
    renderNido(`${nest}/chats/${chatId}`);
    expect(await screen.findByText("pong", {}, firstPage)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("copies nothing when loading fails and copies the whole reply on the next try", async () => {
    const turn = recorded.timeline.turns[0]!;
    const part = (index: number) => ({
      id: `${turn.id}:${index}`,
      turnId: turn.id,
      kind: "reply-text",
      text: `Part ${index}`,
    });
    const asked = recorded.timeline.items.find(({ kind }) => kind === "message")!;
    // The service returns rows newest first. Copy needs two more requests to reach the start.
    const windows = [[part(4)], [part(3), part(2)], [part(1), asked]];
    let fails = true;
    const limits: (string | null)[] = [];
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", ({ request }) => {
        const { searchParams } = new URL(request.url);
        const before = searchParams.get("before");
        if (before !== null) limits.push(searchParams.get("limit"));
        if (before !== null && fails) {
          return HttpResponse.json({ error: { code: "internal-error" } }, { status: 500 });
        }
        const at =
          before === null ? 0 : windows.findIndex((items) => items.at(-1)?.id === before) + 1;
        const hasMore = at < windows.length - 1;
        return HttpResponse.json({ ...recorded.timeline, items: windows[at], hasMore });
      }),
    );
    const copied: string[] = [];
    const write = vi.fn(async ([item]: ClipboardItem[]) => {
      copied.push(await (await item!.getType("text/plain")).text());
    });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });

    renderNido(`${nest}/chats/${chatId}`);
    fireEvent.click(await screen.findByRole("button", { name: "Copy" }, firstPage));
    // The browser may block the clipboard write if it starts after the click handler returns.
    expect(write).toHaveBeenCalledTimes(1);
    // The error above the oldest row may be offscreen, so the button reports the failure too.
    expect(await screen.findByRole("button", { name: "Copy failed" })).toBeInTheDocument();
    expect(await screen.findByText("Older messages couldn't be loaded.")).toBeInTheDocument();
    await expect(write.mock.results[0]?.value).rejects.toThrow();
    expect(copied).toEqual([]);
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();

    fails = false;
    fireEvent.click(screen.getByRole("button", { name: /^Copy/ }));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(copied).toEqual(["Part 1\n\nPart 2\n\nPart 3\n\nPart 4"]);
    expect(limits).toEqual(["200", "200", "200"]);
    expect(screen.queryByText("Older messages couldn't be loaded.")).toBeNull();
  });

  it("offers Retry under the last reply alone, and keeps its key when a retry fails", async () => {
    const [turn] = recorded.timeline.turns;
    const second = "00000000-0000-7000-8000-0000000000f2";
    const stopped = { ...turn!, status: "stopped", stopReason: "cancelled" };
    const keys: unknown[] = [];
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () =>
        HttpResponse.json({
          ...recorded.timeline,
          // The retry stopped before its first row arrived. Its footer still needs to appear.
          turns: [stopped, { ...stopped, id: second, retryOf: turn!.id }],
        }),
      ),
      http.post("/v1/nests/:nestId/chats/threads/:id/turns/:turnId/retry", async (sent) => {
        expect(sent.params.turnId).toBe(second);
        keys.push(await sent.request.json());
        return HttpResponse.json({ error: { code: "internal-error" } }, { status: 500 });
      }),
    );
    renderNido(`${nest}/chats/${chatId}`);
    const retry = await screen.findByRole("button", { name: "Retry" }, firstPage);
    expect(screen.getAllByText("Stopped")).toHaveLength(2);
    fireEvent.click(retry);
    expect((await screen.findByRole("alert")).textContent).toBe("Unknown error.");
    expect(keys).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[1]).toEqual(keys[0]);
  });

  it("stops a demo reply and retries it as a new reply to the same message", async () => {
    renderNido(`${nest}/chats/${chatId}`);
    const box = await screen.findByRole("textbox", { name: /^Message / }, firstPage);
    const stream = await chatStream();
    expect(stream).toBeDefined();
    const threads = `/v1/nests/${demoAnswers.nest.id}/chats/threads/${chatId}`;
    const post = async (path: string, body: object) =>
      (await fetch(`${threads}${path}`, { method: "POST", body: JSON.stringify(body) })).json();
    expect(box).toBeInTheDocument();
    const sent = await post("/messages", { key: "demo-key-1", text: "Ping" });
    expect(await post(`/turns/${sent.turnId}/retry`, { key: "demo-key-2" })).toMatchObject({
      error: { code: "retry-not-offered" },
    });
    await post("/stop", {});
    const retried = await post(`/turns/${sent.turnId}/retry`, { key: "demo-key-2" });
    expect(retried).toMatchObject({ key: "demo-key-2", queued: false });
    const again = await post(`/turns/${sent.turnId}/retry`, { key: "demo-key-3" });
    expect(again).toEqual(retried);
  });

  it("hides started turns from the queue and appends full messages on undo", async () => {
    const [turn] = recorded.timeline.turns;
    const waitingAs = (place: number, text: string, turnId?: string) => ({
      key: `waiting-key-${place}`,
      turnId: turnId ?? `00000000-0000-7000-8000-0000000000e${place}`,
      text,
      cut: false,
    });
    const head = {
      ...recorded.head.thread,
      state: "running",
      // The timeline already shows the first turn, but the head still lists it as waiting.
      waiting: [
        waitingAs(1, "Started already", turn!.id),
        waitingAs(2, "First"),
        waitingAs(3, "Second"),
        waitingAs(4, "Too late"),
      ],
    };
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id", () => HttpResponse.json({ thread: head })),
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () =>
        HttpResponse.json(recorded.timeline),
      ),
      http.delete("/v1/nests/:nestId/chats/threads/:id/queue/:key", ({ params }) =>
        params.key === "waiting-key-4"
          ? HttpResponse.json(
              { error: { code: "message-not-waiting", message: "It started." } },
              { status: 409 },
            )
          : HttpResponse.json({
              text: params.key === "waiting-key-2" ? "First, in full" : "Second, in full",
            }),
      ),
    );
    renderNido(`${nest}/chats/${chatId}`);
    const bubbles = await screen.findAllByRole("group", { name: /^Waiting message, / }, firstPage);
    expect(bubbles.map((bubble) => bubble.getAttribute("aria-label"))).toEqual([
      "Waiting message, First",
      "Waiting message, Second",
      "Waiting message, Too late",
    ]);
    const box = screen.getByRole("textbox", { name: /^Message / });
    const undo = async (bubble: HTMLElement) => {
      fireEvent.contextMenu(bubble);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Undo send" }));
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    };
    await undo(bubbles[2]!);
    await undo(bubbles[0]!);
    await waitFor(() => expect(box).toHaveValue("First, in full"));
    // Undo should append the full message just like Undo send in the menu.
    fireEvent.click(within(bubbles[1]!).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(box).toHaveValue("First, in full\n\nSecond, in full"));
    expect(box).toHaveFocus();
  });

  it("retries Undo send after a lost response and restores the text once", async () => {
    let asked = 0;
    const waiting = [
      {
        key: "waiting-key-1",
        turnId: "00000000-0000-7000-8000-0000000000e1",
        text: "First",
        cut: false,
      },
    ];
    const thread = { ...recorded.head.thread, state: "running", waiting };
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id", () => HttpResponse.json({ thread })),
      http.delete("/v1/nests/:nestId/chats/threads/:id/queue/:key", () => {
        asked++;
        return asked === 1 ? HttpResponse.error() : HttpResponse.json({ text: "First" });
      }),
    );
    renderNido(`${nest}/chats/${chatId}`);
    const bubble = await screen.findByRole("group", { name: "Waiting message, First" }, firstPage);
    fireEvent.contextMenu(bubble);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Undo send" }));
    const box = screen.getByRole("textbox", { name: /^Message / });
    await waitFor(() => expect(box).toHaveValue("First"), { timeout: 5000 });
    expect(asked).toBe(2);
  });

  it("retries Send now with the same reply ID after a lost response and shows the error", async () => {
    const asked: unknown[] = [];
    const [ended] = recorded.timeline.turns;
    const running = {
      ...ended!,
      id: "01900000-0000-7000-8000-000000000009",
      parent: ended!.id,
      status: "running",
      endedAt: null,
    };
    const waiting = [
      {
        key: "waiting-key-1",
        turnId: "00000000-0000-7000-8000-0000000000e1",
        text: "First",
        cut: false,
      },
    ];
    const thread = { ...recorded.head.thread, state: "running", waiting };
    const timeline = { ...recorded.timeline, turns: [...recorded.timeline.turns, running] };
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id", () => HttpResponse.json({ thread })),
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () => HttpResponse.json(timeline)),
      http.post(
        "/v1/nests/:nestId/chats/threads/:id/queue/:key/send-now",
        async ({ params, request }) => {
          asked.push([params.key, await request.json()]);
          if (asked.length === 1) return HttpResponse.error();
          const error = { code: "message-not-waiting", message: "Message not found." };
          return HttpResponse.json({ error }, { status: 409 });
        },
      ),
    );
    renderNido(`${nest}/chats/${chatId}`);
    const link = await screen.findByRole("button", { name: "Send now" }, firstPage);
    link.focus();
    fireEvent.click(link);
    expect(screen.getByRole("textbox", { name: /^Message / })).toHaveFocus();
    const alert = await screen.findByRole("alert", {}, { timeout: 5000 });
    expect(alert.textContent).toBe("Message not found.");
    expect(asked).toEqual([
      ["waiting-key-1", { turnId: running.id }],
      ["waiting-key-1", { turnId: running.id }],
    ]);
  });

  it("sends a null turnId for Send now while the reply is starting", async () => {
    const asked: unknown[] = [];
    const waiting = [
      {
        key: "waiting-key-1",
        turnId: "00000000-0000-7000-8000-0000000000e1",
        text: "First",
        cut: false,
      },
    ];
    const thread = { ...recorded.head.thread, state: "running", waiting };
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id", () => HttpResponse.json({ thread })),
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () =>
        HttpResponse.json(recorded.timeline),
      ),
      http.post("/v1/nests/:nestId/chats/threads/:id/queue/:key/send-now", async ({ request }) => {
        asked.push(await request.json());
        return HttpResponse.json({ turnId: null });
      }),
    );
    renderNido(`${nest}/chats/${chatId}`);
    fireEvent.click(await screen.findByRole("button", { name: "Send now" }, firstPage));
    await waitFor(() => expect(asked).toEqual([{ turnId: null }]));
  });

  it("stops the demo reply and sends the selected message next with Send now", async () => {
    resetDemoChatReplies();
    renderNido(`${nest}/chats/${chatId}`);
    await screen.findByRole("textbox", { name: /^Message / }, firstPage);
    const path = `/v1/nests/${demoAnswers.nest.id}/chats/threads/${chatId}`;
    const post = async (route: string, body: object) =>
      (await fetch(`${path}${route}`, { method: "POST", body: JSON.stringify(body) })).json();
    const { turnId } = await post("/messages", { key: "demo-key-6", text: "Ping" });
    await post("/messages", { key: "demo-key-7", text: "First" });
    await post("/messages", { key: "demo-key-8", text: "Second" });
    expect(await post("/queue/demo-key-8/send-now", { turnId })).toEqual({ turnId });
    expect(await post("/queue/demo-key-8/send-now", { turnId })).toEqual({ turnId: null });
    expect(await post("/queue/demo-key-9/send-now", { turnId })).toMatchObject({
      error: { message: "Message not found." },
    });
    const { text } = await (await fetch(`${path}/queue/demo-key-7`)).json();
    expect(text).toBe("First");
    const gone = await (await fetch(`${path}/queue/demo-key-8`)).json();
    expect(gone).toMatchObject({ error: { message: "Message already sent." } });
  });

  it("disables Undo send while pending and shows why it failed", async () => {
    const answers: (() => void)[] = [];
    const waiting = [
      {
        key: "waiting-key-2",
        turnId: "00000000-0000-7000-8000-0000000000e2",
        text: "First",
        cut: false,
      },
    ];
    const thread = { ...recorded.head.thread, state: "running", waiting };
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id", () => HttpResponse.json({ thread })),
      http.delete("/v1/nests/:nestId/chats/threads/:id/queue/:key", async () => {
        await new Promise<void>((resolve) => answers.push(resolve));
        return HttpResponse.json(
          {
            error: { code: "message-not-waiting", message: "Message already sent." },
          },
          { status: 409 },
        );
      }),
    );
    renderNido(`${nest}/chats/${chatId}`);
    const bubble = await screen.findByRole("group", { name: "Waiting message, First" }, firstPage);
    const openMenu = async () => {
      fireEvent.contextMenu(bubble);
      return screen.findByRole("menuitem", { name: "Undo send" });
    };
    fireEvent.click(await openMenu());
    await waitFor(() => expect(answers).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    const off = await openMenu();
    expect(off).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(off);
    fireEvent.keyDown(off, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(answers).toHaveLength(1);

    answers[0]!();
    expect((await screen.findByRole("alert")).textContent).toBe("Message already sent.");
    expect(screen.getByRole("textbox", { name: /^Message / })).toHaveValue("");
    // Trying again clears the previous error until the request finishes.
    fireEvent.click(await openMenu());
    await waitFor(() => expect(answers).toHaveLength(2));
    expect(screen.queryByRole("alert")).toBeNull();
    answers[1]!();
    await screen.findByRole("alert");
  });

  it.each([
    ["internal-error", 500],
    ["message-not-waiting", 409],
  ])("restores only the unsent message when Undo send answers %s", async (code, status) => {
    const own = { key: "waiting-key-3", turnId: "00000000-0000-7000-8000-0000000000e3" };
    const ran = { key: "waiting-key-4", turnId: "00000000-0000-7000-8000-0000000000e4" };
    const waiting = [
      { ...own, text: "Fir", cut: true },
      { ...ran, text: "Second", cut: false },
    ];
    const thread = { ...recorded.head.thread, state: "running", waiting };
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id", () => HttpResponse.json({ thread })),
      http.get("/v1/nests/:nestId/chats/threads/:id/queue/:key", () =>
        HttpResponse.json({ text: "First, whole" }),
      ),
      http.delete("/v1/nests/:nestId/chats/threads/:id/queue/:key", () =>
        HttpResponse.json({ error: { code, message: "Unable to answer." } }, { status }),
      ),
    );
    renderNido(`${nest}/chats/${chatId}`);
    const bubbles = await screen.findAllByRole("group", { name: /^Waiting message, / }, firstPage);
    for (const [place, bubble] of bubbles.entries()) {
      fireEvent.contextMenu(bubble);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Undo send" }));
      await waitFor(() => expect(screen.queryAllByRole("alert")).toHaveLength(place + 1));
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    }
    const box = screen.getByRole("textbox", { name: /^Message / });
    expect(box).toHaveValue("");

    // Both messages left the queue, but only the second turn started.
    const stream = await chatStream();
    const { seq, turns } = recorded.timeline;
    const turn = { ...turns[0]!, id: ran.turnId, status: "running", endedAt: null };
    const { waiting: _, ...head } = thread;
    act(() => {
      stream.emit("chats", { thread: chatId, seq: seq + 1, type: "turn", turn });
      stream.emit("chats", { thread: chatId, seq: seq + 2, type: "thread", head });
    });
    await waitFor(() => expect(box).toHaveValue("First, whole"));
    expect(screen.queryByRole("group", { name: /^Waiting message, / })).toBeNull();
  });

  it("returns the full demo message on read and undo, then rejects a second undo", async () => {
    renderNido(`${nest}/chats/${chatId}`);
    await screen.findByRole("textbox", { name: /^Message / }, firstPage);
    const path = `/v1/nests/${demoAnswers.nest.id}/chats/threads/${chatId}`;
    const send = (key: string, text: string) =>
      fetch(`${path}/messages`, { method: "POST", body: JSON.stringify({ key, text }) });
    await send("demo-key-4", "Ping");
    await send("demo-key-5", "x".repeat(300));
    const take = async (method: string) =>
      (await fetch(`${path}/queue/demo-key-5`, { method })).json();
    expect(await take("GET")).toEqual({ text: "x".repeat(300) });
    expect(await take("DELETE")).toEqual({ text: "x".repeat(300) });
    expect(await take("DELETE")).toEqual({
      error: { code: "message-not-waiting", message: "Message not found." },
    });
  });

  it("says when the window can't load again after a resync, and picks up from Try again", async () => {
    let reads = 0;
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () => {
        reads++;
        if (reads === 2) {
          return HttpResponse.json(
            { error: { code: "internal-error", message: "Unable to read the chat." } },
            { status: 500 },
          );
        }
        return HttpResponse.json(
          reads === 1 ? { ...recorded.timeline, items: [], seq: 0 } : recorded.timeline,
        );
      }),
    );
    renderNido(`${nest}/chats/${chatId}`);
    const stream = await chatStream();
    act(() => stream.emit("chats", { thread: chatId, seq: 1, type: "resync" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("pong")).toBeInTheDocument();
    expect(reads).toBe(3);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await streamsAfter(recorded.timeline.seq);
  });

  it("batches a burst of updates into one animation frame and shows one thought", async () => {
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () =>
        HttpResponse.json(recorded.timeline),
      ),
    );
    renderNido(`${nest}/chats/${chatId}`);
    expect(await screen.findByText("pong", {}, firstPage)).toBeInTheDocument();
    await streamsAfter(recorded.timeline.seq);
    const stream = await chatStream();
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((draw) => frames.push(draw));
    const turnId = recorded.timeline.turns[0]!.id;
    const thinking = {
      id: `${turnId}:thinking-2`,
      turnId,
      kind: "thinking" as const,
      text: "",
      startedAt: "2026-12-20T09:00:00.000Z",
      endedAt: null,
    };
    let seq = recorded.timeline.seq;
    const emit = (event: object) => stream.emit("chats", { thread: chatId, seq: ++seq, ...event });
    act(() => {
      emit({ type: "item", item: thinking });
      for (let piece = 0; piece < 200; piece++) {
        emit({ type: "text", itemId: thinking.id, append: `Step ${piece}. ` });
      }
      emit({
        type: "item",
        item: { ...thinking, text: "Look at the redirect.", endedAt: "2026-12-20T09:00:06.000Z" },
      });
    });
    // All 202 events share one pending frame. The row appears when that frame runs.
    expect(frames).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Thought, 6 seconds" })).toBeNull();
    act(() => frames.shift()!(performance.now()));
    const row = screen.getByRole("button", { name: "Thought, 6 seconds" });
    // The thinking stays out of the reply until it's opened.
    expect(screen.queryByText("Look at the redirect.")).toBeNull();
    fireEvent.click(row);
    expect(screen.getByRole("region", { name: "Thought" })).toHaveTextContent(
      "Look at the redirect.",
    );
  });

  it("loads older messages above, and offers Try again when that fails", async () => {
    const { timeline } = recorded;
    const [newest, ...older] = timeline.items;
    let olderReads = 0;
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", ({ request }) => {
        const before = new URL(request.url).searchParams.get("before");
        if (before === null) {
          return HttpResponse.json({ ...timeline, items: [newest], hasMore: true });
        }
        expect(before).toBe(newest?.id);
        olderReads++;
        if (olderReads === 1) {
          return HttpResponse.json(
            { error: { code: "internal-error", message: "Unable to read the chat." } },
            { status: 500 },
          );
        }
        return HttpResponse.json({ ...timeline, items: older, hasMore: false });
      }),
    );
    // The test page has no layout, so give the conversation a height to be near the top of.
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    renderNido(`${nest}/chats/${chatId}`);
    expect(await screen.findByText("pong", {}, firstPage)).toBeInTheDocument();
    // The chat is already open. Only older messages failed to load.
    expect(await screen.findByText("Older messages couldn't be loaded.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByText("Say pong, please", { selector: "[data-row-id]" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("pong")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(olderReads).toBe(2);
  });

  it("loads window after window while the chat doesn't fill the view", async () => {
    const { timeline } = recorded;
    const asked: (string | null)[] = [];
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", ({ request }) => {
        const before = new URL(request.url).searchParams.get("before");
        if (before !== null) asked.push(before);
        const at = timeline.items.findIndex(({ id }) => id === before) + 1;
        const hasMore = at + 1 < timeline.items.length;
        return HttpResponse.json({ ...timeline, items: timeline.items.slice(at, at + 1), hasMore });
      }),
    );
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    renderNido(`${nest}/chats/${chatId}`);
    expect(
      await screen.findByText("Say pong, please", { selector: "[data-row-id]" }, firstPage),
    ).toBeInTheDocument();
    expect(asked.length).toBeGreaterThan(1);
    expect(asked).toEqual(timeline.items.slice(0, -1).map(({ id }) => id));
  });

  it("says when Chats isn't running, in the API's words, with Try again", async () => {
    const message = "Chats isn't running.";
    let running = false;
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id", () =>
        running
          ? undefined
          : HttpResponse.json({ error: { code: "chats-not-running", message } }, { status: 503 }),
      ),
    );
    renderNido(`${nest}/chats/${chatId}`);
    expect(await screen.findByText(message, {}, firstPage)).toBeInTheDocument();
    expect(FakeEventSource.instances.some(({ url }) => url.includes("/chats/events"))).toBe(false);
    running = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    const stream = await chatStream();
    for (const event of events) act(() => stream.emit("chats", event));
    expect(await screen.findByText("pong")).toBeInTheDocument();
    // Loaded at last, the chat takes its tab as usual.
    await waitFor(() =>
      expect(
        within(screen.getByRole("tablist", { name: "Open tabs" }))
          .getAllByRole("tab")
          .map((tab) => tab.textContent),
      ).toEqual(["Say pong, please"]),
    );
  });
});

/** The key in a message's request body, or "" without one. */
const keyOf = (body: unknown) =>
  typeof body === "object" && body !== null && "key" in body && typeof body.key === "string"
    ? body.key
    : "";

describe("writing in a chat", () => {
  const last = events.at(-1)?.seq ?? 0;
  const running = events.find((event) => event.type === "thread" && event.head.state === "running");

  /** The chat, played to its end, and its box. */
  async function openChat() {
    renderNido(`${nest}/chats/${chatId}`);
    const stream = await chatStream();
    for (const event of events) act(() => stream.emit("chats", event));
    expect(await screen.findByText("pong")).toBeInTheDocument();
    const box = await screen.findByRole("textbox", { name: "Message Fake agent" });
    return { stream, box };
  }

  /** Records what's posted to the chat's messages and stop routes. */
  function posts() {
    const sent: unknown[] = [];
    let stops = 0;
    server.use(
      http.post("/v1/nests/:nestId/chats/threads/:id/messages", async ({ request }) => {
        const body: unknown = await request.json();
        sent.push(body);
        const key = keyOf(body);
        return HttpResponse.json({
          key,
          turnId: "01900000-0000-7000-8000-000000000001",
          queued: false,
        });
      }),
      http.post("/v1/nests/:nestId/chats/threads/:id/stop", () => {
        stops++;
        return HttpResponse.json({ turnId: null });
      }),
    );
    return { sent, stops: () => stops };
  }

  it("sends on Enter, and Shift+Enter starts a new line", async () => {
    const { sent } = posts();
    const { box } = await openChat();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    fireEvent.change(box, { target: { value: "Hello" } });
    expect(fireEvent.keyDown(box, { key: "Enter", shiftKey: true })).toBe(true);
    expect(sent).toEqual([]);
    // Holding Enter must leave the draft unsent and prevent the browser from adding a newline.
    expect(fireEvent.keyDown(box, { key: "Enter", repeat: true })).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent).toEqual([]);
    expect(fireEvent.keyDown(box, { key: "Enter" })).toBe(false);
    await waitFor(() => expect(sent).toEqual([{ key: expect.any(String), text: "Hello" }]));
    await waitFor(() => expect(box).toHaveValue(""));
    fireEvent.change(box, { target: { value: "Again" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    // Each message gets its own key.
    const [first, second] = sent.map((body) => keyOf(body));
    expect(second).not.toBe(first);
  });

  /** Focus the empty box to reveal the model button. */
  const pickModel = async (box: HTMLElement, from: string, name: string) => {
    act(() => box.focus());
    fireEvent.click(await screen.findByRole("button", { name: `Model: ${from}` }));
    const menu = within(await screen.findByRole("dialog", { name: "Agent and model" }));
    // A chat keeps the same agent after the first message.
    expect(menu.queryByRole("button", { name: "Fake agent" })).toBeNull();
    fireEvent.click(menu.getByRole("button", { name }));
    expect(screen.getByRole("dialog", { name: "Agent and model" })).toBeInTheDocument();
    fireEvent.keyDown(menu.getByRole("button", { name }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };

  it("shows the model button when a turn starts and ends between renders", async () => {
    let listed = false;
    const reads = vi.fn();
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/options", () => {
        reads();
        return HttpResponse.json(
          listed ? chatsAnswers.options : { model: null, models: [], recent: [] },
        );
      }),
    );
    const { stream, box } = await openChat();
    if (running?.type !== "thread") throw new Error("The demo chat has no running head.");
    const { head } = running;
    act(() => box.focus());
    // Let the first request return an empty list so only a later request can show the button.
    await waitFor(() => expect(reads).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByRole("button", { name: /^Model/ })).toBeNull();
    listed = true;
    act(() => {
      stream.emit("chats", { ...running, seq: last + 1 });
      stream.emit("chats", {
        ...running,
        seq: last + 2,
        head: { ...head, state: "idle", turns: head.turns + 1 },
      });
    });
    const button = await screen.findByRole("button", { name: "Model: Default (recommended)" });
    expect(button.textContent).toBe("Default");
  });

  it("waits for the model change to save before sending the next message", async () => {
    const { sent } = posts();
    let save = () => {};
    const saved = new Promise<void>((resolve) => (save = resolve));
    const changes: unknown[] = [];
    server.use(
      http.patch("/v1/nests/:nestId/chats/threads/:id", async ({ request }) => {
        changes.push(await request.json());
        await saved;
        return HttpResponse.json(recorded.head);
      }),
    );
    const { box } = await openChat();
    await pickModel(box, "Default (recommended)", "Haiku");
    expect(screen.getByRole("button", { name: "Model: Haiku" })).toBeInTheDocument();
    // With focus on the field, Enter sends the message instead of reopening the menu.
    await waitFor(() => expect(box).toHaveFocus());
    await waitFor(() => expect(changes).toEqual([{ next: { model: "haiku", effort: null } }]));
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent).toEqual([]);
    save();
    await waitFor(() => expect(sent).toHaveLength(1));
  });

  it("keeps the second model selected when the first save finishes", async () => {
    const saves: (() => void)[] = [];
    server.use(
      http.patch("/v1/nests/:nestId/chats/threads/:id", async () => {
        await new Promise<void>((resolve) => saves.push(resolve));
        return HttpResponse.json(recorded.head);
      }),
    );
    const { stream, box } = await openChat();
    if (running?.type !== "thread") throw new Error("The demo chat has no running head.");
    const { head } = running;
    const saved = (seq: number, model: string) =>
      act(() =>
        stream.emit("chats", {
          ...running,
          seq: last + seq,
          head: { ...head, state: "idle", next: { ...head.next, model, effort: null } },
        }),
      );
    await pickModel(box, "Default (recommended)", "Haiku");
    await pickModel(box, "Haiku", "Sonnet");
    await waitFor(() => expect(saves).toHaveLength(1));
    saved(1, "haiku");
    saves[0]?.();
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(screen.getByRole("button", { name: "Model: Sonnet" })).toBeInTheDocument();
    saves[1]?.();
    saved(2, "sonnet");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole("button", { name: "Model: Sonnet" })).toBeInTheDocument();
    // After both saves finish, the button should reflect changes made elsewhere.
    saved(3, "haiku");
    expect(await screen.findByRole("button", { name: "Model: Haiku" })).toBeInTheDocument();
  });

  it("keeps a waiting message unsent if the model change fails", async () => {
    const { sent } = posts();
    let refuse = () => {};
    const refused = new Promise<void>((resolve) => (refuse = resolve));
    server.use(
      http.patch("/v1/nests/:nestId/chats/threads/:id", async () => {
        await refused;
        return HttpResponse.json(
          { error: { code: "model-not-offered", message: "Model not available." } },
          { status: 409 },
        );
      }),
    );
    const { box } = await openChat();
    await pickModel(box, "Default (recommended)", "Haiku");
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    refuse();
    expect((await screen.findByRole("alert")).textContent).toBe("Model not available.");
    expect(sent).toEqual([]);
    expect(
      screen.getByRole("button", { name: "Model: Default (recommended)" }),
    ).toBeInTheDocument();
    // The failed save must not block a retry.
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(sent).toHaveLength(1));
  });

  it("shows the error immediately and restores the previous model before sending", async () => {
    const { sent } = posts();
    server.use(
      http.patch("/v1/nests/:nestId/chats/threads/:id", () =>
        HttpResponse.json(
          { error: { code: "model-not-offered", message: "Model not available." } },
          { status: 409 },
        ),
      ),
    );
    const { box } = await openChat();
    await pickModel(box, "Default (recommended)", "Haiku");
    expect((await screen.findByRole("alert")).textContent).toBe("Model not available.");
    expect(
      screen.getByRole("button", { name: "Model: Default (recommended)" }),
    ).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(sent).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("restores the previous effort level when saving fails", async () => {
    posts();
    server.use(
      http.patch("/v1/nests/:nestId/chats/threads/:id", () =>
        HttpResponse.json(
          { error: { code: "chats-not-running", message: "Chats isn't running." } },
          { status: 503 },
        ),
      ),
    );
    const { box } = await openChat();
    act(() => box.focus());
    fireEvent.click(await screen.findByRole("button", { name: /^Model: / }));
    // jsdom can't measure the track, so the slider thumb stays hidden.
    const slider = await screen.findByRole("slider", { hidden: true });
    const before = slider.getAttribute("aria-valuetext");
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider.getAttribute("aria-valuetext")).not.toBe(before);
    await screen.findByRole("alert");
    expect(slider).toHaveAttribute("aria-valuetext", before);
  });

  it("saves the default before sending if the agent no longer lists the chosen model", async () => {
    const { sent } = posts();
    const changes: unknown[] = [];
    server.use(
      http.patch("/v1/nests/:nestId/chats/threads/:id", async ({ request }) => {
        expect(sent).toEqual([]);
        changes.push(await request.json());
        return HttpResponse.json(recorded.head);
      }),
    );
    const { stream, box } = await openChat();
    if (running?.type !== "thread") throw new Error("The demo chat has no running head.");
    const { head } = running;
    const next = { ...head.next, model: "retired", effort: "high" };
    act(() =>
      stream.emit("chats", { ...running, seq: last + 1, head: { ...head, state: "idle", next } }),
    );
    act(() => box.focus());
    await screen.findByRole("button", { name: "Model: Default (recommended)" });
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(changes).toEqual([{ next: { model: null, effort: null } }]);
  });

  /** Record each change and let the demo handler answer the request. */
  function changes() {
    const sent: unknown[] = [];
    server.use(
      http.patch("/v1/nests/:nestId/chats/threads/:id", async ({ request }) => {
        sent.push(await request.clone().json());
        return undefined;
      }),
    );
    return sent;
  }
  const pickMode = async (from: string, to: string) => {
    const button = await screen.findByRole("button", { name: `Mode, ${from}` });
    fireEvent.pointerDown(button, { pointerType: "mouse" });
    fireEvent.mouseDown(button);
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole("menuitemradio", { name: new RegExp(`^${to}`) }));
  };
  const bypassing = "Fake agent is bypassing permissions";

  it("shows a warning while bypassing permissions and remembers approval for this chat", async () => {
    const sent = changes();
    const { stream, box } = await openChat();
    if (running?.type !== "thread") throw new Error("The demo chat has no running head.");
    const { head } = running;
    act(() => box.focus());
    await pickMode("Standard", "Bypass permissions");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([]);
    expect(screen.queryByText(bypassing)).toBeNull();

    await pickMode("Standard", "Bypass permissions");
    fireEvent.click(await screen.findByRole("button", { name: "Allow access" }));
    expect(await screen.findByText(bypassing)).toBeInTheDocument();
    const allowed = { next: { mode: "bypassPermissions", allowRiskyModes: true } };
    await waitFor(() => expect(sent).toEqual([allowed]));

    // Another screen or the agent can change the mode too.
    const changed = (seq: number, mode: string) =>
      act(() =>
        stream.emit("chats", {
          ...running,
          seq: last + seq,
          head: {
            ...head,
            state: "idle",
            next: { ...head.next, mode },
            riskyModesAllowed: true,
          },
        }),
      );
    changed(1, "bypassPermissions");
    changed(2, "plan");
    act(() => box.focus());
    expect(await screen.findByRole("button", { name: "Mode, Plan" })).toBeInTheDocument();
    expect(screen.queryByText(bypassing)).toBeNull();
    await pickMode("Plan", "Bypass permissions");
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ next: { mode: "bypassPermissions" } });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("announces each mode on Shift+Tab and skips Bypass permissions", async () => {
    const sent = changes();
    const { box } = await openChat();
    act(() => box.focus());
    await screen.findByRole("button", { name: "Mode, Standard" });
    for (const name of ["Accept edits", "Plan", "Auto", "Standard"]) {
      expect(fireEvent.keyDown(box, { key: "Tab", code: "Tab", shiftKey: true })).toBe(false);
      expect(await screen.findByRole("button", { name: `Mode, ${name}` })).toBeInTheDocument();
      expect(screen.getByText(`Mode, ${name}`)).toHaveAttribute("role", "status");
    }
    await waitFor(() => expect(sent).toHaveLength(4));
    // Elsewhere, Shift+Tab moves the focus back.
    const button = screen.getByRole("button", { name: "Mode, Standard" });
    expect(fireEvent.keyDown(button, { key: "Tab", code: "Tab", shiftKey: true })).toBe(true);
  });

  /** The settings, with automatic scrolling on or off. */
  const following = (on: boolean): SettingsStreamState => ({
    connection: "live",
    snapshot: {
      status: "ok",
      revision: "0".repeat(64),
      client: "web",
      values: { ...DEFAULT_SETTING_VALUES, "chats.conversation.followReplies": on },
      sources: DEFAULT_SETTING_SOURCES,
      issues: [],
    },
    ready: true,
  });

  it("turns automatic scrolling off and on by shortcut while typing, and says so", async () => {
    const saved: unknown[] = [];
    server.use(
      http.patch("/v1/settings", async ({ request }) => {
        saved.push(await request.json());
        return HttpResponse.json({ status: "ok" });
      }),
    );
    const { setSettings } = renderNido(`${nest}/chats/${chatId}`, following(true));
    const stream = await chatStream();
    for (const event of events) act(() => stream.emit("chats", event));
    const scroller = (await screen.findByText("pong", {}, firstPage)).closest(".overflow-y-auto")!;
    const box = await screen.findByRole("textbox", { name: /^Message / }, firstPage);
    const [{ code }] = COMMAND_SHORTCUTS["chats.toggleFollowReplies"];
    const press = () =>
      fireEvent.keyDown(box, { code, key: code.slice(-1), altKey: true, shiftKey: true });
    press();
    await waitFor(() =>
      expect(saved).toEqual([
        { set: { "chats.conversation.followReplies": false }, client: "web" },
      ]),
    );
    expect(await screen.findByText(FOLLOW_REPLIES_NOTICE.off)).toBeVisible();
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(10_000);
    const scrollUp = () => {
      fireEvent.wheel(scroller, { deltaY: -100 });
      scroller.scrollTop = 1_234;
      fireEvent.scroll(scroller);
    };
    scrollUp();
    // The settings stream hasn't brought the first choice back yet.
    press();
    expect(await screen.findByText(FOLLOW_REPLIES_NOTICE.on)).toBeVisible();
    // The second notice replaces the first.
    expect(screen.queryByText(FOLLOW_REPLIES_NOTICE.off)).not.toBeInTheDocument();
    expect(saved.at(-1)).toEqual({
      set: { "chats.conversation.followReplies": true },
      client: "web",
    });
    // No reply is running, so the chat stays where it is.
    expect(scroller.scrollTop).toBe(1_234);

    act(() => stream.emit("chats", { ...running, seq: last + 1 }));
    await screen.findByRole("button", { name: /^Stop/ });
    setSettings(following(false));
    scrollUp();
    // Turned on in Settings, it stays too.
    setSettings(following(true));
    expect(scroller.scrollTop).toBe(1_234);
    press();
    expect(scroller.scrollTop).toBe(1_234);
    press();
    expect(scroller.scrollTop).toBe(10_000);
  });

  it("goes to the newest text only in the chat clicked or focused last", async () => {
    server.use(http.patch("/v1/settings", () => HttpResponse.json({ status: "ok" })));
    const { id } = demoAnswers.nest;
    const besideId = "CONV-000000000000000000000004";
    const tab = {
      id: "held",
      key: besideId,
      label: "Chat",
      kind: "page",
      path: null,
      href: `${nest}/chats/${besideId}`,
      panel: "right",
    };
    localStorage.setItem(`nido.tabs.${id}`, JSON.stringify([tab]));
    localStorage.setItem("nido.rightPanel.open", "true");
    sessionStorage.setItem(`nido.rightPanelTab.${id}`, JSON.stringify("held"));
    const { setSettings } = renderNido(`${nest}/chats/${chatId}`, following(false));
    await waitFor(
      () => expect(screen.getAllByRole("textbox", { name: /^Message / })).toHaveLength(2),
      firstPage,
    );
    const boxes = screen.getAllByRole("textbox", { name: /^Message / });
    const beside = boxes.find((box) => box.closest("[data-held-page]"))!;
    const main = boxes.find((box) => box !== beside)!;
    for (const thread of [chatId, besideId]) {
      const recorded = demoChatStreams[thread] ?? [];
      const started = recorded.find(
        (event) => event.type === "thread" && event.head.state === "running",
      );
      await waitFor(() => {
        const source = FakeEventSource.instances.findLast(
          ({ url, readyState }) =>
            url.includes("/chats/events") && url.includes(thread) && readyState !== 2,
        );
        expect(source).toBeDefined();
        act(() => source!.emit("chats", { ...started!, seq: recorded.at(-1)!.seq + 1 }));
      });
    }
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Stop/ })).toHaveLength(2));
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(10_000);
    const scrollerOf = (box: HTMLElement) =>
      box.closest('[role="tabpanel"]')!.querySelector("[data-footer-space]")!.parentElement!;
    const [code] = COMMAND_SHORTCUTS["chats.toggleFollowReplies"].map((shortcut) => shortcut.code);
    const focus = (box: HTMLElement) => act(() => box.focus());
    // In the side panel, a click outside its controls focuses nothing.
    const click = (box: HTMLElement) => userEvent.click(scrollerOf(box));
    for (const [pressedIn, other, use] of [
      [beside, main, focus],
      [main, beside, focus],
      [beside, main, click],
      [main, beside, click],
    ] as const) {
      setSettings(following(false));
      for (const box of boxes) {
        fireEvent.wheel(scrollerOf(box), { deltaY: -100 });
        scrollerOf(box).scrollTop = 1_234;
        fireEvent.scroll(scrollerOf(box));
      }
      await use(pressedIn);
      fireEvent.keyDown(document.activeElement!, {
        code,
        key: code!.slice(-1),
        altKey: true,
        shiftKey: true,
      });
      await screen.findByText(FOLLOW_REPLIES_NOTICE.on);
      setSettings(following(true));
      expect(scrollerOf(pressedIn).scrollTop).toBe(10_000);
      expect(scrollerOf(other).scrollTop).toBe(1_234);
    }
  });

  it("keeps the Bypass permissions warning until the new mode is saved", async () => {
    const answer = Promise.withResolvers<void>();
    const { stream, box } = await openChat();
    if (running?.type !== "thread") throw new Error("The demo chat has no running head.");
    const { head } = running;
    act(() =>
      stream.emit("chats", {
        ...running,
        seq: last + 1,
        head: {
          ...head,
          state: "idle",
          next: { ...head.next, mode: "bypassPermissions" },
          riskyModesAllowed: true,
        },
      }),
    );
    expect(await screen.findByText(bypassing)).toBeInTheDocument();
    server.use(
      http.patch("/v1/nests/:nestId/chats/threads/:id", async () => {
        await answer.promise;
        return undefined;
      }),
    );
    act(() => box.focus());
    await pickMode("Bypass permissions", "Plan");
    expect(await screen.findByRole("button", { name: "Mode, Plan" })).toBeInTheDocument();
    expect(screen.getByText(bypassing)).toBeInTheDocument();
    answer.resolve();
    await waitFor(() => expect(screen.queryByText(bypassing)).toBeNull());
  });

  it("restores the previous mode and shows why the change failed", async () => {
    server.use(
      http.patch("/v1/nests/:nestId/chats/threads/:id", () =>
        HttpResponse.json(
          { error: { code: "mode-not-offered", message: "Mode not available." } },
          { status: 409 },
        ),
      ),
    );
    const { box } = await openChat();
    act(() => box.focus());
    await pickMode("Standard", "Plan");
    expect((await screen.findByRole("alert")).textContent).toBe("Mode not available.");
    expect(screen.getByRole("button", { name: "Mode, Standard" })).toBeInTheDocument();
  });

  it("shows Stop while the agent works, which stops it, as Ctrl+. does", async () => {
    const { sent, stops } = posts();
    const { stream, box } = await openChat();
    // Ctrl+. does nothing while the agent isn't working.
    fireEvent.keyDown(document.body, { code: "Period", key: ".", ctrlKey: true });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stops()).toBe(0);
    if (!running) throw new Error("The demo chat has no running head.");
    act(() => stream.emit("chats", { ...running, seq: last + 1 }));
    const stop = await screen.findByRole("button", { name: "Stop" });
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    fireEvent.click(stop);
    await waitFor(() => expect(stops()).toBe(1));
    fireEvent.keyDown(box, { code: "Period", key: ".", ctrlKey: true });
    await waitFor(() => expect(stops()).toBe(2));
    // Enter still sends while it works; the server queues it.
    fireEvent.change(box, { target: { value: "Next" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(sent).toHaveLength(1));
  });

  it("keeps a message that fails to send, says why, and sends it again with its key", async () => {
    const keys: string[] = [];
    let fail = true;
    server.use(
      http.post("/v1/nests/:nestId/chats/threads/:id/messages", async ({ request }) => {
        const key = keyOf(await request.json());
        keys.push(key);
        if (fail) {
          return HttpResponse.json(
            { error: { code: "chats-not-running", message: "Chats isn't running." } },
            { status: 503 },
          );
        }
        return HttpResponse.json({
          key,
          turnId: "01900000-0000-7000-8000-000000000001",
          queued: false,
        });
      }),
    );
    const { box } = await openChat();
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect((await screen.findByRole("alert")).textContent).toBe("Chats isn't running.");
    expect(box).toHaveValue("Hello");
    expect(box).toHaveAttribute("aria-invalid", "true");
    fail = false;
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(box).toHaveValue(""));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("keeps the draft across tab switches until the send succeeds", async () => {
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.post("/v1/nests/:nestId/chats/threads/:id/messages", async ({ request }) => {
        const key = keyOf(await request.json());
        await answered;
        return HttpResponse.json({
          key,
          turnId: "01900000-0000-7000-8000-000000000001",
          queued: false,
        });
      }),
    );
    const router = renderNido(`${nest}/chats/${chatId}`);
    const findBox = () => screen.findByRole("textbox", { name: "Message Fake agent" }, firstPage);
    const otherTab = () => act(() => router.navigate({ to: `${nest}/open?path=resources` }));
    const backToChat = () => act(() => router.navigate({ to: `${nest}/chats/${chatId}` }));
    fireEvent.change(await findBox(), { target: { value: "Hello" } });
    await otherTab();
    await screen.findByRole("heading", { level: 1, name: "resources" }, firstPage);
    await backToChat();
    const box = await findBox();
    expect(box).toHaveValue("Hello");

    fireEvent.keyDown(box, { key: "Enter" });
    await otherTab();
    await screen.findByRole("heading", { level: 1, name: "resources" }, firstPage);
    await backToChat();
    expect(await findBox()).toHaveValue("Hello");
    await act(async () => answer());
    await waitFor(async () => expect(await findBox()).toHaveValue(""));
  });

  /** Requests fail until `line.answer` changes. `tried` records all attempts and `sent` only successes. */
  function droppedConnection() {
    const line = { answer: "none" as "none" | "ok" | "refused" };
    const tried: unknown[] = [];
    const sent: unknown[] = [];
    server.use(
      http.post("/v1/nests/:nestId/chats/threads/:id/messages", async ({ request }) => {
        const body: unknown = await request.json();
        tried.push(body);
        if (line.answer === "none") return HttpResponse.error();
        if (line.answer === "refused") {
          const error = { code: "chat-not-found", message: "Chat not found." };
          return HttpResponse.json({ error }, { status: 404 });
        }
        sent.push(body);
        const turnId = "01900000-0000-7000-8000-000000000001";
        return HttpResponse.json({ key: keyOf(body), turnId, queued: false });
      }),
    );
    return { line, tried, sent };
  }
  const unsent = () =>
    screen
      .queryAllByRole("group", { name: /^Waiting message, / })
      .map((group) => group.textContent);
  const backOnline = () => act(() => void window.dispatchEvent(new Event("online")));

  it("keeps offline messages across reloads and sends each once in order", async () => {
    const { line, tried, sent } = droppedConnection();
    const { box } = await openChat();
    for (const text of ["First", "Second"]) {
      fireEvent.change(box, { target: { value: text } });
      fireEvent.keyDown(box, { key: "Enter" });
      await waitFor(() => expect(box).toHaveValue(""));
    }
    const waiting = ["First", "Second"].map((text) => `${text}Waiting to send: no connection·Undo`);
    await waitFor(() => expect(unsent()).toEqual(waiting));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(tried.every((body) => keyOf(body) === keyOf(tried[0]))).toBe(true);

    cleanup();
    resetDrafts();
    resetOutboxes();
    await openChat();
    expect(unsent()).toEqual(waiting);
    line.answer = "ok";
    backOnline();
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toEqual({ key: keyOf(tried[0]), text: "First" });
    expect(sent[1]).toMatchObject({ text: "Second" });
    await waitFor(() => expect(unsent()).toEqual([]));
    expect(Object.keys(localStorage).filter((key) => key.startsWith("nido.chatOutbox"))).toEqual(
      [],
    );
  });

  it("sends a waiting message after you leave the chat", async () => {
    const { line, sent } = droppedConnection();
    const router = renderNido(`${nest}/chats/${chatId}`);
    const box = await screen.findByRole("textbox", { name: "Message Fake agent" }, firstPage);
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(unsent()).toHaveLength(1));
    await act(() => router.navigate({ to: `${nest}/open?path=resources` }));
    await screen.findByRole("heading", { level: 1, name: "resources" }, firstPage);
    line.answer = "ok";
    backOnline();
    await waitFor(() => expect(sent).toHaveLength(1));
  });

  it("appends the offline message to the draft on Undo send", async () => {
    const { line, sent } = droppedConnection();
    const { box } = await openChat();
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(unsent()).toHaveLength(1));
    fireEvent.change(box, { target: { value: "Draft" } });
    await waitFor(async () => {
      fireEvent.contextMenu(screen.getByRole("group", { name: "Waiting message, Hello" }));
      const undo = await screen.findByRole("menuitem", { name: "Undo send" });
      expect(undo).not.toHaveAttribute("aria-disabled", "true");
      fireEvent.click(undo);
    });
    await waitFor(() => expect(box).toHaveValue("Draft\n\nHello"));
    expect(unsent()).toEqual([]);
    line.answer = "ok";
    backOnline();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent).toEqual([]);
  });

  it("shows why the server refused a waiting message and stops retrying", async () => {
    const { line, tried } = droppedConnection();
    const { box } = await openChat();
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(unsent()).toHaveLength(1));
    line.answer = "refused";
    backOnline();
    expect((await screen.findByRole("alert")).textContent).toBe("Chat not found.");
    expect(unsent()).toEqual(["HelloChat not found."]);
    const before = tried.length;
    backOnline();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(tried).toHaveLength(before);
  });

  it("waits between retries when other requests succeed", async () => {
    const { tried } = droppedConnection();
    const { box } = await openChat();
    // Simulate a response to another request after each failed send.
    const unsubscribe = apiConnection.subscribe(() => {
      if (apiConnection.getState() !== "live") setTimeout(() => apiConnection.report("live"), 0);
    });
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(unsent()).toHaveLength(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 2500)));
    unsubscribe();
    // The outbox tries immediately, then at 1s and 3s. Allow for timing differences.
    expect(tried.length).toBeGreaterThanOrEqual(2);
    expect(tried.length).toBeLessThanOrEqual(4);
  });

  it("retries immediately when the server comes back online", async () => {
    const { line, tried, sent } = droppedConnection();
    const { box } = await openChat();
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(tried.length).toBeGreaterThanOrEqual(3), { timeout: 4000 });
    await waitFor(() => expect(apiConnection.getState()).toBe("unreachable"));
    line.answer = "ok";
    act(() => apiConnection.report("live"));
    // The next scheduled retry is 2s away.
    await waitFor(() => expect(sent).toHaveLength(1), { timeout: 900 });
  });

  it("keeps the message in the box when the browser can't store it", async () => {
    droppedConnection();
    const { box } = await openChat();
    fireEvent.change(box, { target: { value: "Hello" } });
    const storage = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("Blocked");
    });
    fireEvent.keyDown(box, { key: "Enter" });
    const alert = await screen.findByRole("alert").finally(() => storage.mockRestore());
    expect(alert.textContent).toBe("Unable to connect to the server.");
    expect(box).toHaveValue("Hello");
    expect(unsent()).toEqual([]);
  });

  it("restores drafts after a reload and clears only the one you send", async () => {
    posts();
    localStorage.setItem(
      "nido.chatDraft.CONV-000000000000000000000002",
      JSON.stringify({ text: "Another chat", tried: null }),
    );
    const { box } = await openChat();
    expect(box).toHaveValue("");
    fireEvent.change(box, { target: { value: "Hello" } });
    cleanup();
    resetDrafts();
    const { box: again } = await openChat();
    expect(again).toHaveValue("Hello");
    fireEvent.keyDown(again, { key: "Enter" });
    await waitFor(() => expect(again).toHaveValue(""));
    expect(localStorage.getItem(`nido.chatDraft.${chatId}`)).toBeNull();
    expect(localStorage.getItem("nido.chatDraft.CONV-000000000000000000000002")).not.toBeNull();
  });

  it("removes the saved draft but leaves spaces and line breaks in the box", async () => {
    const { box } = await openChat();
    fireEvent.change(box, { target: { value: "Hello" } });
    fireEvent.change(box, { target: { value: " \n " } });
    expect(box).toHaveValue(" \n ");
    expect(localStorage.getItem(`nido.chatDraft.${chatId}`)).toBeNull();
  });

  it("reuses the saved message key when you retry the same text after a reload", async () => {
    const { sent } = posts();
    localStorage.setItem(
      `nido.chatDraft.${chatId}`,
      JSON.stringify({ text: "Hello", tried: { key: "message-first", text: "Hello", to: "" } }),
    );
    const { box } = await openChat();
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(sent).toEqual([{ key: "message-first", text: "Hello" }]));
  });

  it("updates the box when another window edits or clears the draft", async () => {
    const { box } = await openChat();
    const key = `nido.chatDraft.${chatId}`;
    localStorage.setItem(key, JSON.stringify({ text: "From there", tried: null }));
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key })));
    expect(box).toHaveValue("From there");
    localStorage.removeItem(key);
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key })));
    expect(box).toHaveValue("");
  });

  it("moves the focus to the box when you type in the chat, not from another control", async () => {
    const { box } = await openChat();
    fireEvent.keyDown(screen.getByText("pong"), { key: "h" });
    expect(box).toHaveFocus();
    // A click in the chat focuses its tab panel, which holds the chat.
    act(() => box.blur());
    const panel = screen.getByText("pong").closest('[role="tabpanel"]');
    if (!panel) throw new Error("The chat isn't in a tab panel.");
    fireEvent.keyDown(panel, { key: "h" });
    expect(box).toHaveFocus();
    const tab = within(screen.getByRole("tablist", { name: "Open tabs" })).getAllByRole("tab")[0];
    tab?.focus();
    fireEvent.keyDown(tab ?? document.body, { key: "h" });
    expect(tab).toHaveFocus();
    act(() => box.blur());
    fireEvent.keyDown(document.body, { key: "c", ctrlKey: true });
    expect(box).not.toHaveFocus();
  });
});

describe("a request in a chat", () => {
  const askingId = "CONV-000000000000000000000002";
  const asking = demoChatStreams[askingId] ?? [];
  const asked = asking.findIndex((event) => event.type === "request");

  it("shows the card above the box until it's answered, then the record row", async () => {
    const answered: { path: string; body: unknown }[] = [];
    server.use(
      http.post(
        "/v1/nests/:nestId/chats/threads/:id/requests/:requestId",
        async ({ request, params }) => {
          answered.push({ path: `${params.id}/${params.requestId}`, body: await request.json() });
          return HttpResponse.json({ requestId: params.requestId, answer: "allow-once" });
        },
      ),
    );
    renderNido(`${nest}/chats/${askingId}`);
    const stream = await chatStream();
    for (const event of asking.slice(0, asked + 1)) act(() => stream.emit("chats", event));
    const request = asking[asked];
    if (request?.type !== "request") throw new Error("The demo chat asks nothing.");

    const card = await screen.findByRole("region", { name: "Permission request" });
    expect(within(card).getByText("Edit .env")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Allow once" }));
    await waitFor(() =>
      expect(answered).toEqual([
        { path: `${askingId}/${request.request.id}`, body: { answer: "allow-once" } },
      ]),
    );

    for (const event of asking.slice(asked + 1)) act(() => stream.emit("chats", event));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Permission request" })).toBeNull(),
    );
    // The summary hides the permission decision along with the steps.
    expect(screen.queryByText("Allowed once:")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Worked for / }));
    expect(screen.getByText("Allowed once:")).toBeInTheDocument();
  });

  it("says on the record row when a deny stopped the reply, naming the turn's agent", async () => {
    const deniedId = "CONV-000000000000000000000006";
    const denied = demoChatStreams[deniedId] ?? [];
    const recorded = denied.findIndex(
      (event) => event.type === "item" && event.item.kind === "record",
    );
    renderNido(`${nest}/chats/${deniedId}`);
    const stream = await chatStream();
    for (const event of denied.slice(0, recorded + 1)) {
      const stopped =
        event.type === "item" && event.item.kind === "record"
          ? { ...event, item: { ...event.item, endedTurn: true } }
          : event;
      act(() => stream.emit("chats", stopped));
    }

    const note = await screen.findByText(/Fake agent stopped this reply/);
    expect(note.closest("p")).toHaveTextContent("Denied:Edit .env· Fake agent stopped this reply");

    // The denied request already explains why the reply stopped.
    const turn = denied.findLast((event) => event.type === "turn");
    if (turn?.type !== "turn") throw new Error("The recording has no turn.");
    act(() =>
      stream.emit("chats", {
        ...turn,
        turn: { ...turn.turn, status: "stopped", stopReason: "cancelled" },
      }),
    );
    // Only the screen reader announcement should say "Stopped".
    expect(await screen.findByText("Stopped", { selector: "[role=status]" })).toBeInTheDocument();
    expect(screen.getAllByText("Stopped")).toHaveLength(1);
  });

  it("disables Send and hides Retry until the agent is installed", async () => {
    const notInstalled = {
      state: "not-installed",
      version: null,
      listedVersion: null,
      installedAt: null,
      askedBy: null,
    };
    let adapter: object = notInstalled;
    const fake = {
      id: "fake",
      name: "Fake agent",
      programName: "Fake agent",
      version: "1.0.0",
      status: "not-installed",
    };
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () =>
        HttpResponse.json({
          ...recorded.timeline,
          turns: recorded.timeline.turns.map((turn) => ({
            ...turn,
            status: "failed",
            stopReason: "The agent isn't installed.",
          })),
        }),
      ),
      http.get("/v1/chats/agents", () => HttpResponse.json({ agents: [{ ...fake, adapter }] })),
      http.post("/v1/chats/agents/:agentId/install", () =>
        HttpResponse.json({ adapter: { ...notInstalled, state: "installing" } }),
      ),
    );
    renderNido(`${nest}/chats/${chatId}`);
    const row = within(await screen.findByRole("region", { name: "Fake agent" }, firstPage));
    expect(row.getByText("Not installed")).toBeInTheDocument();
    expect(row.getByRole("button", { name: "Install" })).toBeInTheDocument();
    expect(
      row.getByText("Install Fake agent on this computer to use in Chats."),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Message Fake agent" }), {
      target: { value: "Hello" },
    });
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();

    // Starting the install should keep Retry hidden. The draft should survive the install.
    fireEvent.click(row.getByRole("button", { name: "Install" }));
    expect(await row.findByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    const stream = await waitFor(() => {
      const found = FakeEventSource.instances.find(({ url }) => url === "/v1/chats/agents/events");
      if (found === undefined) throw new Error("No install stream yet");
      return found;
    });
    adapter = { ...notInstalled, state: "installed", version: "0.119.2" };
    act(() =>
      stream.emit("install", {
        type: "install-ended",
        agentId: "fake",
        startedAt: "2026-12-23T14:02:11.000Z",
        elapsedMs: 9_000,
        askedBy: "screen",
        end: { kind: "installed", version: "0.119.2" },
      }),
    );
    await waitFor(() => expect(screen.queryByRole("region", { name: "Fake agent" })).toBeNull());
    expect(screen.getByRole("textbox", { name: "Message Fake agent" })).toHaveValue("Hello");
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
  });
});

describe("the agent's to-do list", () => {
  const askingId = "CONV-000000000000000000000002";
  const asking = demoChatStreams[askingId] ?? [];
  const asked = asking.findIndex((event) => event.type === "request");

  /** Use the default settings except for the list placement. */
  const placed = (placement: "in-reply" | "above-message-box" | "reply-and-strip") =>
    ({
      connection: "live",
      ready: true,
      snapshot: {
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: { ...DEFAULT_SETTING_VALUES, "chats.conversation.todoListPlacement": placement },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      },
    }) satisfies SettingsStreamState;

  /** Show a three-step list while a permission request is pending. */
  async function workingWithList(placement: Parameters<typeof placed>[0]) {
    renderNido(`${nest}/chats/${askingId}`, placed(placement));
    const stream = await chatStream();
    for (const event of asking.slice(0, asked + 1)) act(() => stream.emit("chats", event));
    const request = asking[asked];
    if (request?.type !== "request") throw new Error("The demo chat asks nothing.");
    act(() =>
      stream.emit("chats", {
        thread: askingId,
        seq: request.seq + 1,
        type: "item",
        item: {
          id: `${request.request.turnId}:plan`,
          turnId: request.request.turnId,
          kind: "plan",
          entries: [
            { text: "Read .env", status: "completed" },
            { text: "Change the port to 4000", status: "in-progress" },
            { text: "Restart the server", status: "pending" },
          ],
        },
      }),
    );
    return screen.findByRole("region", { name: "Permission request" });
  }

  it("sits in the reply by default, with no strip above the box", async () => {
    await workingWithList("in-reply");
    const list = await screen.findByRole("region", { name: "To-do list" });
    expect(within(list).getByText("1 of 3 steps completed")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Current step" })).toBeNull();
  });

  it("appears once above the permission request and collapses from its heading", async () => {
    const card = await workingWithList("above-message-box");
    const list = await screen.findByRole("region", { name: "To-do list" });
    expect(screen.getAllByRole("region", { name: "To-do list" })).toHaveLength(1);
    expect(list.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const heading = within(list).getByRole("button", { name: "1 of 3 steps completed" });
    fireEvent.click(heading);
    expect(within(list).queryByRole("listitem")).toBeNull();
  });

  it("stays in the reply while the strip shows the current step and progress", async () => {
    await workingWithList("reply-and-strip");
    const strip = await screen.findByRole("region", { name: "Current step" });
    expect(within(strip).getByText("Change the port to 4000")).toBeInTheDocument();
    expect(within(strip).getByText("1 of 3 done")).toBeInTheDocument();
    expect(screen.getAllByRole("region", { name: "To-do list" })).toHaveLength(1);
  });
});
