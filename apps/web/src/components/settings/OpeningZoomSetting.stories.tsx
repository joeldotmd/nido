import type { SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { OpeningZoomSetting } from "./OpeningZoomSetting";
import { withFetch, withSettings } from "../../../.storybook/settings-state";

function live(openingZoom = DEFAULT_SETTING_VALUES["preview.openingZoom"]): SettingsStreamState {
  const snapshot: SettingsSnapshot = {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, "preview.openingZoom": openingZoom },
    sources: { ...DEFAULT_SETTING_SOURCES, "preview.openingZoom": "file" },
    issues: [],
  };
  return { connection: "live", snapshot, ready: true };
}

const meta = {
  title: "Settings/OpeningZoomSetting",
  tags: ["autodocs"],
  component: OpeningZoomSetting,
  render: () => (
    <div className="max-w-2xl">
      <OpeningZoomSetting />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Settings window → Editor → Preview mode → Display: the Opening zoom row. A list for each file type (Images: Fit if larger; SVGs: Fit by default), each named by the row title and the type. Custom saves 100% at once and shows a percent field beside the list; the field saves when it loses focus or on Enter. A percent outside 10% to 2000% shows why under the row and isn't sent.",
      },
    },
  },
} satisfies Meta<typeof OpeningZoomSetting>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [withSettings(live())],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("combobox", { name: "Opening zoom Images" })).toHaveTextContent(
      "Fit if larger",
    );
    await expect(canvas.getByRole("combobox", { name: "Opening zoom SVGs" })).toHaveTextContent(
      "Fit",
    );
    await expect(canvas.queryByRole("spinbutton")).not.toBeInTheDocument();
  },
};

/** A custom zoom shows its percent in a field beside the list. */
export const Custom: Story = {
  decorators: [
    withSettings(
      live({ image: 150, svg: "fit", pdf: "fit-width-up-to-125", video: "fit-if-larger" }),
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("combobox", { name: "Opening zoom Images" })).toHaveTextContent(
      "Custom",
    );
    await expect(canvas.getByRole("spinbutton", { name: "Custom zoom, Images" })).toHaveValue(150);
  },
};

/** A percent outside the zoom range says why and isn't sent. */
export const OutOfRange: Story = {
  decorators: [
    withSettings(
      live({ image: 150, svg: "fit", pdf: "fit-width-up-to-125", video: "fit-if-larger" }),
    ),
  ],
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("spinbutton", { name: "Custom zoom, Images" });
    await userEvent.clear(field);
    await userEvent.type(field, "5000{Enter}");
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "Unable to save 5000%: it must be from 10 to 2000.",
      ),
    );
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(globalThis.fetch).not.toHaveBeenCalled();
  },
};

/** A percent in range saves on Enter. */
export const SavingACustomZoom: Story = {
  decorators: [
    withSettings(
      live({ image: 150, svg: "fit", pdf: "fit-width-up-to-125", video: "fit-if-larger" }),
    ),
  ],
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("spinbutton", { name: "Custom zoom, Images" });
    await userEvent.clear(field);
    await userEvent.type(field, "250{Enter}");
    await expect(globalThis.fetch).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"preview.openingZoom":{"image":250,"svg":"fit","pdf":"fit-width-up-to-125","video":"fit-if-larger"}},"client":"web"}',
    });
  },
};
