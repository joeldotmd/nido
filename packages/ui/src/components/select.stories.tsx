import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "./select";

function SelectExample({
  disabled = false,
  initialValue = "contents",
}: {
  disabled?: boolean;
  initialValue?: string;
}) {
  return (
    <Select defaultValue={initialValue} disabled={disabled}>
      <SelectTrigger className="w-[220px]">
        <SelectValue placeholder="Choose a view" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>Viewer</SelectLabel>
          <SelectItem value="page">Page</SelectItem>
          <SelectItem value="contents">Contents</SelectItem>
          <SelectItem value="source">Source</SelectItem>
        </SelectGroup>
        <SelectSeparator />
        <SelectItem value="preview">Preview</SelectItem>
      </SelectContent>
    </Select>
  );
}

const meta = {
  title: "UI/Select",
  tags: ["autodocs"],
  component: SelectExample,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "Base UI single-choice select with selected value in the trigger and keyboard-accessible items in its popup. For workspace representation switching, use the dedicated Nido viewer control instead.",
      },
    },
  },
} satisfies Meta<typeof SelectExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("combobox");
    await expect(getComputedStyle(trigger).borderRadius).toBe("22px");
  },
};
export const Disabled: Story = { args: { disabled: true } };
export const SourceSelected: Story = { args: { initialValue: "source" } };
