import { StatusLine } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor, within } from "storybook/test";

/** Started `seconds` ago, so the timer shows about that many. */
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

const meta = {
  title: "Chats/StatusLine",
  tags: ["autodocs"],
  component: StatusLine,
  parameters: {
    docs: {
      description: {
        component:
          'While the agent works, a status line shows its activity and elapsed time, such as "Running tests · 12s". The timer uses timestamps from the chat. In Settings › Chats, choose Morphing mark or Dot. Both stay still with reduced motion. Screen readers announce status changes and completed replies without reading out the timer.',
      },
    },
  },
  args: {
    status: { words: "Running tests", since: ago(12) },
    replied: null,
    indicator: "morphing-mark",
  },
} satisfies Meta<typeof StatusLine>;

export default meta;
type Story = StoryObj<typeof meta>;

const mark = (canvasElement: HTMLElement) => {
  const shape = canvasElement.querySelector(".nido-status-mark, .nido-status-dot");
  if (!(shape instanceof HTMLElement)) throw new Error("The status line has no mark.");
  return shape;
};

/** The morphing mark, the default: it turns and changes shape while the agent works. */
export const MorphingMark: Story = {
  tags: ["motion"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Running tests", { selector: "span" })).toBeVisible();
    await expect(canvas.getByText(/^(1[2-9]|[2-5]\d)s$/)).toBeVisible();
    // The words reach a screen reader through the status region, without the timer.
    await expect(canvas.getByRole("status")).toHaveTextContent(/^Running tests$/);
    await expect(mark(canvasElement).getAnimations()).toHaveLength(2);
  },
};

/** Activity indicator at Dot: a dot whose ring grows and fades, once a pulse. */
export const Dot: Story = {
  args: { indicator: "dot" },
  tags: ["motion"],
  play: async ({ canvasElement }) => {
    const dot = mark(canvasElement);
    await expect(dot).toHaveClass("nido-status-dot");
    await expect(dot.getAnimations({ subtree: true })).toHaveLength(1);
  },
};

/** Reduced motion: the mark runs its animations once, at once, then holds still as a circle. */
export const MorphingMarkReducedMotion: Story = {
  globals: { motion: "reduced" },
  play: async ({ canvasElement }) => {
    const shape = mark(canvasElement);
    await waitFor(() => expect(shape.getAnimations()).toHaveLength(0));
    await expect(getComputedStyle(shape).transform).toBe("none");
  },
};

/** Reduced motion with the dot: its ring is gone, and the dot holds still. */
export const DotReducedMotion: Story = {
  args: { indicator: "dot" },
  globals: { motion: "reduced" },
  play: async ({ canvasElement }) => {
    const dot = mark(canvasElement);
    await waitFor(() => expect(dot.getAnimations({ subtree: true })).toHaveLength(0));
    await expect(getComputedStyle(dot, "::before").opacity).toBe("0");
  },
};

/** The agent is waiting for permission to continue. */
export const WaitingForPermission: Story = {
  args: { status: { words: "Waiting for permission", since: ago(75) } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(/^1m (1[5-9]|[2-5]\d)s$/)).toBeVisible();
  },
};

/** A long command is cut at the end of the line; the timer keeps its place. */
export const LongWordsOnPhone: Story = {
  args: {
    status: {
      words:
        'Running grep -rni "tax\\|vat" --include=*.ts . | grep -v node_modules; wc -l price.ts',
      since: ago(3),
    },
  },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const time = within(canvasElement).getByText(/^([3-9]|[1-5]\d)s$/);
    await expect(time).toBeVisible();
  },
};

/** When only live updates drop, the chat shows “Reconnecting…” without a timer. */
export const Reconnecting: Story = {
  args: { status: { words: "Reconnecting…", since: null } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const words = canvas.getByText("Reconnecting…", { selector: "span" });
    await expect(words).toBeVisible();
    await expect(words.parentElement).toHaveTextContent(/^Reconnecting…$/);
    await expect(canvas.getByRole("status")).toHaveTextContent(/^Reconnecting…$/);
  },
};

/** Not working: nothing shows, and the status region is empty. */
export const NotWorking: Story = {
  args: { status: null, replied: "Claude Code replied" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByText("Running tests")).toBeNull();
    await expect(canvas.getByRole("status")).toHaveTextContent("");
  },
};
