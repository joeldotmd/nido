import type { TimelineItem, TurnRecord } from "@nido/chats/contract";
import { ChatView, TodoList, TodoStrip } from "@nido/chats/screens";
import { styleTemplates } from "@nido/ui/style-templates";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { drawnInStyle } from "../../../.storybook/drawn-in-style";

const turnId = "0193a3f0-1c2b-7d4e-8f90-123456789abc";
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 23, 9, 0, seconds)).toISOString();
/** Started `seconds` ago, so the status line's timer shows about that many. */
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

type Entry = { text: string; status: "pending" | "in-progress" | "completed" };

/** `texts` as a list, the first `done` completed and the next in progress. */
const listOf = (texts: readonly string[], done: number): Entry[] =>
  texts.map((text, place) => ({
    text,
    status: place < done ? "completed" : place === done ? "in-progress" : "pending",
  }));

const short = listOf(
  [
    "Read price.ts",
    "Fix the negative total in total()",
    "Run the tests",
    "Add tests for discountFor()",
  ],
  2,
);
const long = listOf(
  [
    "Read price.ts",
    "Find every caller of total()",
    "Reject a discount over 100",
    "Run the existing tests",
    "Reject a negative price or quantity",
    "Round to cents without float errors",
    "Add tests for discountFor()",
    "Run all the tests",
    "Sum up the changes",
  ],
  3,
);

/** The agent sends its list before running the tests. Any extra rows follow the test run. */
function reply(entries: Entry[], after: TimelineItem[] = []): TimelineItem[] {
  return [
    {
      id: `${turnId}:0`,
      turnId,
      kind: "message",
      text: "Fix total() so it can't go negative, run the tests, then add tests for discountFor().",
      sentAt: at(0),
    },
    { id: `${turnId}:plan`, turnId, kind: "plan", entries },
    {
      id: `${turnId}:1`,
      turnId,
      kind: "step",
      stepKind: "execute",
      title: "bun test price.test.ts",
      status: "finished",
      startedAt: at(1),
      endedAt: at(3),
    },
    ...after,
  ];
}

function turn(endedAt: string | null): TurnRecord {
  return {
    id: turnId,
    parent: null,
    agent: "claude-code",
    adapterVersion: null,
    model: null,
    effort: null,
    mode: null,
    status: endedAt === null ? "running" : "finished",
    startedAt: at(0),
    endedAt,
    stopReason: null,
    context: null,
    cost: null,
    checkpointBefore: null,
    checkpointAfter: null,
    files: [],
    agentFiles: [],
    editOf: null,
  };
}

const meta = {
  title: "Chats/TodoList",
  tags: ["autodocs"],
  component: ChatView,
  parameters: {
    docs: {
      description: {
        component:
          "The list shows which steps are done, in progress or still to do. By default, it appears at the end of the reply and shows up to five steps around the current one. In Settings → Chats → Conversation, you can show the list above the message box or keep it in the reply with a progress strip above the box. For longer lists, you can also show every step or expand the list from one line.",
      },
    },
  },
  args: {
    items: reply(short),
    turns: [turn(null)],
    working: true,
    status: { words: "Running tests", since: ago(12) },
    agentName: () => "Claude Code",
  },
} satisfies Meta<typeof ChatView>;

export default meta;
type Story = StoryObj<typeof meta>;

const listIn = (canvasElement: HTMLElement) =>
  within(within(canvasElement).getByRole("region", { name: "To-do list" }));

/**
 * By default, the list appears after the test command, just above the status line.
 * The activity indicator marks the current step.
 */
