import { textMatches } from "@nido/chats/client";
import { compactId } from "@nido/core/addresses";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import chatsAnswers from "@/demo/chats-answers.json";
import { demoAnswers } from "@/demo/demo-answers";
import { FakeEventSource } from "@/test/fake-event-source";
import { server } from "@/test/msw-server";
import { firstPage, renderNido } from "@/test/render-nido";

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
    text: "See the [map](https://example.org/harbor).",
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
          ? textMatches(item.text ?? "", words).map(({ from, to }, place) => ({
              itemId: item.id,
              turnId,
              place,
              text: (item.text ?? "").slice(from, to),
              start: 0,
              length: to - from,
            }))
          : [],
      );
      return HttpResponse.json({ total: matches.length, matches });
    }),
  );
});

afterEach(() => {
  cleanup();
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

it("marks only matching words or the link text when its address matches", async () => {
  await openChat();
  const field = await openFind();
  fireEvent.change(field, { target: { value: "harbor" } });
  await screen.findByText(/^[12] of 2$/);
  await waitFor(() => expect(marks()).toHaveLength(2));
  expect(marks().filter((kind) => kind === "current")).toHaveLength(1);
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(new Set(marks())).toEqual(new Set(["other", "current"])));
  for (const row of document.querySelectorAll("[data-row-id]")) {
    expect(row.className).not.toContain("search-match");
  }

  fireEvent.change(field, { target: { value: "nowhere" } });
  expect(await screen.findAllByText("No matches")).toHaveLength(2);
  expect(marks()).toEqual([]);
});

it("expands folded reply steps to show a match", async () => {
  await openChat();
  expect(screen.queryByText("I look for the pier first.")).toBeNull();
  const field = await openFind();
  fireEvent.change(field, { target: { value: "pier" } });
  expect(await screen.findByText("I look for the pier first.")).toBeInTheDocument();
  expect(screen.getByText("Match 1 of 1")).toBeInTheDocument();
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
