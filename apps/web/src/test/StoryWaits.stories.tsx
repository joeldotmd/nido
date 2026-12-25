import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, getConfig } from "storybook/test";

// Importing `story-waits` here would hide a missing import in `.storybook/preview.tsx`.
const meta = {
  title: "Storybook/Story Waits",
  render: () => <div />,
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const FourSecondWaits: Story = {
  play: async () => {
    await expect(getConfig().asyncUtilTimeout).toBe(4000);
  },
};
