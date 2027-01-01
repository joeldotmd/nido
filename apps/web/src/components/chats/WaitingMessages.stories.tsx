import { ChatView, WaitingMessages } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from "storybook/test";

const waiting = (place: number, text: string, cut = false) => ({
  key: `waiting-key-${place}`,
  turnId: `00000000-0000-7000-8000-0000000000e${place}`,
  text,
  cut,
});
const messages = [
  waiting(1, "Also check the open pull requests"),
  waiting(2, "Then draft the release notes"),
];

const copied = fn((_text: string) => undefined);

function fakeClipboard() {
  copied.mockClear();
  const value = {
    writeText: async (text: string) => copied(text),
    write: async ([item]: ClipboardItem[]) => {
      copied(await (await item!.getType("text/plain")).text());
    },
  };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value });
  return () => {
    Reflect.deleteProperty(navigator, "clipboard");
  };
}

const meta = {
  title: "Chats/WaitingMessages",
  tags: ["autodocs"],
  component: WaitingMessages,
  parameters: {
    docs: {
      description: {
        component:
          "Waiting messages appear below the current reply. Choose Undo to return a message to the message box or Send now to interrupt the reply and send that message next. Right-click a message, press and hold it, or focus it and press Shift+F10 to open its menu.",
      },
    },
  },
  beforeEach: fakeClipboard,
  args: { messages, onUndo: fn(), onSendNow: fn(), loadText: async () => "The whole text" },
  render: (args) => (
    <ChatView
      items={[{ id: "a:1", turnId: null, kind: "reply-text", text: "Two reviews are still open." }]}
      agentName={() => "Claude Agent"}
      end={<WaitingMessages {...args} />}
    />
  ),
} satisfies Meta<typeof WaitingMessages>;

export default meta;
type Story = StoryObj<typeof meta>;

const bubble = (canvas: HTMLElement, place = 0) =>
  within(canvas).getAllByRole("group", { name: /^Waiting message, / })[place]!;
/** Check that taps near all four corners of each 44px × 44px target reach the right link. */
const eachLinkHasRoom = async (canvas: HTMLElement) => {
  const links = within(canvas).getAllByRole("button", { name: /^(Undo|Send now)$/ });
  await expect(links).toHaveLength(4);
  for (const link of links) {
    const { left, right, top, bottom } = link.getBoundingClientRect();
    const half = Math.max((right - left) / 2, 22);
    const middle = (left + right) / 2;
    await expect(bottom + 24 - (top - 4)).toBeGreaterThanOrEqual(44);
    for (const x of [middle - half + 1, middle + half - 1]) {
      for (const y of [top - 3, bottom + 23]) {
        await expect(document.elementFromPoint(x, y)).toBe(link);
      }
    }
  }
};
const pick = async (name: string) => {
  await userEvent.click(await screen.findByRole("menuitem", { name }));
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
};

/** The agent answers the top waiting message first. */
export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    await expect(bubble(canvasElement)).toHaveTextContent(/pull requestsWaiting·Undo·Send now$/);
    const second = within(bubble(canvasElement, 1));
    await userEvent.click(second.getByRole("button", { name: "Send now" }));
    await expect(args.onSendNow).toHaveBeenCalledTimes(1);
    await expect(args.onSendNow).toHaveBeenCalledWith(messages[1]);
    await expect(args.onUndo).not.toHaveBeenCalled();
    await userEvent.click(second.getByRole("button", { name: "Undo" }));
    await expect(args.onUndo).toHaveBeenCalledTimes(1);
    await expect(args.onUndo).toHaveBeenCalledWith(messages[1]);
    await eachLinkHasRoom(canvasElement);
  },
};

