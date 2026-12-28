import { timelineFromWindow } from "@nido/chats/client";
import { isTimelineWindow } from "@nido/chats/contract/guards";
import type { TimelineItem, TurnRecord } from "@nido/chats/contract";
import {
  ChatView,
  MessageBubble,
  OlderRows,
  type TimelineHandle,
  TurnFooter,
} from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ComponentProps, useEffect, useRef } from "react";
import { expect, waitFor, within } from "storybook/test";
import answers from "@/demo/chats-answers.json";

/** A demo chat's items as its timeline route answered them once it was done. */
function recordedItems(chatId: keyof typeof answers.chats) {
  const window = answers.chats[chatId].timeline;
  if (!isTimelineWindow(window)) throw new Error("Unable to read the demo chats.");
  return timelineFromWindow(window).items;
}

const meta = {
  title: "Chats/ChatView",
  tags: ["autodocs"],
  component: ChatView,
  parameters: {
    docs: {
      description: {
        component:
          'A chat\'s conversation, oldest first, in a 768px column (the whole width on a phone): each of your messages as a soft gray bubble on the right, at most 82% of the column (88% on a phone), and the agent\'s reply under it as Markdown drawn like a page, each paragraph reading in the direction of its own text. Each answer to a request is a quiet record row: a shield with a check or a crossed circle, "Allowed once:" or "Denied:", and the request\'s title in the code font; a deny that also ended the turn adds "· Codex stopped this reply", named after the turn\'s agent (on a phone, on its own line under the title). Each run of a reply\'s steps is a list with a thin line on its left: one quiet row per step, with an icon for its kind, the verb ("Read", "Edited", "Ran"…), the detail in the code font, the time when it took a second or more, and a check, a cross or a stop mark; a step still running says so ("Running") with no mark. Each thought appears among the steps as "Thinking". Once it finishes, open "Thought" to read the summary in place. Times appear for thoughts lasting at least a second. Finished thoughts with no text have no row. If a reply fails, the warning shows just the stored reason. It follows any reply text or appears directly below your message if no text arrived. While the agent works, a status line shows an activity indicator, a label and elapsed time, such as "Running tests · 12s". The items are a demo chat\'s, as its timeline route answered once it was done. While `items` is null, it draws placeholders in the same places.',
      },
    },
  },
  args: {
    items: recordedItems("CONV-000000000000000000000001"),
    agentName: () => "Fake agent",
  },
} satisfies Meta<typeof ChatView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One message and its reply. */
export const Reply: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Say pong, please")).toBeVisible();
    await expect(canvas.getByText("pong")).toBeVisible();
  },
};

/**
 * A reply in Markdown, drawn like a Page: headings, lists, a quote, a line, inline code, and a
 * paragraph in Arabic that reads right to left. A table sits in a rounded box with lines between
 * its rows, and scrolls inside itself when it's wider than the column. A code block shows its
 * language and a Copy button; a table shows Copy, Download and Full screen.
 */
export const MarkdownReply: Story = {
  args: { items: recordedItems("CONV-000000000000000000000007") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("heading", { level: 1, name: "Sign-in redirect fixed" }),
    ).toBeVisible();
    await expect(canvas.getByRole("table")).toBeVisible();
    await expect(canvas.getByTitle("Copy Code")).toBeVisible();
    await expect(canvas.getByTitle("View fullscreen")).toBeVisible();
    // On a desktop the table fills its box, and the box doesn't scroll.
    const table = canvas.getByRole("table");
    const box = table.parentElement;
    if (box === null) throw new Error("The table has no box.");
    await expect(table.offsetWidth).toBe(box.clientWidth);
    await expect(box.scrollWidth).toBe(box.clientWidth);
  },
};

