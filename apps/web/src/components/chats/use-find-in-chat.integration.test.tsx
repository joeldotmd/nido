import { rowMatches } from "@nido/chats/client";
import { compactId } from "@nido/core/addresses";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import chatsAnswers from "@/demo/chats-answers.json";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { FakeEventSource } from "@/test/fake-event-source";
import { server } from "@/test/msw-server";
import { firstPage, renderNido } from "@/test/render-nido";
import { PHONE } from "../nido/new-item/NewItemButton";
import { resetKeptChats } from "./kept-chats";

const microphone = vi.hoisted(() => ({ stop: vi.fn(async () => {}) }));
vi.mock("@nido/chats/client", async (original) => ({
  ...(await original<typeof import("@nido/chats/client")>()),
  microphoneProblem: () => null,
  openMicrophone: async () => ({ stop: microphone.stop, level: () => 0 }),
}));

const chatId = "CONV-000000000000000000000001";
const recorded = chatsAnswers.chats[chatId];
const turnId = recorded.timeline.turns[0]!.id;
const sentAt = "2026-12-20T09:00:00.000Z";

const items = [
  { id: `${turnId}:0`, turnId, kind: "message", text: "Where is the harbor?", sentAt },
  { id: `${turnId}:1`, turnId, kind: "reply-text", text: "I look for the pier first." },
  {
    id: `${turnId}:2`,
    turnId,
    kind: "step",
    stepKind: "read",
    title: "Read notes.md",
    status: "finished",
    startedAt: sentAt,
    endedAt: sentAt,
  },
  {
    id: `${turnId}:3`,
    turnId,
    kind: "reply-text",
    text: "See the [map](https://example.org/harbor) of the harbor.",
  },
];

/** Read mark colors oldest first. The test uses one box per word because it has no layout. */
const marks = () =>
  [...document.querySelectorAll<HTMLElement>("[data-find-match]")].map(
    ({ dataset }) => dataset.findMatch,
  );

const openFind = async () => {
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "f",
    code: "KeyF",
    ctrlKey: true,
  });
  return within(await screen.findByRole("search")).getByRole("textbox");
};

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
  const box = DOMRect.fromRect({ x: 10, y: 10, width: 40, height: 16 });
  Range.prototype.getClientRects = () => [box] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => box;
  server.use(
    http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () =>
      // The timeline returns the newest items first.
      HttpResponse.json({ ...recorded.timeline, items: items.toReversed() }),
    ),
    http.get("/v1/nests/:nestId/chats/threads/:id/search", ({ request }) => {
      const words = new URL(request.url).searchParams.get("q") ?? "";
      const matches = items.flatMap((item) =>
        item.kind === "message" || item.kind === "reply-text"
          ? rowMatches({ kind: item.kind, text: item.text ?? "" }, words).map(
              ({ from, to }, place) => ({
                itemId: item.id,
                turnId,
                place,
                text: (item.text ?? "").slice(from, to),
                start: 0,
                length: to - from,
              }),
            )
          : [],
      );
      return HttpResponse.json({ total: matches.length, matches });
    }),
  );
});

