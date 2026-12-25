import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { withWorkspace } from "../../../.storybook/story-router";
import { NestPicker } from "./NestPicker";

const meta = {
  title: "Nido/NestPicker",
  tags: ["autodocs"],
  component: NestPicker,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "The open Nest's icon and name at the top of the sidebar. Its menu lists the Home's Nests, each opening that Nest; the open one is marked.",
      },
      story: { inline: false, height: "16rem" },
    },
  },
  decorators: [
    withWorkspace,
    (Story) => (
      <div className="bg-sidebar flex w-[248px] p-2">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof NestPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Open: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Choose Nest, Personal open" }),
    );
    const current = await within(document.body).findByRole("menuitem", { name: "Personal" });
    await expect(current).toHaveAttribute("aria-current", "page");
  },
};