/** The same reply on a phone: the table is wider than the column, and scrolls inside its box. */
export const MarkdownReplyOnPhone: Story = {
  args: MarkdownReply.args,
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const table = canvas.getByRole("table");
    const box = table.parentElement;
    if (box === null) throw new Error("The table has no box.");
    await waitFor(() => expect(table.offsetWidth).toBeGreaterThan(box.clientWidth));
    // The box scrolls sideways, and the reply around it stays put.
    const reply = box.closest(".nido-reply");
    if (!(reply instanceof HTMLElement)) throw new Error("The table isn't in a reply.");
    await expect(reply.scrollWidth).toBe(reply.clientWidth);
    box.scrollLeft = 100;
    await expect(box.scrollLeft).toBe(100);
  },
};

/** Two turns: a reply stopped early, then the queued message's read, command and reply. */
export const TwoTurns: Story = {
  args: { items: recordedItems("CONV-000000000000000000000004") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("slow")).toBeVisible();
    await expect(canvas.getByText("steps")).toBeVisible();
    await expect(canvas.getByText("answer.ts")).toBeVisible();
    await expect(canvas.getByText("bun test")).toBeVisible();
  },
};

type StepItem = Extract<TimelineItem, { kind: "step" }>;

/** A step of the made-up turn `T`, `seconds` long, at `place`. */
function step(place: number, change: Partial<StepItem>, seconds = 0): StepItem {
  const startedAt = new Date(Date.UTC(2026, 11, 20, 9, 0, place * 10));
  return {
    id: `T:${place}`,
    turnId: "T",
    kind: "step",
    stepKind: "read",
    title: "Read src/auth/login.ts",
    status: "finished",
    startedAt: startedAt.toISOString(),
    endedAt: new Date(startedAt.getTime() + seconds * 1000).toISOString(),
    ...change,
  };
}

/** A reply that used each kind of step: one row each, then a failed one and a stopped one. */
const everyKind: TimelineItem[] = [
  {
    id: "T:0",
    turnId: "T",
    kind: "message",
    text: "Fix the redirect after sign-in.",
    sentAt: "2026-12-20T09:00:00.000Z",
  },
  step(1, { stepKind: "think", title: "Thinking" }, 2),
  step(2, { stepKind: "search", title: 'Grep "redirect" in src/auth' }, 1),
  step(3, {}),
  step(4, { title: "Read src/auth/session.ts" }),
  step(5, { stepKind: "edit", title: "Edit src/auth/login.ts" }),
  step(6, { stepKind: "fetch", title: "Fetch https://example.com/docs/redirects" }, 3),
  step(7, { stepKind: "other", title: "ToolSearch" }),
  step(8, { stepKind: "execute", title: "bun test tests/login.test.ts", status: "failed" }, 12),
  step(9, { stepKind: "execute", title: "bun run dev", status: "stopped" }, 95),
  {
    id: "T:10",
    turnId: "T",
    kind: "reply-text",
    text: "The redirect now goes back to the page you came from.",
  },
];

/**
 * Every kind of step: "Thought", "Searched", "Read", "Edited", "Fetched" and "Ran", a tool with no
 * verb of its own that shows the agent's title, a failed command with a cross, and a stopped one.
 */
export const Steps: Story = {
  args: { items: everyKind },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const verb of ["Thought", "Searched", "Edited", "Fetched"]) {
      await expect(canvas.getByText(verb)).toBeVisible();
    }
    await expect(canvas.getAllByText("Read")).toHaveLength(2);
    await expect(canvas.getByText("src/auth/session.ts")).toBeVisible();
    await expect(canvas.getByText("ToolSearch")).toBeVisible();
    await expect(canvas.getAllByRole("img", { name: "Done" })).toHaveLength(7);
    await expect(canvas.getByRole("img", { name: "Failed" })).toBeVisible();
    await expect(canvas.getByRole("img", { name: "Stopped" })).toBeVisible();
    // Times show from a second up, compact, and screen readers hear them in words.
    await expect(canvas.getByText("1m 35s")).toBeVisible();
    await expect(canvas.getByText("1 minute 35 seconds")).toBeInTheDocument();
  },
};

/** The same on a phone: a long detail is cut short, and the time and mark keep their place. */
export const StepsOnPhone: Story = {
  args: Steps.args,
  globals: { viewport: { value: "phone" } },
};

