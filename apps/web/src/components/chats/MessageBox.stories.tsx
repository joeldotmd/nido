import { MessageBox } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";

const meta = {
  title: "Chats/MessageBox",
  tags: ["autodocs"],
  component: MessageBox,
  parameters: {
    docs: {
      description: {
        component:
          'The box you write to the agent in, at the bottom of a chat, in the chat\'s 768px column (the whole width on a phone). A plain rounded field that grows with its text to about eight lines, then scrolls, with a round Send button inside on the right, filled like Stop and dimmed while the box is empty. Enter sends and Shift+Enter starts a new line. While the agent works, the button is Stop, whose tooltip names its shortcut (Ctrl+. or ⌘.); Enter still sends, and the server queues the message. A sent message leaves the box; one that fails stays, with "Unable to send" and the reason under the box until a send works. A new chat with no folder yet keeps Send off. On a phone, the keyboard opens over the page and the box sits right above it.',
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-[768px] px-5 py-6 max-sm:px-4">
        <Story />
      </div>
    ),
  ],
  args: {
    placeholder: "Message Fake agent",
    working: false,
    stopShortcut: "Ctrl+.",
    onSend: fn(async () => {}),
    onStop: fn(),
  },
} satisfies Meta<typeof MessageBox>;

export default meta;
type Story = StoryObj<typeof meta>;

const box = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole("textbox", { name: "Message Fake agent" });

/** Empty: Send is off until there's something to send, still a filled circle, dimmed. */
export const Empty: Story = {
  play: async ({ canvasElement }) => {
    await expect(box(canvasElement)).toHaveAttribute("placeholder", "Message Fake agent");
    const send = within(canvasElement).getByRole("button", { name: "Send" });
    await expect(send).toBeDisabled();
    // Off, it keeps the fill it has when on, dimmed, so it still reads as a button.
    const off = getComputedStyle(send).backgroundColor;
    await expect(getComputedStyle(send).opacity).toBe("0.5");
    await userEvent.type(box(canvasElement), "x");
    await waitFor(() => expect(send).toBeEnabled());
    await waitFor(() => expect(getComputedStyle(send).backgroundColor).toBe(off));
  },
};

/** Enter sends and empties the box; Shift+Enter starts a new line. */
export const Send: Story = {
  play: async ({ canvasElement, args }) => {
    const field = box(canvasElement);
    await userEvent.type(field, "First line{Shift>}{Enter}{/Shift}second line");
    await expect(field).toHaveValue("First line\nsecond line");
    await expect(args.onSend).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await expect(args.onSend).toHaveBeenCalledWith("First line\nsecond line");
    await waitFor(() => expect(field).toHaveValue(""));
  },
};

/** Long text grows the box to about eight lines, then it scrolls. */
export const LongText: Story = {
  play: async ({ canvasElement }) => {
    const field = box(canvasElement);
    await userEvent.click(field);
    await userEvent.paste(Array.from({ length: 14 }, (_, line) => `Line ${line + 1}`).join("\n"));
    await waitFor(() => expect(field.scrollHeight).toBeGreaterThan(field.clientHeight));
  },
};

/** While the agent works: Stop, a square, with its shortcut in the tooltip. */
export const Working: Story = {
  args: { working: true },
  play: async ({ canvasElement, args }) => {
    const stop = within(canvasElement).getByRole("button", { name: "Stop" });
    await userEvent.hover(stop);
    await expect(await screen.findByRole("tooltip")).toHaveTextContent("StopCtrl+.");
    await userEvent.click(stop);
    await expect(args.onStop).toHaveBeenCalledOnce();
  },
};

/** A send that fails keeps the text and says why, until a send works. */
export const Failed: Story = {
  args: {
    onSend: fn(async () => {
      throw new Error("Unable to connect to the server.");
    }),
  },
  play: async ({ canvasElement, args }) => {
    const field = box(canvasElement);
    await userEvent.type(field, "Hello{Enter}");
    await expect(await within(canvasElement).findByRole("alert")).toHaveTextContent(
      "Unable to send: Unable to connect to the server.",
    );
    await expect(field).toHaveValue("Hello");
    await expect(args.onSend).toHaveBeenCalledOnce();
  },
};

/** A new chat with no folder yet: Send stays off, and Enter doesn't send. */
export const CantSendYet: Story = {
  args: { canSend: false },
  play: async ({ canvasElement, args }) => {
    await userEvent.type(box(canvasElement), "Hello{Enter}");
    await expect(within(canvasElement).getByRole("button", { name: "Send" })).toBeDisabled();
    await expect(args.onSend).not.toHaveBeenCalled();
  },
};

/** A stand-in phone keyboard: `move` changes its height and says so, as Chromium does. */
class FakeKeyboard extends EventTarget {
  overlaysContent = false;
  height = 0;
  get boundingRect() {
    return { height: this.height };
  }
  move(height: number) {
    this.height = height;
    this.dispatchEvent(new Event("geometrychange"));
  }
}

/** The stand-in keyboard of the story running now. */
let phoneKeyboard = new FakeKeyboard();

/**
 * On a phone, the keyboard covers the page only while the box has focus, and the box moves up by
 * the height the keyboard reports, so the page isn't pushed up. The box goes back down when Back or
 * the hide key closes the keyboard, though it keeps focus, and when a tap outside closes it; the
 * overlay then ends once the keyboard is gone. A stand-in keyboard takes the real one's place here,
 * because Chromium takes `overlaysContent` only from the top frame and stories run in a frame.
 */
export const PhoneKeyboard: Story = {
  beforeEach: () => {
    const own = Object.getOwnPropertyDescriptor(navigator, "virtualKeyboard");
    phoneKeyboard = new FakeKeyboard();
    Object.defineProperty(navigator, "virtualKeyboard", {
      value: phoneKeyboard,
      configurable: true,
    });
    return () => {
      if (own) Object.defineProperty(navigator, "virtualKeyboard", own);
      else Reflect.deleteProperty(navigator, "virtualKeyboard");
    };
  },
  play: async ({ canvasElement }) => {
    const keyboard = phoneKeyboard;
    const field = box(canvasElement);
    // The box's own root, which sits above the keyboard.
    const root = field.parentElement?.parentElement;
    if (!root) throw new Error("The message box has no root");
    const lift = () => getComputedStyle(root).paddingBottom;
    await expect(keyboard.overlaysContent).toBe(false);

    await userEvent.click(field);
    await expect(keyboard.overlaysContent).toBe(true);
    keyboard.move(300);
    await waitFor(() => expect(lift()).toBe("300px"));

    // Back or the hide key: the box keeps focus and goes back down.
    keyboard.move(0);
    await waitFor(() => expect(lift()).toBe("0px"));
    await expect(document.activeElement).toBe(field);
    keyboard.move(300);
    await waitFor(() => expect(lift()).toBe("300px"));

    // A tap outside: down at once, and the overlay ends once the keyboard has closed.
    field.blur();
    await waitFor(() => expect(lift()).toBe("0px"));
    await expect(keyboard.overlaysContent).toBe(true);
    keyboard.move(0);
    await expect(keyboard.overlaysContent).toBe(false);
  },
};