export const InTheReply: Story = {
  play: async ({ canvasElement }) => {
    const list = listIn(canvasElement);
    await expect(list.getByText("2 of 4 steps completed")).toBeVisible();
    await expect(list.getAllByRole("listitem")).toHaveLength(4);
    await expect(list.getAllByRole("listitem")[2]).toHaveTextContent("In progress: Run the tests");
    await expect(canvasElement.querySelector("section .nido-status-mark")).not.toBeNull();
    // Each icon lines up with the center of its step’s single line of text.
    for (const item of list.getAllByRole("listitem")) {
      const [icon, text] = [...item.children].map((part) => part.getBoundingClientRect());
      if (!icon || !text) throw new Error("A step has no icon or no text.");
      await expect(
        Math.abs(icon.top + icon.height / 2 - (text.top + text.height / 2)),
      ).toBeLessThan(1);
    }
    // The agent sent the list first, but the test command appears above it.
    const region = within(canvasElement).getByRole("region", { name: "To-do list" });
    const step = within(canvasElement).getByText("bun test price.test.ts");
    await expect(step.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  },
};

/** A long list shows 5 steps around the current one, and "Show all 9 steps" opens the rest. */
export const LongList: Story = {
  args: { items: reply(long) },
  play: async ({ canvasElement }) => {
    const list = listIn(canvasElement);
    await expect(list.getByText("3 of 9 steps completed")).toBeVisible();
    await expect(list.getByText("1 done above")).toBeVisible();
    await expect(list.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Done: Find every caller of total()",
      "Done: Reject a discount over 100",
      "In progress: Run the existing tests",
      "To do: Reject a negative price or quantity",
      "To do: Round to cents without float errors",
    ]);
    await userEvent.click(list.getByRole("button", { name: "Show all 9 steps" }));
    await expect(list.getAllByRole("listitem")).toHaveLength(9);
    await expect(list.queryByText("1 done above")).toBeNull();
    await userEvent.click(list.getByRole("button", { name: "Show fewer steps" }));
    await expect(list.getAllByRole("listitem")).toHaveLength(5);
  },
};

/** With To-do list length at Full list, a long list shows every step. */
export const FullList: Story = {
  args: { items: reply(long), todoListLength: "full" },
  play: async ({ canvasElement }) => {
    const list = listIn(canvasElement);
    await expect(list.getAllByRole("listitem")).toHaveLength(9);
    await expect(list.queryByRole("button")).toBeNull();
  },
};

/** “One line” shows the current step and “3 of 9 done”. Select it to see all nine steps. */
export const OneLine: Story = {
  args: { items: reply(long), todoListLength: "one-line" },
  play: async ({ canvasElement }) => {
    const list = listIn(canvasElement);
    await expect(list.queryByRole("listitem")).toBeNull();
    const line = list.getByRole("button", { name: /^Run the existing tests\s*3 of 9 done$/ });
    await expect(line).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(line);
    await expect(line).toHaveAttribute("aria-expanded", "true");
    await expect(list.getAllByRole("listitem")).toHaveLength(9);
  },
};

/** On phones, the button that expands the to-do list is at least 44 px tall in every style and size. */
export const OneLineOnPhone: Story = {
  args: { items: reply(long), todoListLength: "one-line", phone: true },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const line = listIn(canvasElement).getByRole("button", { name: /^Run the existing tests/ });
    const root = document.documentElement;
    const before = root.getAttribute("data-size");
    try {
      for (const size of ["small", "normal", "large"]) {
        root.setAttribute("data-size", size);
        for (const style of styleTemplates) {
          const height = drawnInStyle(style, () => line.getBoundingClientRect().height);
          await expect(height, `${style}, ${size}`).toBeGreaterThanOrEqual(44);
        }
      }
    } finally {
      if (before === null) root.removeAttribute("data-size");
      else root.setAttribute("data-size", before);
    }
  },
};

/** Short lists show every step even when “One line” is selected. */
export const ShortOneLine: Story = {
  args: { todoListLength: "one-line" },
  play: async ({ canvasElement }) => {
    await expect(listIn(canvasElement).getAllByRole("listitem")).toHaveLength(4);
  },
};

/** With Activity indicator at Dot, the step in progress shows the dot. */
export const WithDot: Story = {
  args: { indicator: "dot" },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector("section .nido-status-dot")).not.toBeNull();
  },
};

/**
 * The finished reply shows all four completed steps below the answer. The list stays
 * visible when the work above the answer folds into a summary.
 */
export const Finished: Story = {
  args: {
    items: reply(
      listOf(
        short.map(({ text }) => text),
        4,
      ),
      [
        {
          id: `${turnId}:2`,
          turnId,
          kind: "reply-text",
          text: "total() can't go negative now, and discountFor() has tests.",
        },
      ],
    ),
    turns: [turn(at(48))],
    working: false,
    status: null,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: /^Worked for 48 seconds/ })).toBeVisible();
    const list = listIn(canvasElement);
    await expect(list.getByText("4 of 4 steps completed")).toBeVisible();
    await expect(canvasElement.querySelector(".nido-status-mark")).toBeNull();
  },
};