/** While the agent works: the step still running says so, with no mark and no time yet. */
export const StepRunning: Story = {
  args: {
    working: true,
    items: [
      ...everyKind.slice(0, 6),
      step(6, {
        stepKind: "execute",
        title: "bun test tests/login.test.ts",
        status: "running",
        endedAt: null,
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByText("Running").closest("li");
    if (row === null) throw new Error("The running step has no row.");
    await expect(row).toHaveTextContent("Runningbun test tests/login.test.ts");
    await expect(within(row).queryByRole("img")).toBeNull();
  },
};

/**
 * The status line ends the chat while the agent works: the morphing mark, what it's doing and for
 * how long, "Running tests · 12s".
 */
export const Working: Story = {
  args: {
    ...StepRunning.args,
    status: { words: "Running tests", since: new Date(Date.now() - 12_000).toISOString() },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Running tests", { selector: "span" })).toBeVisible();
    await expect(canvas.getByRole("status")).toHaveTextContent(/^Running tests$/);
  },
};

/** The same on a phone. */
export const WorkingOnPhone: Story = {
  args: Working.args,
  globals: { viewport: { value: "phone" } },
};

/** With Activity indicator at Dot, the status line starts with a pulsing dot. */
export const WorkingWithDot: Story = {
  args: { ...Working.args, indicator: "dot" },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector(".nido-status-dot")).not.toBeNull();
  },
};

type ThinkingItem = Extract<TimelineItem, { kind: "thinking" }>;

/** A thought of the made-up turn `T`, `seconds` long, at `n`. */
function thought(n: number, text: string, seconds: number | null): ThinkingItem {
  const startedAt = new Date(Date.UTC(2026, 11, 20, 9, 0, n * 10 + 5));
  return {
    id: `T:thinking-${n}`,
    turnId: "T",
    kind: "thinking",
    text,
    startedAt: startedAt.toISOString(),
    endedAt: seconds === null ? null : new Date(startedAt.getTime() + seconds * 1000).toISOString(),
  };
}

const longThought = [
  "People land on the home page after signing in. The page they came from is usually passed along as a query parameter, so the sign-in form should read it and send them back there.",
  "First check where `returnTo` is set: **src/auth/session.ts** may drop it when the session is made.",
  "- If it's dropped there, keep it on the session.\n- If the form never sends it, add a hidden field.",
  "Then run the login tests to be sure the home page is still the default when there's no page to go back to.",
].join("\n\n");

/** Three thoughts occur between steps. Only the two with text have rows. */
const withThoughts: TimelineItem[] = [
  ...everyKind.slice(0, 1),
  thought(0, longThought, 6),
  step(2, { stepKind: "search", title: 'Grep "redirect" in src/auth' }, 1),
  thought(2, "The session drops `returnTo`.", 0.4),
  step(3, { title: "Read src/auth/session.ts" }),
  thought(3, "", 1),
  step(5, { stepKind: "edit", title: "Edit src/auth/session.ts" }),
  {
    id: "T:10",
    turnId: "T",
    kind: "reply-text",
    text: "The redirect now goes back to the page you came from.",
  },
];

/**
 * The agent's thinking: one row each, in order among the steps, "Thought · 6s", or "Thought" alone
 * under a second. A thought with no text has no row.
 */
export const Thinking: Story = {
  args: { items: withThoughts },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const thoughts = canvas.getAllByRole("button", { name: /^Thought/ });
    await expect(thoughts).toHaveLength(2);
    await expect(thoughts[0]).toHaveAccessibleName("Thought, 6 seconds");
    await expect(thoughts[0]).toHaveTextContent("Thought· 6s");
    await expect(thoughts[1]).toHaveAccessibleName("Thought");
    for (const row of thoughts) await expect(row).toHaveAttribute("aria-expanded", "false");
    // The thinking stays out of the reply until it's opened.
    await expect(canvas.queryByText(/The session drops/)).toBeNull();
    // Thoughts sit in the same list as the steps, in the order they came.
    const list = thoughts[0]?.closest("ul");
    await expect(list?.children).toHaveLength(5);
  },
};

