import type { NidoSettings, SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { TrashRetentionSetting } from "./TrashRetentionSetting";
import { withFetch, withSettings } from "../../../.storybook/settings-state";

function live(
  retention: NidoSettings["trash.retention"] = DEFAULT_SETTING_VALUES["trash.retention"],
): SettingsStreamState {
  const snapshot: SettingsSnapshot = {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, "trash.retention": retention },
    sources: { ...DEFAULT_SETTING_SOURCES, "trash.retention": "file" },
    issues: [],
  };
  return { connection: "live", snapshot, ready: true };
}

const meta = {
  title: "Settings/TrashRetentionSetting",
  tags: ["autodocs"],
  component: TrashRetentionSetting,
  render: () => (
    <div className="max-w-2xl">
      <TrashRetentionSetting />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Time in trash defaults to 30 days. Custom starts with the selected time. From Never it starts blank. Press Enter or leave the field to save a whole number from 1 to 999. Choosing a unit saves it when an amount is already set.",
      },
    },
  },
} satisfies Meta<typeof TrashRetentionSetting>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [withSettings(live())],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("combobox", { name: "Time in trash" })).toHaveTextContent(
      "30 days",
    );
    await expect(canvas.queryByRole("spinbutton")).not.toBeInTheDocument();
  },
};

/** A custom time shows its amount and unit under the list. */
export const Custom: Story = {
  decorators: [withSettings(live({ amount: 12, unit: "hours" }))],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("combobox", { name: "Time in trash" })).toHaveTextContent(
      "Custom",
    );
    await expect(canvas.getByRole("spinbutton", { name: "Time in trash" })).toHaveValue(12);
    await expect(canvas.getByRole("combobox", { name: "Unit of time in trash" })).toHaveTextContent(
      "Hours",
    );
  },
};

/** An amount outside 1 to 999 says why and isn't sent. */
export const RefusedAmount: Story = {
  decorators: [withSettings(live({ amount: 12, unit: "hours" }))],
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("spinbutton", { name: "Time in trash" });
    await userEvent.clear(field);
    await userEvent.type(field, "0{Enter}");
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent("Enter a whole number from 1 to 999."),
    );
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(globalThis.fetch).not.toHaveBeenCalled();
  },
};
