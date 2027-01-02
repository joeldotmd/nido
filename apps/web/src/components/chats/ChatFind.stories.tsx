import { rowMatches, timelineFromWindow, type ChatsHost } from "@nido/chats/client";
import { isTimelineWindow } from "@nido/chats/contract/guards";
import { ChatView, type TimelineHandle } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useRef, useState } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { fakeKeyboard } from "../../../.storybook/fake-keyboard";
import answers from "@/demo/chats-answers.json";
import { QuickSearch, QuickSearchSlots } from "../nido/QuickSearch";
import { useFloatingFooter } from "../nido/use-floating-footer";
import { ChatMenu } from "./ChatFind";
import { useBottomStaysPut } from "./use-bottom-stays-put";
import { useFindInChat } from "./use-find-in-chat";
import { useFollowReply } from "./use-follow-reply";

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
    const params = new URLSearchParams(path.split("?")[1]);
    const words = params.get("q") ?? "";
    const later = Number(params.get("after") ?? 0) > 0;
    if (words === "fail" || later) throw new Error("This search fails.");
    const matches = matchesOf(words);
    let total = matches.length;
    if (words === "sign") {
      // Find previous wraps to the last match on the second page, which fails to load.
      while (matches.length < 200) matches.push(matches.at(-1)!);
      total = 201;
    }
    const answer: unknown = { total, matches };
    if (!guard(answer)) throw new Error("The search answer has the wrong shape.");
    return answer;
  },
  post: unused,
  patch: unused,
  delete: unused,
  postBytes: unused,
  follow: () => ({ close: () => {} }),
  fileUrl: (path) => path,
  pdfPicture: async () => null,
  openFile: () => {},
  itemAddress: () => "",
};

/** These stories start with search open on desktop. On phones, choose Search in More actions. */
function ChatWithFind({
  phone = false,
  fillsWindow = false,
  follows = false,
}: {
  phone?: boolean;
  fillsWindow?: boolean;
  /** Follow the reply, as in an open chat. */
  follows?: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<TimelineHandle>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  useFloatingFooter(scrollRef, footerRef, { enabled: true, shown: phone });
  useBottomStaysPut(scrollRef, true);
  const { stay } = useFollowReply(scrollRef, { ready: follows, returning: false });
  const find = useFindInChat({
    host,
    chatId,
    timeline,
    timelineRef,
    scrollRef,
    loadOlder: async () => false,
    drawRest: () => {},
    stay,
    inPanel: false,
  });
  const { openBar } = find;
  useEffect(() => {
    if (!phone) openBar();
  }, [phone, openBar]);
  const [top, setTop] = useState<HTMLElement | null>(null);
  return (
    <div className={`flex flex-col ${fillsWindow ? "fixed inset-0" : "h-[480px]"}`}>
      {phone ? (
        <div className="flex justify-end p-2">
          <ChatMenu onFind={openBar} />
        </div>
      ) : null}
      <div ref={setTop} />
      <QuickSearchSlots value={{ top: phone ? top : null, over: null }}>
        <QuickSearch search={find} />
      </QuickSearchSlots>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          className="min-h-0 flex-1 [scroll-padding-bottom:max(var(--footer-height,0px),var(--keyboard-cover,0px))] overflow-auto"
        >
          <div ref={find.layerRef} aria-hidden className="pointer-events-none relative h-0" />
          <ChatView ref={timelineRef} items={timeline.items} agentName={() => "Fake agent"} />
          <div
            data-footer-space=""
            className="h-[max(var(--footer-height,0px),var(--keyboard-cover,0px))]"
          />
        </div>
        <div ref={footerRef} className="absolute inset-x-0 bottom-0">
          {phone ? <div className="bg-canvas border-t p-4">Message box</div> : null}
        </div>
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
          "Chat search finds visible text, including link labels. The current match is amber and the others are blue. On a phone, the search bar sits below the chat title row and the message box stays in place.",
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

/** If you close search at the end of a chat, new lines of the reply still scroll into view. */
export const ClosedAtEnd: Story = {
  args: { follows: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = await canvas.findByRole("textbox", { name: "Search text" });
    const scroller = canvasElement.querySelector(".overflow-auto")!;
    const fromEnd = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    const frames = () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    await waitFor(() => expect(fromEnd()).toBeLessThanOrEqual(1));
    await userEvent.type(field, "{Escape}");
    await waitFor(() => expect(canvas.queryByRole("search")).toBeNull());
    await frames();
    await expect(fromEnd()).toBeLessThanOrEqual(1);
    const line = document.createElement("div");
    line.style.height = "200px";
    scroller.querySelector("[data-footer-space]")!.previousElementSibling!.append(line);
    await frames();
    await expect(fromEnd()).toBeLessThanOrEqual(1);
  },
};

/** Closing search restores the syntax colors of both matched keywords. */
export const MatchedKeywords: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = await canvas.findByRole("textbox", { name: "Search text" });
    await userEvent.type(field, "export function");
    const words = () => [...(CSS.highlights.get("nido-find-text") ?? [])].map(String);
    await waitFor(() => expect(words()).toEqual(["export", "function"]));
    // The language name above the code changes color too.
    await userEvent.clear(field);
    await userEvent.type(field, "ts");
    await waitFor(() => expect(words()).toEqual(["ts"]));
    await userEvent.type(field, "{Escape}");
    await waitFor(() => expect(words()).toEqual([]));
  },
};

/** When nothing matches, the count is a red 0/0 and the arrows are disabled. */
export const NoResults: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search text" }), "zebra");
    await expect(await canvas.findByText("0/0")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Find next" })).toBeDisabled();
  },
};