/** Long Markdown summaries scroll below the gray Thought header. */
export const ThinkingOpen: Story = {
  args: { items: withThoughts },
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByRole("button", { name: "Thought, 6 seconds" });
    await userEvent.click(row);
    await expect(row).toHaveAttribute("aria-expanded", "true");
    const text = canvas.getByRole("region", { name: "Thought" });
    await expect(row).toHaveAttribute("aria-controls", text.id);
    // The header and summary share one container with no gap between them.
    await expect(text.parentElement).toBe(row.parentElement);
    await expect(text.getBoundingClientRect().top).toBe(row.getBoundingClientRect().bottom);
    await expect(within(text).getByText("src/auth/session.ts")).toBeVisible();
    await expect(within(text).getAllByRole("listitem")).toHaveLength(2);
    await expect(text.scrollHeight).toBeGreaterThan(text.clientHeight);
    await expect(text.getBoundingClientRect().height).toBeLessThanOrEqual(168);
    // Tab to the text to scroll with the arrow keys. Return to the button and press Enter to close it.
    await userEvent.tab();
    await expect(text).toHaveFocus();
    row.focus();
    await userEvent.keyboard("{Enter}");
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await expect(canvas.queryByRole("region", { name: "Thought" })).toBeNull();
    await userEvent.click(row);
  },
};

/** The same on a phone: the thought opens in place, as on a desktop. */
export const ThinkingOpenOnPhone: Story = {
  args: ThinkingOpen.args,
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByRole("button", { name: "Thought, 6 seconds" });
    await userEvent.click(row);
    await expect(canvas.getByRole("region", { name: "Thought" })).toBeVisible();
  },
};

/** While the agent thinks: "Thinking", with no time, and it can't be opened yet. */
export const ThinkingRunning: Story = {
  args: {
    working: true,
    items: [...everyKind.slice(0, 1), thought(0, "", null)],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Thinking")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: /Think/ })).toBeNull();
  },
};

/** An edit allowed once: its record row stays in the chat. */
export const AllowedOnce: Story = {
  args: { items: recordedItems("CONV-000000000000000000000002") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Allowed once:")).toBeVisible();
    await expect(canvas.getByText("Edit .env")).toBeVisible();
  },
};

/** An edit denied: its record row, then the agent's reply goes on. */
export const Denied: Story = {
  args: { items: recordedItems("CONV-000000000000000000000006") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Denied:")).toBeVisible();
    await expect(canvas.getByText("Edit .env")).toBeVisible();
  },
};

/** The denied demo chat, as an agent whose deny ends the turn leaves it: no reply after the row. */
const deniedAndStopped = recordedItems("CONV-000000000000000000000006")
  .filter((item) => item.kind !== "reply-text")
  .map((item) => (item.kind === "record" ? { ...item, endedTurn: true } : item));

/**
 * An edit denied, from an agent whose deny ends the turn (Codex): the same record row says the
 * agent stopped, and no reply follows.
 */
export const DeniedAndStopped: Story = {
  args: { items: deniedAndStopped, agentName: () => "Codex" },
  play: async ({ canvasElement }) => {
    const row = within(canvasElement).getByText("Denied:").closest("p");
    await expect(row).toHaveTextContent("Denied:Edit .env· Codex stopped this reply");
  },
};

/** The same, on a phone: the note takes its own line under the title, and a long title gives way. */
export const DeniedAndStoppedOnPhone: Story = {
  args: {
    items: deniedAndStopped.map((item) =>
      item.kind === "record"
        ? { ...item, title: "Edit packages/chats/src/server/permissions/folder-edits.ts" }
        : item,
    ),
    agentName: () => "Codex",
  },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(/Codex stopped this reply/)).toBeVisible();
  },
};

