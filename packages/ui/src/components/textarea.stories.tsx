import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { Textarea } from "./textarea";

const meta = {
  title: "UI/Textarea",
  tags: ["autodocs"],
  component: Textarea,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Multiline form field for longer editable text. Unlike ordinary single-line pill inputs, it uses its own smaller multiline corner so wrapped paragraphs retain usable space. Shares the UI typography and focus-ring tokens.",
      },
    },
  },
  args: { placeholder: "Write a description..." },
  decorators: [
    (Story) => (
      <div className="w-[420px]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Textarea>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const textarea = within(canvasElement).getByPlaceholderText("Write a description...");
    await expect(getComputedStyle(textarea).borderRadius).toBe("18px");
  },
};
export const Disabled: Story = { args: { disabled: true, defaultValue: "Disabled text" } };
export const Invalid: Story = { args: { "aria-invalid": true, defaultValue: "Invalid text" } };

export const LongContent: Story = {
  args: {
    defaultValue:
      "Nido brings files, Pages and Projects into the same workspace.\n\nThis description spans multiple paragraphs.",
  },
};

export const Focused: Story = {
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByPlaceholderText("Write a description...");
    await userEvent.click(field);
    await expect(field).toHaveFocus();
  },
};