/** Tab to the waiting message. The focus ring fits the picture and the text below it. */
export const WithAFile: Story = {
  args: {
    messages: [
      {
        ...waiting(1, ""),
        files: [{ name: "tall.png", kind: "png", dimensions: { width: 900, height: 1600 } }],
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const message = within(canvasElement).getByRole("group", { name: /^Waiting message/ });
    const file = within(message).getByRole("group", { name: /^tall\.png/ });
    await expect(file.getBoundingClientRect().right).toBeCloseTo(
      message.getBoundingClientRect().right,
      0,
    );
    await expect(message.getBoundingClientRect().width).toBeLessThan(300);
  },
};

/** On phones, a clock, Waiting, Undo, and Send now appear below each bubble. */
export const OnPhone: Story = {
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => eachLinkHasRoom(canvasElement),
};

/** Press Tab to move from the message to Undo, then to Send now. */
export const LinksByKeyboard: Story = {
  play: async ({ canvasElement, args }) => {
    const message = within(bubble(canvasElement));
    while (document.activeElement !== bubble(canvasElement)) await userEvent.tab();
    const undo = message.getByRole("button", { name: "Undo" });
    const look = () => [
      getComputedStyle(undo).textDecorationLine,
      getComputedStyle(undo).boxShadow,
    ];
    const [line, ring] = look();
    await expect(line).toBe("none");
    await userEvent.tab();
    await expect(undo).toHaveFocus();
    await expect(look()[1]).not.toBe(ring);
    await userEvent.keyboard("{Enter}");
    await expect(args.onUndo).toHaveBeenCalledWith(messages[0]);
    await userEvent.tab();
    await expect(message.getByRole("button", { name: "Send now" })).toHaveFocus();
  },
};

/** Undo stays dimmed and disabled until the server responds. */
export const UndoPending: Story = {
  args: { undos: new Map([[messages[0]!.key, { failure: null }]]) },
  play: async ({ canvasElement, args }) => {
    const undo = within(bubble(canvasElement)).getByRole("button", { name: "Undo" });
    await expect(undo).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(undo);
    await expect(args.onUndo).not.toHaveBeenCalled();
  },
};

/** The second message will go out when the connection returns. */
export const NoConnection: Story = {
  args: { unsent: new Set([messages[1]!.key]) },
  play: async ({ canvasElement }) => {
    await expect(bubble(canvasElement)).toHaveTextContent(/requestsWaiting·Undo·Send now$/);
    await expect(bubble(canvasElement, 1)).toHaveTextContent(
      /Waiting to send: no connection·Undo$/,
    );
    await expect(within(canvasElement).getAllByRole("button", { name: "Send now" })).toHaveLength(
      1,
    );
  },
};

/** After reconnecting, the second bubble shows only why the server refused the message. */
export const Refused: Story = {
  args: {
    unsent: new Set([messages[1]!.key]),
    undos: new Map([[messages[1]!.key, { failure: "Chat not found." }]]),
  },
  play: async ({ canvasElement }) => {
    await expect(bubble(canvasElement, 1)).toHaveTextContent(/notesChat not found\.$/);
  },
};

/** Right-click the second message and choose Undo send to take it back. */
export const UndoSend: Story = {
  play: async ({ canvasElement, args }) => {
    fireEvent.contextMenu(bubble(canvasElement, 1));
    const rows = await screen.findAllByRole("menuitem");
    await expect(rows.map((row) => row.textContent)).toEqual([
      "Undo send",
      "Copy message",
      "Select text",
    ]);
    await pick("Undo send");
    await expect(args.onUndo).toHaveBeenCalledWith(messages[1]);
  },
};

/** Only the first message shows a connection error. You can try Undo send again. */
export const UndoNotSent: Story = {
  args: {
    undos: new Map([[messages[0]!.key, { failure: "Unable to connect to the server." }]]),
  },
  play: async ({ canvasElement }) => {
    await expect(within(bubble(canvasElement)).getByRole("alert").textContent).toBe(
      "Unable to connect to the server.",
    );
    await expect(within(bubble(canvasElement, 1)).queryByRole("alert")).toBeNull();
  },
};

/** Tab to a message and open its menu. Select text leaves out the Waiting label. */
export const SelectTextByKeyboard: Story = {
  play: async ({ canvasElement }) => {
    const target = bubble(canvasElement);
    while (document.activeElement !== target) await userEvent.tab();
    // Simulate the context menu event that Shift+F10 or the Menu key triggers.
    fireEvent.contextMenu(target);
    await pick("Select text");
    await waitFor(() =>
      expect(document.getSelection()?.toString()).toBe("Also check the open pull requests"),
    );
    await expect(target).toHaveFocus();
  },
};

/** Press and hold a waiting message on a phone to open its menu. */
export const PressAndHold: Story = {
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const target = bubble(canvasElement);
    const { x, y } = target.getBoundingClientRect();
    target.dispatchEvent(
      new PointerEvent("pointerdown", {
        pointerType: "touch",
        bubbles: true,
        clientX: x + 20,
        clientY: y + 20,
      }),
    );
    const row = await screen.findByRole("menuitem", { name: "Undo send" }, { timeout: 3000 });
    // The menu fades in.
    await waitFor(() => expect(row).toBeVisible());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  },
};

/** The preview ends in "…". Copy message copies the full text. */
export const LongMessage: Story = {
  args: { messages: [waiting(1, "Check the open pull requests. ".repeat(6).trim(), true)] },
  play: async ({ canvasElement }) => {
    await expect(bubble(canvasElement)).toHaveTextContent(/requests\.…/);
    fireEvent.contextMenu(bubble(canvasElement));
    await pick("Copy message");
    await waitFor(() => expect(copied).toHaveBeenCalledWith("The whole text"));
  },
};
