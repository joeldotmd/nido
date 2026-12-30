import { rowMatches, timelineFromWindow, type ChatsHost } from "@nido/chats/client";
import { isTimelineWindow } from "@nido/chats/contract/guards";
import { ChatView, type TimelineHandle } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useRef } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import answers from "@/demo/chats-answers.json";
import { ChatFindBar, ChatFindField, ChatFindSteps, ChatMenu } from "./ChatFind";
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
};

/** Find opens automatically on desktop. On a phone, open it from More actions. */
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
  return (
    <div className={`flex flex-col ${fillsWindow ? "fixed inset-0" : "h-[480px]"}`}>
      {phone && find.open ? <ChatFindField find={find} /> : null}
      {phone ? (
        <div className={find.open ? "hidden" : "flex justify-end p-2"}>
          <ChatMenu onFind={openBar} />
        </div>
      ) : (
        <ChatFindBar find={find} />
      )}
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto">
        <div ref={find.layerRef} aria-hidden className="pointer-events-none relative h-0" />
        <ChatView ref={timelineRef} items={timeline.items} agentName={() => "Fake agent"} />
      </div>
      {phone && find.open ? (
        <div className="px-4 pt-1 pb-4">
          <ChatFindSteps find={find} />
        </div>
      ) : null}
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
          "Find highlights the current match in amber and the others in blue. It searches the text you see, including link labels. On a phone, the search field replaces the chat title row, and the count and arrows replace the message box.",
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

/** After Find closes at the end of a chat, new lines of the reply still scroll into view. */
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
    scroller.lastElementChild!.append(line);
    await frames();
    await expect(fromEnd()).toBeLessThanOrEqual(1);
  },
};

/** When nothing matches, “No results.” replaces the count and arrows. */
export const NoResults: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search text" }), "zebra");
    await waitFor(() => expect(canvas.getAllByText("No results.")).toHaveLength(2));
    await expect(canvas.queryByRole("button", { name: "Find next" })).toBeNull();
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

/** The field and buttons are at least 44px wide and tall. Closing Find returns focus to More actions. */
export const Phone: Story = {
  args: { phone: true },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const more = canvas.getByRole("button", { name: "More actions" });
    await userEvent.click(more);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Find" }));
    const field = await canvas.findByRole("textbox", { name: "Search text" });
    await waitFor(() => expect(field).toHaveFocus());
    await userEvent.type(field, "sign-in");
    const count = await canvas.findByText(/^\d+ of \d+$/);
    await expect(count.getBoundingClientRect().top).toBeGreaterThan(
      field.getBoundingClientRect().bottom,
    );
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

/** On phones, Try again gets focus when Find previous fails. Escape closes Find. */
export const PhoneStepFailed: Story = {
  args: { phone: true },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const more = canvas.getByRole("button", { name: "More actions" });
    await userEvent.click(more);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Find" }));
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search text" }), "sign");
    await canvas.findByText("1 of 201");
    await userEvent.click(canvas.getByRole("button", { name: "Find previous" }));
    const again = await canvas.findByRole("button", { name: "Try again" });
    await waitFor(() => expect(again).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(more).toHaveFocus());
  },
};

const keyboardHeight = 300;
let fakeViewport = Object.assign(new EventTarget(), { height: 0, scale: 1, offsetTop: 0 });

/** Simulate an open phone keyboard by shrinking the visual viewport. */
function openFakeKeyboard() {
  const real = Object.getOwnPropertyDescriptor(window, "visualViewport");
  fakeViewport = Object.assign(new EventTarget(), {
    height: window.innerHeight - keyboardHeight,
    scale: 1,
    offsetTop: 0,
  });
  Object.defineProperty(window, "visualViewport", { value: fakeViewport, configurable: true });
  return () => {
    if (real) Object.defineProperty(window, "visualViewport", real);
    else Reflect.deleteProperty(window, "visualViewport");
  };
}

/** The match count, arrows, and current match stay visible while the keyboard is open. */
export const PhoneKeyboard: Story = {
  args: { phone: true, fillsWindow: true },
  globals: { viewport: { value: "phone" } },
  parameters: { docs: { story: { inline: false, height: "700px" } } },
  beforeEach: openFakeKeyboard,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "More actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Find" }));
    // Recheck the height because Storybook can resize the window after the story starts.
    fakeViewport.height = window.innerHeight - keyboardHeight;
    fakeViewport.dispatchEvent(new Event("resize"));
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search text" }), "sign-in");
    const steps = canvas.getByRole("group", { name: "Matches" });
    const bottom = () => steps.getBoundingClientRect().bottom;
    await waitFor(() => expect(marks(canvasElement, "current").length).toBeGreaterThan(0));
    await userEvent.click(canvas.getByRole("button", { name: "Find next" }));
    await waitFor(() => {
      const mark = marks(canvasElement, "current")[0]!.getBoundingClientRect();
      expect(mark.top).toBeGreaterThan(0);
      expect(mark.bottom).toBeLessThan(steps.getBoundingClientRect().top);
    });
    await expect(bottom()).toBeLessThanOrEqual(fakeViewport.height);
    fakeViewport.height = window.innerHeight;
    fakeViewport.dispatchEvent(new Event("resize"));
    await waitFor(() => expect(bottom()).toBeGreaterThan(window.innerHeight - keyboardHeight));
  },
};
