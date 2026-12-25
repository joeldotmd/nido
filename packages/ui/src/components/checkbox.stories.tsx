import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { Checkbox } from "./checkbox";
import { Label } from "./label";

function CheckboxExample({
  defaultChecked = false,
  disabled = false,
}: {
  defaultChecked?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox id="checkbox-example" defaultChecked={defaultChecked} disabled={disabled} />
      <Label htmlFor="checkbox-example" className="font-normal">
        Dimensions and size
      </Label>
    </div>
  );
}

const meta = {
  title: "UI/Checkbox",
  tags: ["autodocs"],
  component: CheckboxExample,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          'One item of a checklist (shadcn Checkbox, Base UI). It\'s a button with `role="checkbox"` and `aria-checked`; Space flips it. Name it with a `Label`. Unchecked is a softly filled square; checked fills with the primary color and shows the checkbox checkmark icon role. A disabled one is dimmed and keeps its state, as for a button that always shows.',
      },
    },
  },
} satisfies Meta<typeof CheckboxExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Unchecked: Story = {
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole("checkbox", { name: "Dimensions and size" });
    await expect(box).not.toBeChecked();
  },
};

export const Checked: Story = {
  args: { defaultChecked: true },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("checkbox", { name: "Dimensions and size" }),
    ).toBeChecked();
  },
};

/** Tab moves focus to the checkbox, with a visible ring; Space flips it. */
export const Keyboard: Story = {
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole("checkbox", { name: "Dimensions and size" });
    await userEvent.tab();
    await expect(box).toHaveFocus();
    await userEvent.keyboard(" ");
    await expect(box).toBeChecked();
  },
};

export const DisabledChecked: Story = {
  args: { disabled: true, defaultChecked: true },
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole("checkbox", { name: "Dimensions and size" });
    await expect(box).toBeDisabled();
    await expect(box).toBeChecked();
  },
};
