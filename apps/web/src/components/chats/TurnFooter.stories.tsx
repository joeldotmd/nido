import { ReplyText, TurnFooter } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from "storybook/test";

const text = `Three things stood out this week:

- The upload fix is **merged**
- Search works on the phone

\`\`\`ts
const open = reviews.filter((review) => !review.done);
\`\`\``;

const writeText = fn((_text: string) => Promise.resolve());
const write = fn(async (items: ClipboardItem[]) => {
  await Promise.all(items.map((item) => item.getType("text/plain")));
});

function fakeClipboard() {
  writeText.mockClear();
  write.mockClear();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText, write },
  });
  return () => {
    Reflect.deleteProperty(navigator, "clipboard");
  };
}

const meta = {
  title: "Chats/TurnFooter",
  tags: ["autodocs"],
  component: TurnFooter,
  parameters: {
    docs: {
      description: {
        component:
          "The footer stays hidden while the agent works or waits. If a reply ends early, the footer explains why. Only the last reply can offer Retry. If the request fails, the reason appears below Retry. Copy includes notes and code blocks in the reply’s Markdown and leaves out steps. If there’s no text or clipboard access, Copy stays hidden.",
      },
    },
  },
  beforeEach: fakeClipboard,
  args: { text, status: "finished", stopReason: "end_turn", agentName: "Claude Agent" },
  render: (args) => (
    <div className="mx-auto flex w-full max-w-[768px] flex-col gap-6 px-5 pt-6 pb-16 max-sm:px-4">
      <ReplyText text={args.text ?? "…and the tests pass."} streaming={args.status === "running"} />
      <TurnFooter {...args} />
    </div>
  ),
} satisfies Meta<typeof TurnFooter>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Hover over the icon to see the button’s accessible name, “Copy”. */
export const Copy: Story = {
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button", { name: "Copy" });
    await userEvent.hover(button);
    await expect(await screen.findByRole("tooltip")).toHaveTextContent("Copy");
  },
};

/** A check mark and “Copied” appear for 2s. A status region announces “Copied” to screen readers. */
export const Copied: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.hover(canvas.getByRole("button", { name: "Copy" }));
    await userEvent.click(canvas.getByRole("button", { name: "Copy" }));
    await expect(writeText).toHaveBeenCalledWith(text);
    await expect(await canvas.findByRole("button", { name: "Copied" })).toBeVisible();
    await expect(await screen.findByRole("tooltip")).toHaveTextContent("Copied");
    await expect(canvas.getByRole("status")).toHaveTextContent("Copied");
    await waitFor(() => expect(canvas.getByRole("button", { name: "Copy" })).toBeVisible(), {
      timeout: 4000,
    });
  },
};

/** If the start of the reply doesn't load, the Copy button says “Copy failed” for 2s. */
export const CopyFailed: Story = {
  args: { text: null, loadText: () => Promise.reject(new Error("Not loaded")) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Copy" }));
    await expect(await canvas.findByRole("button", { name: "Copy failed" })).toBeVisible();
    await expect(await screen.findByRole("tooltip")).toHaveTextContent("Copy failed");
    // When loading fails, the chat can scroll and move Copy away from the pointer.
    fireEvent.scroll(document);
    await userEvent.unhover(canvas.getByRole("button", { name: "Copy failed" }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect(screen.getByRole("tooltip")).toHaveTextContent("Copy failed");
    await expect(canvas.getByRole("status")).toHaveTextContent("Copy failed");
    await waitFor(() => expect(canvas.getByRole("button", { name: "Copy" })).toBeVisible(), {
      timeout: 4000,
    });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  },
};

/** Tab to Copy and press Enter. Focus stays on the button as its name changes. */
export const WithKeyboard: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole("button", { name: "Copy" });
    while (document.activeElement !== button) await userEvent.tab();
    await expect(await screen.findByRole("tooltip")).toHaveTextContent("Copy");
    await userEvent.keyboard("{Enter}");
    await expect(writeText).toHaveBeenCalledWith(text);
    await expect(await canvas.findByRole("button", { name: "Copied" })).toHaveFocus();
    await expect(screen.getByRole("tooltip")).toHaveTextContent("Copied");
  },
};

/**
 * Only the end of the reply is loaded. Copy fetches the rest and copies the whole reply.
 */
export const StartNotLoaded: Story = {
  args: { text: null, loadText: () => Promise.resolve(text) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Copy" }));
    await expect(await canvas.findByRole("button", { name: "Copied" })).toBeVisible();
    const [item] = write.mock.lastCall?.[0] ?? [];
    await expect(await (await item?.getType("text/plain"))?.text()).toBe(text);
  },
};

/** The reply can already have text while the agent is still writing it. Copy stays hidden. */
export const StillRunning: Story = {
  args: { status: "running" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("button", { name: "Copy" })).toBeNull();
  },
};

/** Copy is hidden when the browser withholds clipboard access on an insecure origin. */
export const WithoutClipboard: Story = {
  beforeEach: () => {
    // Removing the mock exposes the inherited clipboard getter. Remove it for this
    // story and restore it afterward so other stories can use the clipboard.
    const prototype = Object.getOwnPropertyDescriptor(Navigator.prototype, "clipboard");
    Reflect.deleteProperty(navigator, "clipboard");
    Reflect.deleteProperty(Navigator.prototype, "clipboard");
    return () => {
      if (prototype) Object.defineProperty(Navigator.prototype, "clipboard", prototype);
    };
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("button", { name: "Copy" })).toBeNull();
    await expect(canvasElement.querySelector(".-mt-4")).toBeNull();
  },
};

