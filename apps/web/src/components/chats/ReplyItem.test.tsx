import type { TurnRecord } from "@nido/chats/contract";
import {
  ChangedItems,
  ChatView,
  ItemLinks,
  ReplyText,
  type ItemLinkActions,
} from "@nido/chats/screens";
import type { ItemFacts, ItemSummary } from "@nido/core/content-contract";
import { TooltipProvider } from "@nido/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createNidoQueryClient } from "@/api/query-client";
import { demoAnswers } from "@/demo/demo-answers";
import { ReplyItem } from "./ReplyItem";

vi.mock("../nido/workspace-context", () => ({ useWorkspace: () => ({ nest: { id: "nest" } }) }));

const page = demoAnswers.byPath["projects/software-project/planning/roadmap.md"] as ItemSummary;
const at = (path: string, change: Partial<ItemSummary> = {}): ItemFacts => ({
  summary: { ...page, path, name: path.split("/").at(-1)!, title: "", ...change },
});
const facts: Record<string, ItemFacts | null> = {
  "site/plan.md": at("site/plan.md", { title: "Launch plan" }),
  "site/old.md": at("archive/old.md", { title: "Old plan" }),
  "site/tasks": {
    ...at("site/tasks", { title: "Tasks", collectionLayout: "board" }),
    itemCount: 12,
  } as ItemFacts,
  "site/src": at("site/src", { kind: "container", title: undefined }),
  "site/gone.md": { missing: true },
  "site/thrown.md": {
    missing: true,
    trash: { entryId: "e", path: "site/thrown.md", trashedAt: null, expiresAt: null },
  },
};
const asked: string[][] = [];
const server = setupServer(
  http.post("*/v1/nests/nest/items/facts", async ({ request }) => {
    const { paths } = (await request.json()) as { paths: string[] };
    asked.push(paths);
    return HttpResponse.json({
      items: Object.fromEntries(paths.map((path) => [path, facts[path] ?? null])),
    });
  }),
);
beforeAll(() => server.listen());
beforeEach(() => void (asked.length = 0));
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());

const openFile = vi.fn();
const actions: ItemLinkActions = {
  openFile,
  itemAddress: (path, hash) => `/open/${path}${hash && `#${hash}`}`,
  Item: ReplyItem,
  places: { folder: "/nest/site", nestFolders: ["/nest"], complete: true },
};
function Chat({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <ItemLinks value={actions}>{children}</ItemLinks>
    </TooltipProvider>
  );
}
function show(children: ReactNode) {
  const client = createNidoQueryClient();
  const wrap = (shown: ReactNode) => (
    <QueryClientProvider client={client}>
      <Chat>{shown}</Chat>
    </QueryClientProvider>
  );
  const { rerender } = render(wrap(children));
  return (next: ReactNode) => rerender(wrap(next));
}
const cards = () =>
  [...document.querySelectorAll("[data-item-card]")].map((card) => card.textContent);

describe("links to items in a reply", () => {
  it("shows a Page or Collection alone on its line as a card, and any other link as a link", async () => {
    show(
      <ReplyText
        text={[
          "[the plan](plan.md)",
          "See [the plan](plan.md).",
          "- [the plan](plan.md)",
          "1. First\n\n   [the plan](plan.md)",
          "> [the plan](plan.md)",
          "[the code](src)",
          "Two tasks:\n[tasks](tasks)",
        ].join("\n\n")}
      />,
    );
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(cards()[0]).toMatch(/^Launch planPage · /);
    expect(cards()[1]).toMatch(/^TasksCollection · 12 items · /);
    expect(screen.getAllByRole("link", { name: "the plan" })).toHaveLength(4);
    expect(screen.getByRole("link", { name: "the code" })).toBeVisible();
    // All of them in one request, each path once.
    expect(asked).toEqual([["site/plan.md", "site/src", "site/tasks"]]);
  });

  it("keeps a link on the line still coming in a link, so text after it moves nothing", async () => {
    const text = "[the plan](plan.md)";
    const change = show(<ReplyText text={text} streaming />);
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(cards()).toEqual([]);
    change(<ReplyText text={`${text}\n`} streaming />);
    await waitFor(() => expect(cards()).toHaveLength(1));
  });

  it("keeps a card while the same link comes in again below it", async () => {
    const plan = "[the plan](plan.md)";
    const change = show(<ReplyText text={`${plan}\n`} streaming />);
    await waitFor(() => expect(cards()).toHaveLength(1));
    const card = document.querySelector("[data-item-card]");
    for (const more of [`\nNow see ${plan}`, `\nNow see ${plan} for the`, `\n${plan}`, plan]) {
      change(<ReplyText text={`${plan}\n${more}`} streaming />);
      expect(cards()).toHaveLength(1);
      expect(document.querySelector("[data-item-card]")).toBe(card);
    }
    // The last line is done with the reply.
    change(<ReplyText text={`${plan}\n\n${plan}`} />);
    expect(cards()).toHaveLength(2);
  });

  it("follows a moved item, and says when one is in the trash or not found", async () => {
    show(<ReplyText text={"[a](old.md)\n\n[b](thrown.md)\n\n[c](gone.md)"} />);
    await waitFor(() => expect(cards()[0]).toMatch(/^Old planPage/));
    expect(screen.getByRole("link", { name: /Old plan/ })).toHaveAttribute(
      "href",
      "/open/archive/old.md",
    );
    expect(cards().slice(1)).toEqual(["thrown.mdIn the trash", "gone.mdNot found"]);
  });
});

