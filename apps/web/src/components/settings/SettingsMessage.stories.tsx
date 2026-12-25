import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { SettingsMessage } from "./SettingsMessage";

const meta = {
  title: "Settings/SettingsMessage",
  tags: ["autodocs"],
  component: SettingsMessage,
  args: { id: "settings-message", block: null, error: null },
  decorators: [
    (Story) => (
      <div className="max-w-xl">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          "A settings problem. `SettingsBlockBanner` shows why nothing can be saved (from `settingsSaveBlock()`) once, at the top of the Settings page area and of the icon picker; a control's own failed save shows next to that control. A broken settings.json names the first error and `nido settings validate`, next to Open settings.json: a disabled placeholder whose focusable wrapper shows the tooltip \"Available once Nido can edit files\" on hover or keyboard focus. It becomes a real button with file editing (checkpoint 8). Other reasons have no button. While the server can't be reached, the banner is only read by screen readers: the page's connection notice shows it. Commands a message names in backticks, such as `nido settings validate`, show as code; screen readers read them as plain text.",
      },
    },
  },
} satisfies Meta<typeof SettingsMessage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Keyboard users reach the explanation through the button's focusable wrapper. */
export const BrokenFile: Story = {
  args: {
    block: {
      reason:
        "Fix settings.json first: Missing comma on line 3, column 1. Run `nido settings validate` to check it.",
      brokenFile: true,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "Fix settings.json first: Missing comma on line 3, column 1. Run nido settings validate to check it.",
    );
    // The command shows as code, in the app's mono font; its text stays plain.
    const command = canvas.getByText("nido settings validate", { selector: "code" });
    await expect(getComputedStyle(command).fontFamily).toContain("Mono");
    await expect(command).toHaveClass("nido-inline-code");
    await expect(canvas.getByText(/^Fix settings\.json first/)).toHaveTextContent(
      "Fix settings.json first: Missing comma on line 3, column 1. Run nido settings validate to check it.",
    );
    const button = canvas.getByRole("button", { name: "Open settings.json" });
    await expect(button).toBeDisabled();
    await userEvent.tab();
    await expect(button.parentElement).toHaveFocus();
    const tooltip = await screen.findByRole("tooltip");
    await waitFor(() => expect(tooltip).toHaveTextContent("Available once Nido can edit files"));
    await expect(button.parentElement).toHaveAccessibleDescription(
      "Available once Nido can edit files",
    );
  },
};

export const Offline: Story = {
  args: { block: { reason: "Unable to connect to the server.", brokenFile: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent("Unable to connect to the server.");
    await expect(canvas.queryByRole("button")).not.toBeInTheDocument();
  },
};

export const SaveFailed: Story = {
  args: { error: "Unable to save the setting. Nothing was saved." },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "Unable to save the setting. Nothing was saved.",
    );
    await expect(canvas.queryByRole("button")).not.toBeInTheDocument();
  },
};

/** A command Core names in backticks shows as code, without the backticks. */
export const SaveRefusedWithCommand: Story = {
  args: {
    error: 'Unknown setting "appearance.font". Run `nido settings list` to see the settings.',
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("nido settings list", { selector: "code" })).toBeVisible();
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      'Unknown setting "appearance.font". Run nido settings list to see the settings.',
    );
  },
};
