import { ReplyText, TurnFooter } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";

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
          "The Copy icon below a finished reply copies its Markdown, including notes and code blocks but excluding steps. Copy stays hidden while the turn runs or waits, or if the reply has no text.",
      },
    },
  },
  beforeEach: fakeClipboard,
  args: { text, status: "finished" },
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
 * Only the end of the reply is visible. This story supplies `loadText` so Copy can fetch
 * the whole reply. In a chat, Copy stays hidden when the start is missing.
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
