import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { Slider } from "./slider";

const levels = ["Low", "Medium", "High", "Max"];

function SliderExample({
  start,
  disabled = false,
  onCommit,
}: {
  start: number;
  disabled?: boolean;
  onCommit(value: number): void;
}) {
  const [value, setValue] = useState(start);
  return (
    <div className="w-80">
      <Slider
        aria-label="Effort"
        disabled={disabled}
        max={levels.length - 1}
        value={value}
        valueText={(step) => levels[step] ?? ""}
        onValueChange={setValue}
        onValueCommitted={onCommit}
      />
    </div>
  );
}

const meta = {
  title: "UI/Slider",
  tags: ["autodocs"],
  component: SliderExample,
  args: { start: 1, onCommit: fn() },
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "A dot marks each step. Drag the thumb, press the track, or use the keyboard to choose a value. The track is taller on phones. Use `valueText` to tell screen readers how to announce each step.",
      },
    },
  },
} satisfies Meta<typeof SliderExample>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Arrow keys select the next or previous step. Home selects the first step and End selects the last. */
export const Keyboard: Story = {
  play: async ({ canvasElement, args }) => {
    const slider = await within(canvasElement).findByRole("slider", { name: "Effort" });
    await userEvent.tab();
    await expect(slider).toHaveFocus();
    await expect(slider).toHaveAttribute("aria-valuetext", "Medium");
    await userEvent.keyboard("{ArrowRight}");
    await expect(slider).toHaveAttribute("aria-valuetext", "High");
    await expect(args.onCommit).toHaveBeenLastCalledWith(2, expect.anything());
    await userEvent.keyboard("{End}");
    await expect(slider).toHaveAttribute("aria-valuetext", "Max");
    await userEvent.keyboard("{Home}");
    await expect(slider).toHaveAttribute("aria-valuetext", "Low");
  },
};

export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByRole("slider", { name: "Effort" }),
    ).toBeDisabled();
  },
};
