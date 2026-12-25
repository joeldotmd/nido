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
          "Settings window → Files → Trash: the Time in trash row. A list of times (30 days by default), Never, and Custom. Custom shows an amount field and a unit list under the list, starting at the time already chosen; from Never the field starts empty and nothing is saved until an amount is typed. The amount saves when the field loses focus or on Enter, the unit when picked. An amount that isn't a whole number from 1 to 999 shows why under the row and isn't sent.",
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
    await expect(canvas.getByRole("spinbutton", { name: "Custom time" })).toHaveValue(12);
    await expect(canvas.getByRole("combobox", { name: "Unit" })).toHaveTextContent("Hours");
  },
};

/** An amount outside 1 to 999 says why and isn't sent. */
export const RefusedAmount: Story = {
  decorators: [withSettings(live({ amount: 12, unit: "hours" }))],
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("spinbutton", { name: "Custom time" });
    await userEvent.clear(field);
    await userEvent.type(field, "0{Enter}");
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "Unable to save 0 hours: it must be from 1 to 999.",
      ),
    );
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(globalThis.fetch).not.toHaveBeenCalled();
  },
};