/** Type “fail” to see “Search failed.” in red and the Try again button. */
export const Failed: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search text" }), "fail");
    await expect(await canvas.findByRole("button", { name: "Try again" })).toBeVisible();
    await expect(canvas.getAllByText("Search failed.")).toHaveLength(2);
    await expect(canvas.queryByRole("button", { name: "Find next" })).toBeNull();
  },
};

/** The field and buttons are at least 44px wide and tall. Closing search returns focus to More actions. */
export const Phone: Story = {
  args: { phone: true },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const more = canvas.getByRole("button", { name: "More actions" });
    await userEvent.click(more);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Search" }));
    const field = await canvas.findByRole("textbox", { name: "Search text" });
    await waitFor(() => expect(field).toHaveFocus());
    await userEvent.type(field, "sign-in");
    const count = await canvas.findByText(/^\d+\/\d+$/);
    // The bar spans the screen below the title row. The message box stays visible.
    const bar = canvas.getByRole("search").getBoundingClientRect();
    await expect(bar.width).toBe(canvasElement.querySelector(".flex-col")!.clientWidth);
    await expect(bar.top).toBeGreaterThanOrEqual(more.getBoundingClientRect().bottom);
    await expect(canvas.getByText("Message box")).toBeVisible();
    const width = field.offsetWidth;
    const before = count.textContent;
    await userEvent.click(canvas.getByRole("button", { name: "Find next" }));
    await waitFor(() => expect(count).not.toHaveTextContent(before ?? ""));
    const targets = () => [
      field,
      ...["Close search", "Find previous", "Find next", "Try again"].flatMap((name) =>
        canvas.queryAllByRole("button", { name }),
      ),
    ];
    await expect(targets()).toHaveLength(4);
    // Long text scrolls inside the field, which keeps its width.
    await userEvent.clear(field);
    await expect(field.offsetWidth).toBe(width);
    await userEvent.type(field, "a search text longer than the field");
    await canvas.findByText("0/0");
    await expect(field.offsetWidth).toBe(width);
    await expect(field.scrollWidth).toBeGreaterThan(width);
    const big = (target: HTMLElement) => Math.min(target.offsetWidth, target.offsetHeight) >= 44;
    await expect(targets().every(big)).toBe(true);
    await userEvent.clear(field);
    await userEvent.type(field, "fail");
    await canvas.findByRole("button", { name: "Try again" });
    await expect(targets()).toHaveLength(3);
    await expect(targets().every(big)).toBe(true);
    await userEvent.type(field, "{Escape}");
    await waitFor(() => expect(more).toHaveFocus());
  },
};

