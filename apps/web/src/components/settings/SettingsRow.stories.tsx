import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { Button, UiIcon } from "@nido/ui";
import { SettingsRow } from "./SettingsRow";

const meta = {
  title: "Settings/SettingsRow",
  tags: ["autodocs"],
  component: SettingsRow,
  args: {
    title: "Color theme",
    description: "Light or dark colors for everything in Nido.",
    children: <Button variant="outline">Change</Button>,
  },
  decorators: [
    (Story) => (
      <div className="max-w-2xl">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          "One setting in the Settings window: a title and a short muted description on the left, the control on the right. On narrow widths the control wraps below the text. Simple settings and every interface icon role use it.",
      },
    },
  },
} satisfies Meta<typeof SettingsRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const TitleAndDescription: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Color theme")).toBeVisible();
    await expect(canvas.getByText("Light or dark colors for everything in Nido.")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Change" })).toBeVisible();
  },
};

/** An icon role: its current icon before the title, and no description. */
export const WithIcon: Story = {
  args: { title: "Search", description: undefined, media: <UiIcon icon="ui.search" /> },
};

/** Narrow widths: the control wraps below the text. */
export const Narrow: Story = {
  decorators: [
    (Story) => (
      <div className="w-64">
        <Story />
      </div>
    ),
  ],
};
