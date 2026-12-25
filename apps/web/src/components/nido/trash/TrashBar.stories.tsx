import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { TrashBar, TrashBarDelete, TrashBarRestore } from "./TrashBar";

const meta = {
  title: "Nido/TrashBar",
  component: TrashBar,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The red bar under a trashed item's Page bar: its line, Restore and Delete, centered as one group. A Page deleted outside Nido has Restore only. Where the group doesn't fit on one row, the line and the button take a row each, at any width. Its colors are the error status's; a hovered or pressed button takes a tint of the text color, `STATUS_BUTTON_TINT`.",
      },
    },
  },
  args: {
    line: "This item is in the trash.",
    children: (
      <>
        <TrashBarRestore onRestore={() => undefined} />
        <TrashBarDelete onDelete={() => undefined} />
      </>
    ),
  },
} satisfies Meta<typeof TrashBar>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };

/** The line and the buttons sit on one row. */
export const OneRow: Story = {
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole("status", { name: "Trash" });
    const line = within(bar).getByText("This item is in the trash.");
    const button = within(bar).getByRole("button", { name: "Restore" });
    await expect(button.getBoundingClientRect().top).toBeLessThan(
      line.getBoundingClientRect().bottom,
    );
  },
};
export const OneRowDark: Story = { ...OneRow, ...dark };

/** Too narrow for one row: the line, then the buttons, both centered. */
export const TwoRows: Story = {
  decorators: [
    (Story) => (
      <div style={{ width: 280 }}>
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole("status", { name: "Trash" });
    const line = within(bar).getByText("This item is in the trash.");
    const button = within(bar).getByRole("button", { name: "Restore" });
    await expect(button.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      line.getBoundingClientRect().bottom,
    );
  },
};
export const TwoRowsDark: Story = { ...TwoRows, ...dark };

/** While a restore runs, its buttons wait. */
export const Restoring: Story = {
  args: {
    children: (
      <>
        <TrashBarRestore disabled onRestore={() => undefined} />
        <TrashBarDelete disabled onDelete={() => undefined} />
      </>
    ),
  },
};

/** A Page deleted outside Nido: Restore only. */
export const RestoreOnly: Story = {
  args: {
    line: "This item was deleted.",
    children: <TrashBarRestore onRestore={() => undefined} />,
  },
};
