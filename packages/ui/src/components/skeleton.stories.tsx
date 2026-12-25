import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { Skeleton } from "./skeleton";

const meta = {
  title: "UI/Skeleton",
  tags: ["autodocs"],
  component: Skeleton,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "The shape of something still loading, in place of loading text. Nido's color is a faint `muted-foreground`, so it reads on the canvas and in panels in both themes. The pulse stops under the shared reduced-motion policy. Give the region it fills the `status` role, `aria-busy` and a label; the shapes themselves say nothing.",
      },
    },
  },
} satisfies Meta<typeof Skeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <div
      className="flex w-72 items-center gap-3"
      role="status"
      aria-label="Sample item"
      aria-busy="true"
    >
      <Skeleton className="size-10 rounded-full" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-3 w-28" />
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const region = within(canvasElement).getByLabelText("Sample item");
    await expect(region).toHaveAttribute("aria-busy", "true");
    await expect(region).toHaveTextContent("");
  },
};

export const ReducedMotion: Story = {
  ...Default,
  globals: { motion: "reduced" },
};
