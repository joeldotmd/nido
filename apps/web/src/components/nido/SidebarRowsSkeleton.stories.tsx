import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { ITEM_ROWS, SidebarRowsSkeleton, TITLE_ROWS, TREE_ROWS } from "./SidebarRowsSkeleton";

const meta = {
  title: "Nido/SidebarRowsSkeleton",
  tags: ["autodocs"],
  component: SidebarRowsSkeleton,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "While the list loads, `SidebarEntry` keeps the arrows and selection highlight in place. Gray placeholders stand in for icons and names. The `label` prop names the status region marked `aria-busy`.",
      },
    },
  },
  args: { label: "Loading folder" },
  decorators: [
    (Story) => (
      <div className="bg-sidebar w-64 p-2">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SidebarRowsSkeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Loading: Story = {
  play: async ({ canvasElement }) => {
    const region = within(canvasElement).getByLabelText("Loading folder");
    await expect(region).toHaveAttribute("aria-busy", "true");
  },
};

/** On reload, the tree keeps its indentation, arrow directions, and selection highlight. */
export const Remembered: Story = {
  args: {
    rows: [
      { depth: 0, arrow: "open", icon: true, length: 12 },
      { depth: 1, arrow: "closed", icon: true, length: 16 },
      { depth: 1, arrow: null, icon: true, length: 20 },
      { depth: 0, arrow: "closed", icon: true, length: 8 },
    ],
    active: 2,
  },
  play: async ({ canvasElement }) => {
    const rows = canvasElement.querySelectorAll("[data-nido-part=sidebar-row]");
    await expect(rows).toHaveLength(4);
    await expect(canvasElement.querySelectorAll("[data-entry-arrow]")).toHaveLength(3);
    await expect(rows[2]).toHaveClass("bg-selection");
    // Not usable yet, and unknown to screen readers.
    await expect(within(canvasElement).queryByRole("button")).not.toBeInTheDocument();
  },
};

/** Project rows have icons and no arrows. */
export const WithoutArrows: Story = { args: { label: "Loading projects", rows: ITEM_ROWS } };

/** Each search result has a second line for its folder. */
export const SearchResults: Story = {
  args: { label: "Searching", rows: ITEM_ROWS, second: true },
};

/** Each chat has a title on the left and a time on the right. */
export const Chats: Story = { args: { label: "Loading chats", rows: TITLE_ROWS, end: true } };

/** A single indented row appears while an expanded folder loads. */
export const InsideAFolder: Story = { args: { rows: [{ ...TREE_ROWS[0]!, depth: 2 }] } };