afterEach(() => {
  cleanup();
  resetKeptChats();
  Reflect.deleteProperty(Range.prototype, "getClientRects");
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const openChat = async () => {
  renderNido(`/n/Personal-${compactId(demoAnswers.nest.id)}/chats/${chatId}`);
  await screen.findByText("Where is the harbor?", {}, firstPage);
  return screen.findByRole("textbox", { name: /^Message / });
};

it("counts and highlights visible words while skipping hidden link addresses", async () => {
  await openChat();
  const field = await openFind();
  fireEvent.change(field, { target: { value: "harbor" } });
  await screen.findByText(/^[12]\/2$/);
  await waitFor(() => expect(marks()).toHaveLength(2));
  expect(marks().filter((kind) => kind === "current")).toHaveLength(1);
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(new Set(marks())).toEqual(new Set(["other", "current"])));
  for (const row of document.querySelectorAll("[data-row-id]")) {
    expect(row.className).not.toContain("search-match");
  }

  fireEvent.change(field, { target: { value: "nowhere" } });
  expect(await screen.findByText("0/0")).toHaveClass("text-destructive-text");
  // Screen readers announce “No results.” instead of reading “0/0” aloud.
  expect(screen.getByText("No results.").closest("[aria-live]")).toHaveClass("sr-only");
  for (const name of ["Find previous", "Find next"]) {
    expect(screen.getByRole("button", { name })).toBeDisabled();
  }
  expect(marks()).toEqual([]);
});

it("expands folded reply steps to show a match", async () => {
  await openChat();
  expect(screen.queryByText("I look for the pier first.")).toBeNull();
  const field = await openFind();
  fireEvent.change(field, { target: { value: "pier" } });
  expect(await screen.findByText("I look for the pier first.")).toBeInTheDocument();
  expect(screen.getByText("Match 1 of 1")).toBeInTheDocument();
  expect(screen.getByText("“I look for the pier first.”").closest("[aria-live]")).not.toBeNull();
  await waitFor(() => expect(marks()).toEqual(["current"]));
});

it("lets the browser handle a second Find and restores focus on Escape", async () => {
  const box = await openChat();
  box.focus();
  const field = await openFind();
  expect(field).toHaveFocus();
  fireEvent.change(field, { target: { value: "harbor" } });
  await waitFor(() => expect(marks()).toHaveLength(2));
  const again = fireEvent.keyDown(field, { key: "f", code: "KeyF", ctrlKey: true });
  expect(again).toBe(true);

  fireEvent.keyDown(field, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("search")).toBeNull());
  expect(marks()).toEqual([]);
  expect(box).toHaveFocus();
  expect(await openFind()).toHaveValue("harbor");
});

it("finds a phrase that runs into a link", async () => {
  await openChat();
  const field = await openFind();
  fireEvent.change(field, { target: { value: "see the map" } });
  expect(await screen.findByText("Match 1 of 1")).toBeInTheDocument();
  await waitFor(() => expect(marks()).toContain("current"));
});

it("closes Find on Escape from a button and marks the key as handled", async () => {
  await openChat();
  const field = await openFind();
  fireEvent.change(field, { target: { value: "harbor" } });
  await screen.findByText(/^[12]\/2$/);
  const next = screen.getByRole("button", { name: "Find next" });
  // `fireEvent` returns false when the handler prevents the default action.
  expect(fireEvent.keyDown(next, { key: "Escape" })).toBe(false);
  await waitFor(() => expect(screen.queryByRole("search")).toBeNull());
});

it("starts at the first visible match in a long message", async () => {
  await openChat();
  const text = "Where is the harbor?";
  const long = `${text} ${text} ${text}`;
  items[0]!.text = long;
  try {
    cleanup();
    resetKeptChats();
    renderNido(`/n/Personal-${compactId(demoAnswers.nest.id)}/chats/${chatId}`);
    await screen.findByText(long, {}, firstPage);
    await screen.findByRole("textbox", { name: /^Message / });
    // The message's bottom is in view, but its first two matches are above the top edge.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return DOMRect.fromRect({ x: 0, y: this.dataset.rowId ? -40 : 0, width: 400, height: 100 });
    });
    Range.prototype.getBoundingClientRect = function (this: Range) {
      const nth = Math.floor(this.startOffset / (text.length + 1));
      return DOMRect.fromRect({ x: 10, y: -60 + nth * 40, width: 40, height: 16 });
    };
    const field = await openFind();
    fireEvent.change(field, { target: { value: "harbor" } });
    expect(await screen.findByText("Match 3 of 4")).toBeInTheDocument();
  } finally {
    items[0]!.text = text;
  }
});