describe("what a reply changed", () => {
  const file = (path: string) => ({ path, added: 4, removed: 1 });

  it("gives Pages cards and other files chips, with the lines changed", async () => {
    show(
      <ChangedItems
        turn={{ id: "t", files: [file("plan.md"), file("gone.md"), file("src/a.ts")] }}
      />,
    );
    await waitFor(() => expect(cards()[0]).toMatch(/^Launch planPage · \+4 −1/));
    expect(cards()[1]).toMatch(/^gone\.mdMoved or deleted · \+4 −1/);
    expect(
      screen.getByRole("link", { name: "a.ts 4 lines added, 1 line removed" }),
    ).toHaveAttribute("href", "/open/site/src/a.ts");
  });

  it("folds more than three cards into one row, and reads them once it's open", async () => {
    show(<ChangedItems turn={{ id: "t", files: ["1.md", "2.md", "3.md", "4.md"].map(file) }} />);
    const row = screen.getByRole("button", { name: "4 pages, 16 lines added, 4 lines removed" });
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(cards()).toEqual([]);
    row.click();
    await waitFor(() => expect(cards()).toHaveLength(4));
    await waitFor(() => expect(asked).toHaveLength(1));
  });

  it("shows a Page that has a new path once, also when the text has its card", async () => {
    const moved = { ...file("old.md"), added: 0 };
    // `site/old.md` is at `archive/old.md` now.
    const above = { ...actions, places: { ...actions.places!, folder: "/nest" } };
    const files = [
      { ...moved, path: "site/old.md" },
      { ...moved, path: "archive/old.md", added: 9 },
    ];
    facts["archive/old.md"] = facts["site/old.md"]!;
    show(
      <ItemLinks value={above}>
        <ChangedItems turn={{ id: "t", files }} />
      </ItemLinks>,
    );
    await waitFor(() => expect(cards()).toEqual([expect.stringMatching(/^Old planPage · \+9 −1/)]));
    cleanup();
    show(<ItemLinks value={above}>{chat([{ text: "[it](site/old.md)", files }])}</ItemLinks>);
    await waitFor(() => expect(cards()).toEqual([expect.stringMatching(/^Old planPage · \+9 −1/)]));
  });

  it("asks for at most 100 items in one request", async () => {
    const files = Array.from({ length: 101 }, (_, index) => file(`src/${index}.ts`));
    show(<ChangedItems turn={{ id: "t", files }} />);
    fireEvent.click(screen.getByRole("button", { name: "Show 50 more" }));
    fireEvent.click(screen.getByRole("button", { name: "Show 39 more" }));
    await waitFor(() => expect(new Set(asked.flat()).size).toBe(101));
    expect(Math.max(...asked.map(({ length }) => length))).toBeLessThanOrEqual(100);
  });

  it("shows a long list of cards or chips in steps", async () => {
    const many = (end: string) => Array.from({ length: 70 }, (_, index) => file(`${index}${end}`));
    show(<ChangedItems turn={{ id: "t", files: [...many(".md"), ...many(".ts")] }} />);
    const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
    const chips = () => screen.getAllByRole("link", { name: /^\d+\.ts/ });
    expect(chips()).toHaveLength(12);
    click("Show 50 more");
    expect(chips()).toHaveLength(62);
    click("Show 8 more");
    expect(chips()).toHaveLength(70);
    expect(chips()[62]).toHaveFocus();
    expect(screen.queryByRole("button", { name: /^Show/ })).toBeNull();

    click(/^70 pages/);
    expect(cards()).toHaveLength(50);
    click("Show 20 more");
    expect(cards()).toHaveLength(70);
    expect(document.querySelectorAll("[data-item-card]")[50]).toContainElement(
      document.activeElement as HTMLElement,
    );
    expect(screen.queryByRole("button", { name: /^Show/ })).toBeNull();
    await waitFor(() => expect(asked.flat().length).toBeGreaterThan(0));
  });

  const chat = (replies: { text: string; files: (string | ReturnType<typeof file>)[] }[]) => (
    <ChatView
      agentName={() => "Codex"}
      items={replies.map(({ text }, index) => ({
        id: `t${index}:1`,
        turnId: `t${index}`,
        kind: "reply-text",
        text,
      }))}
      turns={replies.map(
        ({ files }, index) =>
          ({
            id: `t${index}`,
            status: "done",
            endedAt: "2027-01-02T10:00:00.000Z",
            files: files.map((each) => (typeof each === "string" ? file(each) : each)),
          }) as unknown as TurnRecord,
      )}
      turnFooter={({ turn }) => <ChangedItems turn={turn} />}
    />
  );

  it("shows the lines on a card in the reply's text, without a second card below", async () => {
    const text = "[the plan](plan.md)\n\n[tasks](tasks/)\n\nSee [the notes](notes.md).";
    const files = ["plan.md", "tasks/page.md", "notes.md"];
    const change = show(chat([{ text, files: [] }]));
    await waitFor(() => expect(cards()[0]).toMatch(/^Launch planPage · (?!\+4)/));
    change(chat([{ text, files }]));
    expect(cards()).toHaveLength(3);
    expect(cards()[0]).toMatch(/^Launch planPage · \+4 −1/);
    expect(cards()[1]).toMatch(/^TasksCollection · \+4 −1/);
    // A link inside a sentence is no card, so its Page has one below.
    expect(cards()[2]).toMatch(/^notes\.md/);
  });

  it("folds only the cards that aren't in the text, and looks at each reply alone", async () => {
    const files = ["plan.md", "1.md", "2.md", "3.md"];
    show(
      chat([
        { text: "[the plan](plan.md)", files },
        { text: "Done.", files: ["plan.md"] },
      ]),
    );
    await waitFor(() => expect(cards()).toHaveLength(5));
    expect(screen.queryByRole("button", { name: /pages/ })).toBeNull();
    await waitFor(() => expect(cards()[4]).toMatch(/^Launch planPage · \+4 −1/));
  });
});
