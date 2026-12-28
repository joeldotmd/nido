import { rowMatches, timelineFromWindow, type ChatsHost } from "@nido/chats/client";
import { isTimelineWindow } from "@nido/chats/contract/guards";
import { ChatView, type TimelineHandle } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useRef } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import answers from "@/demo/chats-answers.json";
import { ChatFindBar, ChatMenu } from "./ChatFind";
import { useFindInChat } from "./use-find-in-chat";

const chatId = "CONV-000000000000000000000007";
const { timeline: recorded } = answers.chats[chatId];
if (!isTimelineWindow(recorded)) throw new Error("Unable to read the demo chat.");
const timeline = timelineFromWindow(recorded);

const matchesOf = (words: string) =>
  timeline.items.flatMap((item) =>
    item.kind === "message" || item.kind === "reply-text"
      ? rowMatches(item, words).map(({ from, to }, place) => ({
          itemId: item.id,
          turnId: item.turnId,
          place,
          text: item.text.slice(from, to),
          start: 0,
          length: to - from,
        }))
      : [],
  );

const unused = () => Promise.reject(new Error("This story only searches."));
const host: ChatsHost = {
  get: async (path, guard) => {
    const matches = matchesOf(new URLSearchParams(path.split("?")[1]).get("q") ?? "");
    const answer: unknown = { total: matches.length, matches };
    if (!guard(answer)) throw new Error("The search answer has the wrong shape.");
    return answer;
  },
  post: unused,
  postBytes: unused,
  follow: () => ({ close: () => {} }),
};

/** A 480px-tall chat with Find and an optional phone menu. */
function ChatWithFind({ menu = false }: { menu?: boolean }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<TimelineHandle>(null);
  const find = useFindInChat({
    host,
    chatId,
    timeline,
    timelineRef,
    scrollRef,
    loadOlder: async () => false,
    stay: () => {},
    inPanel: false,
  });
  const { openBar } = find;
  useEffect(() => {
    if (!menu) openBar();
  }, [menu, openBar]);
  return (
    <div className="flex h-[480px] flex-col">
      {menu ? (
        <div className="flex justify-end p-2">
          <ChatMenu onFind={openBar} />
        </div>
      ) : null}
      <ChatFindBar find={find} />
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto">
        <div ref={find.layerRef} aria-hidden className="pointer-events-none relative h-0" />
        <ChatView ref={timelineRef} items={timeline.items} agentName={() => "Fake agent"} />
      </div>
    </div>
  );
}

const meta = {
  title: "Chats/ChatFind",
  tags: ["autodocs"],
  component: ChatWithFind,
  parameters: {
    docs: {
      description: {
        component:
          "Find in a chat, with the same search row as a code file. Every match has a soft blue mark and the current one an amber mark, only on the words. A match in a link's address marks the link's text.",
      },
    },
  },
} satisfies Meta<typeof ChatWithFind>;

export default meta;
type Story = StoryObj<typeof meta>;

const marks = (canvas: HTMLElement, kind: "current" | "other") => [
  ...canvas.querySelectorAll<HTMLElement>(`[data-find-match="${kind}"]`),
];

/** Type a word, then go through its matches. Each one comes into view. */
export const Matches: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = await canvas.findByRole("textbox", { name: "Search text" });
    await userEvent.type(field, "sign-in");
    const total = matchesOf("sign-in").length;
    await expect(total).toBeGreaterThan(2);
    for (let step = 0; step < total; step += 1) {
      await waitFor(() => expect(marks(canvasElement, "current").length).toBeGreaterThan(0));
      const [mark] = marks(canvasElement, "current");
      const view = canvasElement.querySelector(".overflow-auto")?.getBoundingClientRect();
      const place = mark?.getBoundingClientRect();
      await expect(place?.top).toBeGreaterThanOrEqual(view?.top ?? Infinity);
      await expect(place?.bottom).toBeLessThanOrEqual(view?.bottom ?? -Infinity);
      await userEvent.type(field, "{Enter}");
    }
    await expect(marks(canvasElement, "other").length).toBeGreaterThan(0);
  },
};

/** With no matches, Find shows “No matches” and disables both navigation buttons. */
export const NoMatches: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search text" }), "zebra");
    await waitFor(() => expect(canvas.getAllByText("No matches")).toHaveLength(2));
    await expect(canvas.getByRole("button", { name: "Find next" })).toBeDisabled();
  },
};

/** On a phone, closing Find returns focus to More actions. */
export const Menu: Story = {
  args: { menu: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const more = canvas.getByRole("button", { name: "More actions" });
    await userEvent.click(more);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Find" }));
    const field = await canvas.findByRole("textbox", { name: "Search text" });
    await waitFor(() => expect(field).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(more).toHaveFocus());
  },
};