const cut = "The first two notes are about the upload fix. The third";

const showsLine =
  (line: string): Story["play"] =>
  async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(line)).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Copy" })).toBeVisible();
  };

/** After you stop a reply, you can still copy the text that arrived. */
export const Stopped: Story = {
  args: { text: cut, status: "stopped", stopReason: "cancelled" },
  play: showsLine("Stopped"),
};

/** The agent’s program crashed or closed mid-reply. */
export const Interrupted: Story = {
  args: { text: cut, status: "interrupted", stopReason: null, interruption: "agent-stopped" },
  play: showsLine("Claude Agent stopped unexpectedly."),
};

/** Chats or the server restarted mid-reply. */
export const ServerRestarted: Story = {
  args: { ...Interrupted.args, interruption: "server-restarted" },
  play: showsLine("The server restarted."),
};

/** Replies saved by older versions don’t say what cut them off. */
export const UnknownInterruption: Story = {
  args: { ...Interrupted.args, interruption: undefined },
  play: showsLine("Reply interrupted."),
};

/** The agent reached its output limit. The footer suggests asking it to continue. */
export const OutputLimit: Story = {
  args: { text: cut, status: "finished", stopReason: "max_tokens" },
  play: showsLine("Output limit reached. Try asking Claude Agent to continue."),
};

const onRetry = fn(() => Promise.resolve());

/** Tab to Retry and press Enter to resend the message. Tab again to reach Copy. */
export const Retry: Story = {
  args: { ...Interrupted.args, onRetry },
  play: async ({ canvasElement }) => {
    onRetry.mockClear();
    const retry = within(canvasElement).getByRole("button", { name: "Retry" });
    while (document.activeElement !== retry) await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(onRetry).toHaveBeenCalledTimes(1);
    // Retry keeps focus while disabled. Pressing Enter again doesn't send another request.
    await expect(retry).toHaveAttribute("aria-disabled", "true");
    await expect(retry).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(onRetry).toHaveBeenCalledTimes(1);
    await userEvent.tab();
    await expect(within(canvasElement).getByRole("button", { name: "Copy" })).toHaveFocus();
  },
};

/** When Retry disappears, focus moves to Copy without scrolling the chat. */
export const RetryTaken: Story = {
  args: { ...Interrupted.args },
  render: (args) => {
    const [last, setLast] = useState(true);
    return (
      <>
        <div data-testid="chat" className="h-40 overflow-y-auto">
          <div className="h-96" />
          <TurnFooter {...args} onRetry={last ? () => Promise.resolve() : undefined} />
        </div>
        <button type="button" className="sr-only" onClick={() => setLast(false)}>
          Show new reply
        </button>
      </>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    canvas.getByRole("button", { name: "Retry" }).focus();
    await userEvent.keyboard("{Enter}");
    // Scroll up while the agent starts. By default, the browser scrolls Copy into view when it gets focus.
    const chat = canvas.getByTestId("chat");
    chat.scrollTop = 0;
    fireEvent.click(canvas.getByRole("button", { name: "Show new reply" }));
    await expect(canvas.queryByRole("button", { name: "Retry" })).toBeNull();
    await expect(canvas.getByRole("button", { name: "Copy" })).toHaveFocus();
    await expect(chat.scrollTop).toBe(0);
  },
};

/** On a phone, Retry and Copy appear side by side below the interruption message. */
export const RetryOnPhone: Story = { ...Retry, globals: { viewport: { value: "phone" } } };

/** Chats couldn’t reach the server. Press Retry again to clear the error and resend the request. */
export const RetryNotSent: Story = {
  args: {
    ...Interrupted.args,
    onRetry: fn(() => Promise.reject(new Error("Unable to connect to the server."))),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
    const alert = await canvas.findByRole("alert");
    await expect(alert.textContent).toBe("Unable to connect to the server.");
    await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
    await expect(args.onRetry).toHaveBeenCalledTimes(2);
  },
};

/** The agent refused the request before sending any text. You can retry it, but there’s nothing to copy. */
export const RetryWithoutCopy: Story = {
  args: { text: "", status: "refused", stopReason: "refusal", onRetry },
  play: async ({ canvasElement }) => {
    const buttons = within(canvasElement).getAllByRole("button");
    await expect(buttons).toHaveLength(1);
    await expect(buttons[0]).toHaveAccessibleName("Retry");
  },
};

/** The agent refused the request before sending any text, so there’s nothing to copy. */
export const Refused: Story = {
  args: { text: "", status: "refused", stopReason: "refusal" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Request refused. Try again.")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Copy" })).toBeNull();
  },
};

/** On a phone, a long agent name wraps beside the icon and Copy stays below it. */
export const InterruptedOnPhone: Story = {
  args: { ...Interrupted.args, agentName: "Claude Agent with a long name from its registry" },
  play: showsLine("Claude Agent with a long name from its registry stopped unexpectedly."),
  globals: { viewport: { value: "phone" } },
};
