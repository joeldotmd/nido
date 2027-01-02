import { ChangedItems, ItemLinks, ReplyText, type ItemLinkActions } from "@nido/chats/screens";
import type { ItemFacts, ItemSummary } from "@nido/core/content-contract";
import { TooltipProvider } from "@nido/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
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
  places: { folder: "/nest/site", nestFolders: ["/nest"] },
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
          "[the code](src)",
          "Two tasks:\n[tasks](tasks)",
        ].join("\n\n")}
      />,
    );
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(cards()[0]).toMatch(/^Launch planPage · /);
    expect(cards()[1]).toMatch(/^TasksCollection · 12 items · /);
    expect(screen.getAllByRole("link", { name: "the plan" })).toHaveLength(2);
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
    show(<ChangedItems files={[file("plan.md"), file("gone.md"), file("src/a.ts")]} />);
    await waitFor(() => expect(cards()[0]).toMatch(/^Launch planPage · \+4 −1/));
    expect(cards()[1]).toMatch(/^gone\.mdDeleted · \+4 −1/);
    expect(
      screen.getByRole("link", { name: "a.ts 4 lines added, 1 line removed" }),
    ).toHaveAttribute("href", "/open/site/src/a.ts");
  });

  it("folds more than three cards into one row, and reads them once it's open", async () => {
    show(<ChangedItems files={["1.md", "2.md", "3.md", "4.md"].map(file)} />);
    const row = screen.getByRole("button", { name: "4 pages, 16 lines added, 4 lines removed" });
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(cards()).toEqual([]);
    row.click();
    await waitFor(() => expect(cards()).toHaveLength(4));
    await waitFor(() => expect(asked).toHaveLength(1));
  });
});