it.each(["Enter", "Try again"])(
  "clears highlights on failure and retries the search with %s",
  async (how) => {
    await openChat();
    const field = await openFind();
    fireEvent.change(field, { target: { value: "harbor" } });
    await waitFor(() => expect(marks()).toHaveLength(2));
    server.use(
      http.get("/v1/nests/:nestId/chats/threads/:id/search", () => HttpResponse.error(), {
        once: true,
      }),
    );
    fireEvent.change(field, { target: { value: "pier" } });
    expect(await screen.findAllByText("Search failed.")).toHaveLength(2);
    expect(marks()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Find next" })).toBeNull();
    if (how === "Enter") fireEvent.keyDown(field, { key: "Enter" });
    else fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Match 1 of 1")).toBeInTheDocument();
  },
);

it.each([
  ["mouse", true],
  ["touch", false],
])("After Try again with %s, is the search field focused? %s", async (pointerType, focused) => {
  await openChat();
  const field = await openFind();
  server.use(
    http.get("/v1/nests/:nestId/chats/threads/:id/search", () => HttpResponse.error(), {
      once: true,
    }),
  );
  fireEvent.change(field, { target: { value: "pier" } });
  const again = await screen.findByRole("button", { name: "Try again" });
  field.blur();
  fireEvent.pointerDown(again, { pointerType });
  // In WebKit, click reports "mouse" even when pointerdown reports "touch".
  fireEvent(again, new PointerEvent("click", { pointerType: "mouse", bubbles: true }));
  expect(document.activeElement === field).toBe(focused);
  expect(await screen.findByText("Match 1 of 1")).toBeInTheDocument();
});

it("moves focus from Find previous to Try again when the search fails", async () => {
  await openChat();
  server.use(
    http.get("/v1/nests/:nestId/chats/threads/:id/search", ({ request }) => {
      const from = Number(new URL(request.url).searchParams.get("after") ?? 0);
      if (from >= 400) return HttpResponse.error();
      const { id: itemId } = items[from === 0 ? 0 : 3]!;
      const match = { itemId, turnId, text: "harbor", start: 0, length: 6 };
      const matches = Array.from({ length: 200 }, (_, place) => ({ ...match, place }));
      return HttpResponse.json({ total: 600, matches });
    }),
  );
  fireEvent.change(await openFind(), { target: { value: "harbor" } });
  await screen.findByText("Match 1 of 600");
  const previous = screen.getByRole("button", { name: "Find previous" });
  previous.focus();
  fireEvent.click(previous);
  const again = await screen.findByRole("button", { name: "Try again" });
  expect(again).toHaveFocus();
  fireEvent.keyDown(again, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("search")).toBeNull());
});

it("returns focus from Find next to the search field when nothing matches", async () => {
  await openChat();
  const field = await openFind();
  fireEvent.change(field, { target: { value: "harbor" } });
  await screen.findByText(/^[12]\/2$/);
  fireEvent.change(field, { target: { value: "nowhere" } });
  screen.getByRole("button", { name: "Find next" }).focus();
  await screen.findByText("0/0");
  expect(field).toHaveFocus();
});

it("searches for text selected in the chat while Find is open", async () => {
  await openChat();
  const field = await openFind();
  expect(field).toHaveValue("");
  const text = screen.getByText("Where is the harbor?").firstChild!;
  document.getSelection()?.setBaseAndExtent(text, 13, text, 19);
  fireEvent.keyDown(screen.getByText("Where is the harbor?"), { key: "F3", code: "F3" });
  expect(field).toHaveValue("harbor");
  expect(await screen.findByText(/^[12]\/2$/)).toBeInTheDocument();
  document.getSelection()?.removeAllRanges();
});

it("leaves F3 to the main panel when the side panel lacks focus", async () => {
  const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
  const { id } = demoAnswers.nest;
  const tab = {
    id: "held",
    key: chatId,
    label: "Chat",
    kind: "page",
    path: null,
    href: `${nest}/chats/${chatId}`,
    panel: "right",
  };
  localStorage.setItem(`nido.tabs.${id}`, JSON.stringify([tab]));
  localStorage.setItem("nido.rightPanel.open", "true");
  sessionStorage.setItem(`nido.rightPanelTab.${id}`, JSON.stringify("held"));
  renderNido(nest);
  const message = await screen.findByText("Where is the harbor?", {}, firstPage);
  fireEvent.keyDown(document.body, { key: "F3", code: "F3" });
  expect(screen.queryByRole("search")).toBeNull();
  fireEvent.keyDown(message, { key: "F3", code: "F3" });
  expect(await screen.findByRole("search")).toBeInTheDocument();
});

