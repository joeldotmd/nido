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
          "Waiting messages appear below the current reply. Right-click a message, press and hold it, or focus it and press Shift+F10 to open its menu.",
      },
    },
  },
  beforeEach: fakeClipboard,
  args: { messages, onUndo: fn(), loadText: async () => "The whole text" },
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
const pick = async (name: string) => {
  await userEvent.click(await screen.findByRole("menuitem", { name }));
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
};

/** The agent answers the top waiting message first. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    await expect(bubble(canvasElement)).toHaveTextContent("Also check the open pull requests");
    await expect(within(canvasElement).getAllByText("Waiting")).toHaveLength(2);
  },
};

/** On a phone, each bubble has its own clock and Waiting label. */
export const OnPhone: Story = { globals: { viewport: { value: "phone" } } };

/** The second message will go out when the connection returns. */
export const NoConnection: Story = {
  args: { unsent: new Set([messages[1]!.key]) },
  play: async ({ canvasElement }) => {
    await expect(bubble(canvasElement)).toHaveTextContent(/requestsWaiting$/);
    await expect(bubble(canvasElement, 1)).toHaveTextContent(/Waiting to send: no connection$/);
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
