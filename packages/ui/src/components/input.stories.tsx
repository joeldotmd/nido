import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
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
          "Give this single-line field a label or accessible name even when it has a placeholder. The caret and a stronger edge show focus. Invalid values keep the red edge.",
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
export const Invalid: Story = {
  args: { "aria-invalid": true, defaultValue: "Invalid value" },
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole("textbox");
    const red = getComputedStyle(input).borderTopColor;
    await userEvent.click(input);
    // Wait for the focus transition to finish before checking the error color.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(getComputedStyle(input).borderTopColor).toBe(red);
  },
};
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
    const edge = () => getComputedStyle(input).borderTopColor;
    const atRest = edge();
    await userEvent.click(input);
    await expect(input).toHaveFocus();
    await waitFor(() => expect(edge()).not.toBe(atRest));
    // The keyboard focus ring would add a 3px shadow.
    await expect(getComputedStyle(input).boxShadow).not.toContain("3px");
  },
};