it("scrolls to a match found before the message is drawn", async () => {
  stubElementSize();
  // Make the newest messages fill the view so Chats draws older ones later.
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(10_000);
  // With these sizes, Find scrolls to the row itself.
  const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
  const [turn] = recorded.timeline.turns;
  const turns = Array.from({ length: 40 }, (_, index) => ({ ...turn, id: `turn-${index}` }));
  const rows = turns.flatMap(({ id }, index) => [
    {
      id: `${id}:0`,
      turnId: id,
      kind: "message",
      text: index === 0 ? "Where is the harbor?" : `Question ${index}`,
      sentAt,
    },
    // The footnote bypasses the cache so Chats formats each reply on every draw.
    {
      id: `${id}:1`,
      turnId: id,
      kind: "reply-text",
      text: `Answer ${index}[^1]\n\n${"- A **long** list with `code`\n".repeat(15)}`,
    },
  ]);
  const searched = Promise.withResolvers<void>();
  const drawn = Promise.withResolvers<void>();
  let olderDrawn: boolean | null = null;
  server.use(
    http.get("/v1/nests/:nestId/chats/threads/:id/timeline", async () => {
      await searched.promise;
      return HttpResponse.json({ ...recorded.timeline, items: rows.toReversed(), turns });
    }),
    http.get("/v1/nests/:nestId/chats/threads/:id/search", async () => {
      searched.resolve();
      await drawn.promise;
      const match = { itemId: "turn-0:0", turnId: "turn-0", place: 0, text: "harbor" };
      return HttpResponse.json({ total: 1, matches: [{ ...match, start: 0, length: 6 }] });
    }),
  );
  const row = (id: string) => document.querySelector(`[data-row-id="${id}"]`);
  const watch = new MutationObserver(() => {
    if (olderDrawn !== null || !row("turn-39:0")) return;
    olderDrawn = row("turn-0:0") !== null;
    drawn.resolve();
  });
  watch.observe(document.body, { childList: true, subtree: true });
  // Keep typing to delay drawing older messages until Find gets the result.
  let typed = "";
  const typing = setInterval(() => {
    const field = document.querySelector("textarea");
    if (!field) return;
    typed += "a";
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      field,
      typed,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }, 5);
  try {
    renderNido(`/n/Personal-${compactId(demoAnswers.nest.id)}/chats/${chatId}`);
    await waitFor(
      () => expect(document.querySelector("[aria-busy=true]")).not.toBeNull(),
      firstPage,
    );
    fireEvent.change(await openFind(), { target: { value: "harbor" } });
    await screen.findByText("Match 1 of 1", {}, firstPage);
    expect(olderDrawn).toBe(false);
    await waitFor(() => expect(row("turn-0:0")).not.toBeNull());
    expect(scrolled.mock.contexts).toContain(row("turn-0:0"));
  } finally {
    clearInterval(typing);
    watch.disconnect();
  }
});

it("keeps dictation running and Stop dictating visible when search opens on a phone", async () => {
  const matchMedia = window.matchMedia.bind(window);
  vi.stubGlobal("matchMedia", (query: string) =>
    query === PHONE
      ? Object.defineProperty(matchMedia(query), "matches", { value: true })
      : matchMedia(query),
  );
  server.use(
    http.get("/v1/chats/speech", () =>
      HttpResponse.json({ supported: true, inUse: "sample-model", models: [] }),
    ),
    http.post("/v1/chats/speech/dictations", () =>
      HttpResponse.json({ id: "0193a3f0-1c2b-7d4e-8f90-123456789abc" }),
    ),
    http.delete("/v1/chats/speech/dictations/:id", () => HttpResponse.json({ text: "", tail: "" })),
  );
  await openChat();
  fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
  const stop = await screen.findByRole("button", { name: "Stop dictating" });
  await openFind();
  expect(stop).toBeVisible();
  expect(microphone.stop).not.toHaveBeenCalled();
});
