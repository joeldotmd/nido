import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fireEvent, fn, userEvent, within } from "storybook/test";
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
          "A dot marks each step. Drag the thumb, press the track, or use the keyboard to choose a value. On a touch screen, a swipe up or down that starts on the slider scrolls the page. The track is taller on phones. Use `valueText` to tell screen readers how to announce each step.",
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

/** On a touch screen, a swipe up or down scrolls the page. Only a tap or a sideways drag changes the value. */
export const Touch: Story = {
  play: async ({ canvasElement, args }) => {
    const slider = await within(canvasElement).findByRole("slider", { name: "Effort" });
    const control = canvasElement.querySelector("[data-slot=slider] > div")!;
    await expect(getComputedStyle(control).touchAction).toBe("pan-y");
    const { left, right, top } = control.getBoundingClientRect();
    const touch = (type: string, clientX: number, clientY = top + 4) =>
      fireEvent(
        control,
        new PointerEvent(type, {
          bubbles: true,
          buttons: type === "pointerup" ? 0 : 1,
          clientX,
          clientY,
          pointerId: 1,
          pointerType: "touch",
        }),
      );
    await touch("pointerdown", right - 4);
    await touch("pointermove", right - 6, top + 30);
    // A swipe that started upright stays a scroll.
    await touch("pointermove", left + 4, top + 60);
    await touch("pointerup", left + 4, top + 60);
    await expect(slider).toHaveAttribute("aria-valuetext", "Medium");
    await expect(args.onCommit).not.toHaveBeenCalled();

    await touch("pointerdown", right - 4);
    await touch("pointerup", right - 4);
    await expect(slider).toHaveAttribute("aria-valuetext", "Max");
    await expect(args.onCommit).toHaveBeenCalledTimes(1);

    await touch("pointerdown", right - 4);
    await touch("pointermove", right - 20);
    await touch("pointermove", left + 4);
    await expect(slider).toHaveAttribute("aria-valuetext", "Low");
    await expect(args.onCommit).toHaveBeenCalledTimes(1);
    await touch("pointerup", left + 4);
    await expect(args.onCommit).toHaveBeenCalledTimes(2);
    await expect(args.onCommit).toHaveBeenLastCalledWith(0, expect.anything());

    // A slanted swipe can start sideways before the browser scrolls and cancels the pointer.
    await touch("pointerdown", left + 4);
    await touch("pointermove", right - 20);
    await touch("pointermove", right - 4);
    await expect(slider).toHaveAttribute("aria-valuetext", "Max");
    await touch("pointercancel", right - 4, top + 30);
    await expect(slider).toHaveAttribute("aria-valuetext", "Low");
    await expect(args.onCommit).toHaveBeenLastCalledWith(0, expect.anything());

    // Screen readers set the input's value directly, also right after a swipe or a tap.
    await fireEvent.change(slider, { target: { value: "2" } });
    await expect(slider).toHaveAttribute("aria-valuetext", "High");
    await expect(args.onCommit).toHaveBeenLastCalledWith(2, expect.anything());
    await touch("pointerdown", right - 4);
    await touch("pointerup", right - 4);
    await fireEvent.change(slider, { target: { value: "1" } });
    await expect(slider).toHaveAttribute("aria-valuetext", "Medium");
    await expect(args.onCommit).toHaveBeenLastCalledWith(1, expect.anything());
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