/** The pong demo chat, as a turn the agent ended with an error leaves it, with or without text. */
function failedReply(keepText: boolean, text: string) {
  const items = recordedItems("CONV-000000000000000000000001").filter(
    (item) => keepText || item.kind !== "reply-text",
  );
  const turnId = items[0]?.turnId ?? null;
  return [
    ...items,
    { id: `${turnId}:9`, turnId, kind: "notice" as const, tone: "error" as const, text },
  ];
}

// The adapter reports only "Authentication required", so Chats supplies the message.
const signInExpired = "Sign-in required. You must sign in to Claude Agent to continue.";

/** Sign-in expired before the first word of the reply. The sign-in message appears on its own. */
export const FailedBeforeReply: Story = {
  name: "Fails before any reply text",
  args: { items: failedReply(false, signInExpired), agentName: () => "Claude Agent" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(signInExpired)).toBeVisible();
  },
};

/** The partial reply stays visible, followed by the agent’s own words about the failure. */
export const FailedAfterText: Story = {
  name: "Fails after reply text",
  args: { items: failedReply(true, "The agent is busy. Try again later.") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("pong")).toBeVisible();
    await expect(canvas.getByText("The agent is busy. Try again later.")).toBeVisible();
  },
};

/** The startup error names the missing program in inline code. */
export const FailedToStart: Story = {
  name: "Fails to start",
  args: {
    items: failedReply(false, "`claude` isn't installed."),
    agentName: () => "Claude Agent",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByText(/isn't installed\.$/).closest("p");
    await expect(row).toHaveTextContent("claude isn't installed.");
    await expect(within(row ?? canvasElement).getByText("claude")).toHaveClass("nido-inline-code");
  },
};

/** An unmatched backtick in the error stays visible as plain text. */
export const FailedWithLoneBacktick: Story = {
  name: "Fails with a lone backtick",
  args: {
    items: failedReply(false, "Internal error: Unexpected character '`' at line 3"),
    agentName: () => "Claude Agent",
  },
  play: async ({ canvasElement }) => {
    const row = within(canvasElement)
      .getByText(/^Internal error:/)
      .closest("p");
    await expect(row).toHaveTextContent("Internal error: Unexpected character '`' at line 3");
    await expect(row?.querySelector("code") ?? null).toBeNull();
  },
};

/** On a phone, the sign-in message wraps beside the warning icon. */
export const FailedOnPhone: Story = {
  name: "Failed reply on phone",
  args: {
    items: failedReply(false, signInExpired),
    agentName: () => "Claude Agent",
  },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(signInExpired)).toBeVisible();
  },
};

/** Still loading: a bubble and a few lines of reply in outline, where they'll show. */
export const Loading: Story = {
  args: { items: null },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status", { name: "Loading chat" })).toBeVisible();
  },
};

/** Your messages on a phone take a little more of the width. */
export const OnPhone: Story = { globals: { viewport: { value: "phone" } } };

const notesTurn: TurnRecord = {
  id: "T",
  parent: null,
  agent: "claude-code",
  adapterVersion: null,
  model: null,
  effort: null,
  mode: null,
  status: "finished",
  startedAt: "2026-12-20T09:00:00.000Z",
  endedAt: "2026-12-20T09:00:09.000Z",
  stopReason: "end_turn",
  context: null,
  cost: null,
  checkpointBefore: null,
  checkpointAfter: null,
  files: [],
  agentFiles: [],
  editOf: null,
};

/** A finished reply with a note above its step, then a second message and its reply. */
const notesItems: TimelineItem[] = [
  {
    id: "T:0",
    turnId: "T",
    kind: "message",
    text: "Where are the upload steps?",
    sentAt: "2026-12-20T09:00:00.000Z",
  },
  {
    id: "T:1",
    turnId: "T",
    kind: "reply-text",
    text: "The steps are in the [upload guide](https://example.org/upload).\n\n> Choose a file first.\n\nThen run `bun run upload`.",
  },
  step(2, {}, 2),
  { id: "T:3", turnId: "T", kind: "reply-text", text: "Choose a file, then upload it." },
  {
    id: "U:0",
    turnId: "U",
    kind: "message",
    text: "Thanks",
    sentAt: "2026-12-20T09:01:00.000Z",
  },
  { id: "U:1", turnId: "U", kind: "reply-text", text: "You're welcome." },
];

