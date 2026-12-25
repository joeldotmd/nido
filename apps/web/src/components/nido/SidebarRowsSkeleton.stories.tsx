import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { SidebarRowsSkeleton } from "./SidebarRowsSkeleton";

const meta = {
  title: "Nido/SidebarRowsSkeleton",
  tags: ["autodocs"],
  component: SidebarRowsSkeleton,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Sidebar rows of icon and name, built from the shared Skeleton, in place of a folder listing that is still loading. `label` names the region, which carries aria-busy.",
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
