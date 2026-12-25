import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { BoxSkeleton, TextSkeleton } from "./TextSkeleton";

const meta = {
  title: "Nido/TextSkeleton",
  tags: ["autodocs"],
  component: TextSkeleton,
  parameters: {
    docs: {
      description: {
        component:
          "In place of text that is still loading: `length` characters of the text around it, in its font, size and line height, so it's as wide and wraps as the text will. One run for a name; `prose` breaks it into words. Hidden from screen readers and find in page. `BoxSkeleton` stands in for a box, such as an icon, sized by its classes.",
      },
    },
  },
  args: { length: 16 },
  decorators: [
    (Story) => (
      <div className="bg-canvas max-w-xl p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TextSkeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Hidden from screen readers, with no text of its own. */
export const Name: Story = {
  play: async ({ canvasElement }) => {
    const placeholder = canvasElement.querySelector('[data-slot="text-skeleton"]');
    await expect(placeholder).toHaveAttribute("aria-hidden", "true");
    await expect(canvasElement).toHaveTextContent("");
  },
};

/** The same length, next to the text it stands for, in each place it's used. */
export const Lengths: Story = {
  render: () => (
    <div className="space-y-4">
      {[4, 8, 16, 32].map((length) => (
        <p key={length} className="text-ui-base">
          <TextSkeleton length={length} />
        </p>
      ))}
      <p className="text-ui-base">sample-notes.txt</p>
      <div className="nido-page-title">
        <TextSkeleton length={8} />
      </div>
      <h1 className="nido-page-title">samples</h1>
    </div>
  ),
};

/** Prose wraps between words, with a band on each line. */
export const Wrapping: Story = {
  args: { length: 240, prose: true },
  decorators: [
    (Story) => (
      <div className="nido-markdown max-w-xs">
        <p>
          <Story />
        </p>
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const placeholder = canvasElement.querySelector('[data-slot="text-skeleton"]')!;
    await expect(placeholder.getClientRects().length).toBeGreaterThan(1);
  },
};

export const Box: Story = {
  render: () => (
    <div className="text-ui-base flex items-center gap-2">
      <BoxSkeleton className="rounded-small size-[1.4em]" />
      <TextSkeleton length={12} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("img")).toBeNull();
  },
};
