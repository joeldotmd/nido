import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { Input } from "./input";
import { Label } from "./label";

const meta = {
  title: "UI/Input",
  tags: ["autodocs"],
  component: Input,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Single-line form or search input. Provide a Label or accessible name; placeholder is not a label. Review disabled, invalid, focus and ordinary input states It's filled, with no edge until the system asks for more contrast.",
      },
    },
  },
  args: { placeholder: "Search workspace..." },
  decorators: [
    (Story) => (
      <div className="w-[320px]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Input>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByPlaceholderText("Search workspace...");
    await expect(getComputedStyle(input).borderRadius).toBe("22px");
  },
};
export const Disabled: Story = { args: { disabled: true, defaultValue: "Disabled value" } };
export const Invalid: Story = { args: { "aria-invalid": true, defaultValue: "Invalid value" } };
export const WithLabel: Story = {
  render: () => (
    <div className="space-y-2">
      <Label htmlFor="storybook-input">Name</Label>
      <Input id="storybook-input" placeholder="Workspace name" />
    </div>
  ),
};

export const Filled: Story = { args: { defaultValue: "Nido workspace" } };
export const Focused: Story = {
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByPlaceholderText("Search workspace...");
    await userEvent.click(input);
    await expect(input).toHaveFocus();
  },
};