/** On phones, Try again gets focus when Find previous fails. Escape closes search. */
export const PhoneStepFailed: Story = {
  args: { phone: true },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const more = canvas.getByRole("button", { name: "More actions" });
    await userEvent.click(more);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Search" }));
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search text" }), "sign");
    await canvas.findByText("1/201");
    await userEvent.click(canvas.getByRole("button", { name: "Find previous" }));
    const again = await canvas.findByRole("button", { name: "Try again" });
    await waitFor(() => expect(again).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(more).toHaveFocus());
  },
};

const keyboard = fakeKeyboard();

/** The current match stays between the search bar and the keyboard. */
export const PhoneKeyboard: Story = {
  args: { phone: true, fillsWindow: true },
  globals: { viewport: { value: "phone" } },
  parameters: { docs: { story: { inline: false, height: "700px" } } },
  beforeEach: keyboard.fake,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "More actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Search" }));
    keyboard.open();
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search text" }), "sign-in");
    const inView = () => {
      const mark = marks(canvasElement, "current")[0]!.getBoundingClientRect();
      expect(mark.top).toBeGreaterThan(canvas.getByRole("search").getBoundingClientRect().bottom);
      expect(mark.bottom).toBeLessThan(keyboard.top());
    };
    await waitFor(() => expect(marks(canvasElement, "current").length).toBeGreaterThan(0));
    for (const _ of matchesOf("sign-in")) {
      await userEvent.type(canvas.getByRole("textbox", { name: "Search text" }), "{Enter}");
      await waitFor(inView);
    }
    // Reopen the keyboard with a match already selected.
    keyboard.close();
    await userEvent.click(canvas.getByRole("button", { name: "Find next" }));
    await userEvent.click(canvas.getByRole("textbox", { name: "Search text" }));
    keyboard.open();
    // The match can already be in view before the keyboard makes the chat scroll.
    // Wait for that scroll before recording the position.
    const space = canvasElement.querySelector<HTMLElement>("[data-footer-space]")!;
    await waitFor(() => expect(space.offsetHeight).toBe(300));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    await waitFor(inView);

    // Simulate dictating a message and then sending it while the keyboard covers the box.
    const messageBox = canvas.getByText("Message box");
    const { scrollTop } = canvasElement.querySelector(".overflow-auto")!;
    for (const height of [100, 290, 60]) {
      messageBox.style.height = `${height}px`;
      await new Promise((done) => setTimeout(done, 100));
      inView();
      await expect(canvasElement.querySelector(".overflow-auto")!.scrollTop).toBe(scrollTop);
    }
    // Once the box is shorter than the keyboard, the keyboard sets the gap below the last message.
    keyboard.close();
    messageBox.style.height = "400px";
    keyboard.open();
    messageBox.style.height = "60px";
    await waitFor(() => expect(space.offsetHeight).toBe(300));
  },
};

/** If you scroll past a match, a growing message box won't take you back to it. */
export const ReadOnWithSearchOpen: Story = {
  args: { phone: true, fillsWindow: true },
  globals: { viewport: { value: "phone" } },
  parameters: { docs: { story: { inline: false, height: "700px" } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "More actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Search" }));
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search text" }), "sign-in");
    await waitFor(() => expect(marks(canvasElement, "current").length).toBeGreaterThan(0));
    const chat = canvasElement.querySelector(".overflow-auto")!;
    const mark = marks(canvasElement, "current")[0]!;
    // Scroll just past the match.
    chat.scrollTop += mark.getBoundingClientRect().bottom - chat.getBoundingClientRect().top + 20;
    const { scrollTop } = chat;
    await expect(scrollTop).toBeGreaterThan(0);
    const box = canvas.getByText("Message box");
    const grown = 120 - box.offsetHeight;
    box.style.height = "120px";
    await new Promise((done) => setTimeout(done, 300));
    await expect(marks(canvasElement, "current").length).toBeGreaterThan(0);
    // The line right above the box stays there.
    await expect(Math.abs(chat.scrollTop - scrollTop - grown)).toBeLessThanOrEqual(1);
  },
};
