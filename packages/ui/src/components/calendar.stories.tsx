import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { Calendar } from "./calendar";

const meta = {
  title: "UI/Calendar",
  component: Calendar,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "A month of days to pick one from. Arrow keys move by a day or a week, Home and End to the week's ends, and Page Up and Page Down by a month.",
      },
    },
  },
  args: { value: "2027-01-06", today: "2027-01-04", onPick: fn(), className: "w-66" },
} satisfies Meta<typeof Calendar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** With nothing picked, it shows this month. */
export const NothingPicked: Story = { args: { value: null } };

/** The arrow keys cross into the next month, and Enter picks. */
export const Keyboard: Story = {
  args: { value: "2027-01-31" },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    canvas.getByRole("button", { name: "Sunday, January 31, 2027" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(canvas.getByText("February 2027")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Monday, February 1, 2027" })).toHaveFocus();
    await userEvent.keyboard("{PageDown}{Enter}");
    await expect(args.onPick).toHaveBeenCalledWith("2027-03-01");
  },
};
