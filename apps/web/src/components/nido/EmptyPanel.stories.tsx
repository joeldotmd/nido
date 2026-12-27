import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { EmptyPanel } from "./EmptyPanel";

const meta = {
  title: "Nido/EmptyPanel",
  tags: ["autodocs"],
  component: EmptyPanel,
  render: (args) => (
    <div className="bg-canvas flex h-96 w-80 border">
      <EmptyPanel {...args} />
    </div>
  ),
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "An empty panel explains how to move a view here. On phones, “Restore default views” resets both panels.",
      },
    },
  },
} satisfies Meta<typeof EmptyPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("heading", { name: "This panel is empty" })).toBeVisible();
    await expect(canvas.getByText(/^To bring a view here/)).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

/** Phones show a restore button because the menu has no “Move to…” option. */
export const Phone: Story = {
  globals: { viewport: { value: "phone" } },
  args: { onRestore: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByText(/^To bring a view here/)).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Restore default views" }));
    await expect(args.onRestore).toHaveBeenCalled();
  },
};