function ColoredRow({ rowId, ...props }: ComponentProps<typeof ChatView> & { rowId: string }) {
  const timeline = useRef<TimelineHandle>(null);
  useEffect(() => timeline.current?.showRow(rowId, { colored: true }), [rowId]);
  return <ChatView {...props} ref={timeline} />;
}

const notesArgs = { items: notesItems, turns: [notesTurn, { ...notesTurn, id: "U" }] };

/** A highlighted message bubble uses the color of an ordinary search match. */
export const HighlightedMessage: Story = {
  args: notesArgs,
  render: (args) => <ColoredRow {...args} rowId="T:0" />,
  play: async ({ canvasElement }) => {
    const bubble = within(canvasElement).getByText("Where are the upload steps?");
    await waitFor(() => expect(bubble).not.toHaveClass("bg-muted"));
  },
};

/** Highlighting a reply inside a closed summary opens it. Links and quotes keep their own colors. */
export const HighlightedReply: Story = {
  args: notesArgs,
  render: (args) => <ColoredRow {...args} rowId="T:1" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = await canvas.findByRole("link", { name: "upload guide" });
    await expect(canvas.getByRole("button", { name: /^Worked for/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(link).toBeVisible();
    await expect(canvas.getByText("Choose a file first.")).toBeVisible();
  },
};

/** Content below each reply, and more messages at the end of the chat. */
export const FootersAndEnd: Story = {
  args: {
    ...notesArgs,
    turnFooter: ({ last }) => (
      <p className="text-ui-sm text-muted-foreground">
        {last ? "Below the last reply" : "Below the first reply"}
      </p>
    ),
    end: <MessageBubble text="At the end of the chat" />,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Below the first reply")).toBeVisible();
    await expect(canvas.getByText("Below the last reply")).toBeVisible();
    await expect(canvas.getByText("At the end of the chat")).toBeVisible();
  },
};

const firstAttempt: TurnRecord = {
  ...notesTurn,
  status: "interrupted",
  stopReason: null,
};

/**
 * Both replies appear under the original message. Each has a Copy button, and the first
 * still explains why it stopped. Neither offers Retry.
 */
export const RetriedReply: Story = {
  args: {
    items: [
      {
        id: "T:0",
        turnId: "T",
        kind: "message",
        text: "Summarize this week's notes",
        sentAt: notesTurn.startedAt,
      },
      {
        id: "T:1",
        turnId: "T",
        kind: "reply-text",
        text: "The first two notes are about the upload fix. The third",
      },
      {
        id: "U:0",
        turnId: "U",
        kind: "reply-text",
        text: "The notes cover the upload fix, the new sign-in page and the release date.",
      },
    ],
    turns: [firstAttempt, { ...notesTurn, id: "U", parent: "T", retryOf: "T" }],
    turnFooter: ({ turn, text }) => (
      <TurnFooter
        text={text}
        status={turn.status}
        stopReason={turn.stopReason}
        agentName="Claude Agent"
      />
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByText("Summarize this week's notes")).toHaveLength(1);
    await expect(
      canvas.getAllByText("Connection interrupted. Check your connection and try again."),
    ).toHaveLength(1);
    await expect(canvas.getAllByRole("button", { name: "Copy" })).toHaveLength(2);
    await expect(canvas.queryByRole("button", { name: "Retry" })).toBeNull();
  },
};

/** Placeholder rows where older messages will show. A screen reader hears that they're loading. */
export const LoadingOlder: Story = {
  args: { ...notesArgs, hasMore: true, start: <OlderRows loading /> },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Loading earlier messages")).toHaveClass("sr-only");
    await expect(canvas.getByText("Where are the upload steps?")).toBeVisible();
  },
};
