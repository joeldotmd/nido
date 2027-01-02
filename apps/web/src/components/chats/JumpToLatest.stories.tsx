import { JumpToLatest } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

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

/** Show both extremes a chat can put behind the button, black and white. */
const overBlackAndWhite: Story["decorators"] = (Story) => (
  <div className="flex justify-center bg-[linear-gradient(to_right,black_50%,white_50%)] p-8">
    <Story />
  </div>
);

/** Returns the computed color of a design token. */
function drawnColor(canvasElement: HTMLElement, token: string) {
  const sample = document.createElement("div");
  sample.style.backgroundColor = `var(${token})`;
  canvasElement.append(sample);
  const { backgroundColor } = getComputedStyle(sample);
  sample.remove();
  return backgroundColor;
}

/** The glass button blurs the chat behind the status and timer. */
export const Glass: Story = {
  args: { status: { words: "Running tests", since: ago(12) } },
  decorators: overBlackAndWhite,
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button");
    const { backdropFilter, backgroundColor, backgroundImage, color } = getComputedStyle(button);
    await expect(backdropFilter).toBe("blur(12px)");
    await expect(backgroundImage).toBe("none");
    // The button must use the same fill that surface-contrast.test.ts checks for text contrast.
    await expect(backgroundColor).toBe(drawnColor(canvasElement, "--glass-fill"));
    // The timer and arrow use the text color because gray is too faint on glass.
    const timer = within(button).getByText(/^\d+s$/);
    await expect(getComputedStyle(timer).color).toBe(color);
    await expect(getComputedStyle(button.querySelector("svg")!).color).toBe(color);
  },
};

/** With Surface style set to Inverted glass, the button is dark in the Light theme. */
export const InvertedGlass: Story = {
  ...Glass,
  globals: { surface: "inverted-glass" },
  play: async ({ canvasElement }) => {
    const { color, colorScheme } = getComputedStyle(within(canvasElement).getByRole("button"));
    await expect(colorScheme).toBe("dark");
    await expect(color).toBe("oklch(0.95514 0 0)");
  },
};

/** In the Dark theme, it's light. */
export const InvertedGlassDark: Story = {
  ...Glass,
  globals: { surface: "inverted-glass", theme: "dark" },
  play: async ({ canvasElement }) => {
    const { color, colorScheme } = getComputedStyle(within(canvasElement).getByRole("button"));
    await expect(colorScheme).toBe("light");
    await expect(color).toBe("oklch(0.28908 0 0)");
  },
};

/** With Surface style set to Solid, nothing shows through the button. */
export const Solid: Story = {
  ...Glass,
  globals: { surface: "solid" },
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button");
    await waitFor(() => expect(getComputedStyle(button).backdropFilter).toBe("blur(0px)"));
    await expect(getComputedStyle(button).backgroundColor).toBe(
      drawnColor(canvasElement, "--canvas"),
    );
  },
};
