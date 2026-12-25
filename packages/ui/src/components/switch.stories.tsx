import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { Label } from "./label";
import { Switch } from "./switch";

function SwitchExample({
  defaultChecked = false,
  disabled = false,
}: {
  defaultChecked?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <Switch id="switch-example" defaultChecked={defaultChecked} disabled={disabled} />
      <Label htmlFor="switch-example">Hide dotfiles</Label>
    </div>
  );
}

const meta = {
  title: "UI/Switch",
  tags: ["autodocs"],
  component: SwitchExample,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          'An on or off choice that applies at once (shadcn Switch, Base UI). It\'s a button with `role="switch"` and `aria-checked`; Space or Enter flips it. Name it with a `Label`, or with `aria-labelledby` when a row title names it, as in the Settings window. Off is a soft fill, on the primary color; the focus ring is a pill around the whole track.',
      },
    },
  },
} satisfies Meta<typeof SwitchExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Off: Story = {
  play: async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole("switch", { name: "Hide dotfiles" });
    await expect(toggle).not.toBeChecked();
  },
};

export const On: Story = {
  args: { defaultChecked: true },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("switch", { name: "Hide dotfiles" }),
    ).toBeChecked();
  },
};

/** Tab moves focus to the switch, with a visible ring; Space flips it. */
export const Keyboard: Story = {
  play: async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole("switch", { name: "Hide dotfiles" });
    await userEvent.tab();
    await expect(toggle).toHaveFocus();
    await userEvent.keyboard(" ");
    await expect(toggle).toBeChecked();
  },
};

export const Disabled: Story = {
  args: { disabled: true, defaultChecked: true },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("switch", { name: "Hide dotfiles" }),
    ).toBeDisabled();
  },
};
