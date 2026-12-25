import { isTimelineWindow } from "@nido/chats/contract/guards";
import { PermissionCard } from "@nido/chats/screens";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import answers from "@/demo/chats-answers.json";

/** The request the demo chat left waiting, as its timeline route answered it. */
function waitingRequest() {
  const window = answers.chats["CONV-000000000000000000000005"].timeline;
  const request = isTimelineWindow(window) ? window.requests[0] : undefined;
  if (!request) throw new Error("The demo chat has no waiting request.");
  return request;
}

const meta = {
  title: "Chats/PermissionCard",
  tags: ["autodocs"],
  component: PermissionCard,
  parameters: {
    docs: {
      description: {
        component:
          'The agent\'s request, in a card above the message box, in the chat\'s 768px column (the whole width on a phone): a shield and "Permission request", the agent\'s title and its text, then "Allow once" and "Deny" side by side on the left, Deny outlined in the error color; on a phone the two share the width. While an answer is on its way both buttons are off; one that fails says why under them, and they work again. The request is the one the demo chat left waiting.',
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
  args: { request: waitingRequest(), onAnswer: fn(async () => {}) },
} satisfies Meta<typeof PermissionCard>;

export default meta;
type Story = StoryObj<typeof meta>;

const button = (canvasElement: HTMLElement, name: string) =>
  within(canvasElement).getByRole("button", { name });

/** The agent's title under the heading; Allow once sends "allow-once", and both turn off. */
export const AllowOnce: Story = {
  play: async ({ canvasElement, args }) => {
    const card = within(canvasElement).getByRole("region", { name: "Permission request" });
    await expect(within(card).getByText("Edit .env")).toBeVisible();
    await userEvent.click(button(canvasElement, "Allow once"));
    await expect(args.onAnswer).toHaveBeenCalledWith("allow-once");
    await expect(button(canvasElement, "Allow once")).toBeDisabled();
    await expect(button(canvasElement, "Deny")).toBeDisabled();
  },
};

/** Deny sends "deny". */
export const Deny: Story = {
  play: async ({ canvasElement, args }) => {
    await denyIsOutlinedInRed(canvasElement);
    await userEvent.click(button(canvasElement, "Deny"));
    await expect(args.onAnswer).toHaveBeenCalledWith("deny");
  },
};

/** An oklch() or oklab() color's lightness and chroma, rounded, to compare the two forms. */
const lightnessAndChroma = (color: string) => {
  const [l = 0, a = 0, b = 0] = (color.match(/[\d.-]+/g) ?? []).map(Number);
  const chroma = color.startsWith("oklab") ? Math.hypot(a, b) : a;
  return `${l.toFixed(3)} ${chroma.toFixed(3)}`;
};

/** Deny is outlined in the error color with no fill, the same in Dark as in Light. */
const denyIsOutlinedInRed = async (canvasElement: HTMLElement) => {
  const deny = getComputedStyle(button(canvasElement, "Deny"));
  await expect(deny.backgroundColor).toBe("rgba(0, 0, 0, 0)");
  // The outline is the words' color at less than full strength: the same lightness and chroma.
  await expect(lightnessAndChroma(deny.borderTopColor)).toBe(lightnessAndChroma(deny.color));
};

/** The card in Dark: Deny keeps its red outline and clear background. */
export const InDark: Story = {
  globals: { theme: "dark" },
  play: async ({ canvasElement }) => {
    await denyIsOutlinedInRed(canvasElement);
  },
};

/** A request with the agent's own text under its title. */
export const WithText: Story = {
  args: {
    request: {
      ...waitingRequest(),
      title: "Write ../notes.txt",
      text: "The file is outside the chat's folder.",
    },
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("The file is outside the chat's folder."),
    ).toBeVisible();
  },
};

/** An answer that fails says why, and the buttons work again. */
export const Failed: Story = {
  args: {
    onAnswer: fn(async () => {
      throw new Error("Unable to connect to the server.");
    }),
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(button(canvasElement, "Allow once"));
    await expect(await within(canvasElement).findByRole("alert")).toHaveTextContent(
      "Unable to send: Unable to connect to the server.",
    );
    await waitFor(() => expect(button(canvasElement, "Allow once")).toBeEnabled());
  },
};

/** On a phone, the two buttons share the width. */
export const OnPhone: Story = { globals: { viewport: { value: "phone" } } };
