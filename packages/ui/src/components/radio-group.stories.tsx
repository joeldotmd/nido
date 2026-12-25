import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { Label } from "./label";
import { RadioGroup, RadioGroupItem } from "./radio-group";

function RadioGroupExample({ disabled = false }: { disabled?: boolean }) {
  return (
    <RadioGroup defaultValue="light" disabled={disabled} aria-label="Theme">
      {(
        [
          ["light", "Light"],
          ["dark", "Dark"],
        ] as const
      ).map(([value, label]) => (
        <div key={value} className="flex items-center gap-2">
          <RadioGroupItem value={value} id={`radio-${value}`} />
          <Label htmlFor={`radio-${value}`}>{label}</Label>
        </div>
      ))}
    </RadioGroup>
  );
}

const meta = {
  title: "UI/RadioGroup",
  tags: ["autodocs"],
  component: RadioGroupExample,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "One choice from a short list (Base UI RadioGroup, each item a real button). Tab moves focus into the group and out of it; the arrow keys move the selection. Give the group a name with `aria-label` or `aria-labelledby`, and each item a `Label`.",
      },
    },
  },
} satisfies Meta<typeof RadioGroupExample>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The checked item is filled with the primary color, and its dot drawn in the color of `token`. */
async function expectDotColor(canvasElement: HTMLElement, token: "--primary-foreground") {
  const dot = canvasElement.querySelector('[data-slot="radio-group-indicator"] span');
  if (!(dot instanceof HTMLElement)) throw new Error("No checked radio dot");
  const probe = document.createElement("span");
  probe.style.backgroundColor = `var(${token})`;
  canvasElement.append(probe);
  await expect(getComputedStyle(dot).backgroundColor).toBe(getComputedStyle(probe).backgroundColor);
  const fill = document.createElement("span");
  fill.style.backgroundColor = "var(--primary)";
  canvasElement.append(fill);
  const item = canvasElement.querySelector('[data-slot="radio-group-item"][data-checked]');
  if (!(item instanceof HTMLElement)) throw new Error("No checked radio");
  await expect(getComputedStyle(item).backgroundColor).toBe(getComputedStyle(fill).backgroundColor);
  probe.remove();
  fill.remove();
}

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("radiogroup", { name: "Theme" })).toBeVisible();
    await expect(canvas.getByRole("radio", { name: "Light" })).toBeChecked();
    await expectDotColor(canvasElement, "--primary-foreground");
  },
};

/** The same on a dark theme: a white dot on the primary fill. */
export const Dark: Story = {
  globals: { theme: "dark" },
  // The theme class lives on the shared <html>, so an inline Docs story would darken the whole page.
  parameters: { docs: { story: { inline: false, height: "80px" } } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("radio", { name: "Light" })).toBeChecked();
    await expectDotColor(canvasElement, "--primary-foreground");
  },
};

export const ArrowKeysMoveTheSelection: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("radio", { name: "Light" }));
    // The key is held until the selection moves, as in a real key press.
    await userEvent.keyboard("{ArrowDown>}");
    await waitFor(() => expect(canvas.getByRole("radio", { name: "Dark" })).toBeChecked());
    await userEvent.keyboard("{/ArrowDown}");
    await expect(canvas.getByRole("radio", { name: "Dark" })).toHaveFocus();
  },
};

export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("radio", { name: "Dark" })).toBeDisabled();
  },
};
