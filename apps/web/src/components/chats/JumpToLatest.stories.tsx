import { JumpToLatest } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

const meta = {
  title: "Chats/JumpToLatest",
  tags: ["autodocs"],
  component: JumpToLatest,
  parameters: {
    docs: {
      description: {
        component:
          'Scroll up in a chat to see a button that takes you back to the latest message. While the agent works, the button shows its activity and elapsed time. Otherwise it reads "Latest message". Screen readers announce the activity followed by "Latest message" without reading out the timer.',
      },
    },
  },
  args: { status: null, indicator: "morphing-mark", onJump: fn() },
} satisfies Meta<typeof JumpToLatest>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The page uses the click type to decide whether to focus the message box. */
export const Idle: Story = {
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole("button", { name: "Latest message" });
    await userEvent.click(button);
    await expect(args.onJump).toHaveBeenLastCalledWith({ byKeyboard: false });
    await userEvent.keyboard("{Enter}");
    await expect(args.onJump).toHaveBeenLastCalledWith({ byKeyboard: true });
  },
};

/** The activity stays visible even when the status line has scrolled out of view. */
export const Working: Story = {
  args: { status: { words: "Running tests", since: ago(12) } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "Running tests Latest message" }),
    ).toBeVisible();
    await expect(canvas.getByText(/^(1[2-9]|[2-5]\d)s$/)).toBeVisible();
  },
};

/** The button shows “Reconnecting…” without a timer. */
export const Reconnecting: Story = {
  args: { status: { words: "Reconnecting…", since: null } },
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button", {
      name: "Reconnecting… Latest message",
    });
    await expect(button).not.toHaveTextContent("·");
  },
};

/** On a phone, long activity text leaves room for the timer and arrow. */
export const LongStatus: Story = {
  args: {
    status: { words: "Running a script with a very long name that has to be cut", since: ago(75) },
  },
  globals: { viewport: { value: "phone" } },
};