/**
 * If the reply ends with a step in progress, the step gets an empty mark and the
 * screen reader label “To do”.
 */
export const Stopped: Story = {
  args: { turns: [turn(at(20))], working: false, status: null },
  play: async ({ canvasElement }) => {
    const list = listIn(canvasElement);
    await expect(list.getByText("2 of 4 steps completed")).toBeVisible();
    await expect(canvasElement.querySelector(".nido-status-mark")).toBeNull();
    await expect(list.queryByText(/^In progress/)).toBeNull();
    await expect(list.getAllByText(/^To do/)).toHaveLength(2);
  },
};

/** “Above the message box” hides the list in the reply until the reply ends. */
export const AboveTheBoxLeavesTheChat: Story = {
  args: { todoListPlacement: "above-message-box" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("region", { name: "To-do list" })).toBeNull();
  },
};

/** With "In the reply, with a strip above the message box", the list stays where it was written. */
export const WhereWritten: Story = {
  args: { todoListPlacement: "reply-and-strip" },
  play: async ({ canvasElement }) => {
    const region = within(canvasElement).getByRole("region", { name: "To-do list" });
    const step = within(canvasElement).getByText("bun test price.test.ts");
    await expect(step.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_PRECEDING).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
  },
};

/** On a phone, the same card in the reply. */
export const OnPhone: Story = {
  args: { phone: true },
  globals: { viewport: { value: "phone" } },
  play: InTheReply.play,
};

/** Above the message box, the list's heading folds its steps away and brings them back. */
export const AboveTheBox: StoryObj<typeof TodoList> = {
  render: () => (
    <div className="mx-auto max-w-[768px] p-5">
      <TodoList
        entries={short}
        length="around-current"
        working
        indicator="morphing-mark"
        foldable
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const list = listIn(canvasElement);
    const heading = list.getByRole("button", { name: "2 of 4 steps completed" });
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(heading);
    await expect(heading).toHaveAttribute("aria-expanded", "false");
    await expect(list.queryByRole("listitem")).toBeNull();
    await userEvent.click(heading);
    await expect(list.getAllByRole("listitem")).toHaveLength(4);
  },
};

/**
 * Above the message box, the steps take up at most 40% of the viewport height.
 * This list scrolls to show step 21 of 24.
 */
export const AboveTheBoxLong: StoryObj<typeof TodoList> = {
  render: () => (
    <div className="mx-auto max-w-[768px] p-5">
      <TodoList
        entries={listOf(
          Array.from({ length: 24 }, (_, place) => `Step ${place + 1} of the migration`),
          20,
        )}
        length="full"
        working
        indicator="morphing-mark"
        foldable
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const list = listIn(canvasElement);
    const steps = list.getByRole("group", { name: "Steps" });
    await expect(list.getAllByRole("listitem")).toHaveLength(24);
    await expect(steps.clientHeight).toBeLessThanOrEqual(Math.ceil(window.innerHeight * 0.4));
    await expect(steps.scrollHeight).toBeGreaterThan(steps.clientHeight);
    const current = list.getByText("Step 21 of the migration").closest("li");
    await expect(current).toHaveAttribute("aria-current", "step");
    const shown = steps.getBoundingClientRect();
    const at = current?.getBoundingClientRect();
    await expect(at && at.top >= shown.top && at.bottom <= shown.bottom).toBe(true);
  },
};

/** The one-line strip above the message box: the step the agent is on, and "2 of 4 done". */
export const Strip: StoryObj<typeof TodoStrip> = {
  render: () => (
    <div className="mx-auto max-w-[768px] p-5">
      <TodoStrip entries={short} indicator="morphing-mark" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const strip = within(within(canvasElement).getByRole("region", { name: "Current step" }));
    await expect(strip.getByText("Run the tests")).toBeVisible();
    await expect(strip.getByText("2 of 4 done")).toBeVisible();
  },
};
