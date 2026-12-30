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
        "For images, enter a number from 10 to 2000.",
      ),
    );
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(globalThis.fetch).not.toHaveBeenCalled();
  },
};

/** With two Custom fields, the message names the wrong one's type, and only that one is marked. */
export const OneWrongOfTwo: Story = {
  decorators: [withSettings(live({ image: 1000, svg: "fit", pdf: 100, video: "fit-if-larger" }))],
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const images = canvas.getByRole("spinbutton", { name: "Custom zoom, Images" });
    const pdfs = canvas.getByRole("spinbutton", { name: "Custom zoom, PDFs" });
    const message = "For PDFs, enter a number from 25 to 500.";
    await userEvent.clear(pdfs);
    await userEvent.type(pdfs, "800{Enter}");
    await waitFor(() => expect(canvas.getByRole("alert")).toHaveTextContent(message));
    await expect(pdfs).toBeInvalid();
    await expect(pdfs).toHaveAccessibleDescription(expect.stringContaining(message));
    await expect(images).toBeValid();
    await expect(images).not.toHaveAccessibleDescription(expect.stringContaining(message));
    // The PDFs' message stays while the images' zoom is changed and saved.
    await userEvent.clear(images);
    await userEvent.type(images, "900{Enter}");
    await expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    await expect(canvas.getByRole("alert")).toHaveTextContent(message);
    await userEvent.type(pdfs, "{Backspace}");
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
};

/** Two wrong zooms share one reason, with a correction for each. */
export const TwoWrong: Story = {
  decorators: OneWrongOfTwo.decorators,
  beforeEach: OneWrongOfTwo.beforeEach,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const name of ["Custom zoom, PDFs", "Custom zoom, Images"]) {
      const field = canvas.getByRole("spinbutton", { name });
      await userEvent.clear(field);
      await userEvent.type(field, "5{Enter}");
    }
    const lines = [...canvas.getByRole("alert").querySelectorAll("p > span")];
    await expect(lines.map((line) => line.textContent)).toEqual([
      "Invalid zoom.",
      "For images, enter a number from 10 to 2000.",
      "For PDFs, enter a number from 25 to 500.",
    ]);
  },
};

/** A wrong zoom for one type and a failed save of another show together. */
export const WrongZoomAndFailedSave: Story = {
  decorators: OneWrongOfTwo.decorators,
  beforeEach: withFetch(async () =>
    Response.json(
      { error: { code: "write-failed", message: "The disk is full." } },
      { status: 500 },
    ),
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const images = canvas.getByRole("spinbutton", { name: "Custom zoom, Images" });
    const pdfs = canvas.getByRole("spinbutton", { name: "Custom zoom, PDFs" });
    const wrong = "For PDFs, enter a number from 25 to 500.";
    const failed = "The disk is full.";
    await userEvent.clear(pdfs);
    await userEvent.type(pdfs, "800{Enter}");
    await userEvent.clear(images);
    await userEvent.type(images, "900{Enter}");
    await waitFor(() =>
      expect(canvas.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
        `Invalid zoom.${wrong}`,
        failed,
      ]),
    );
    await expect(images).toHaveAccessibleDescription(expect.stringContaining(failed));
    await expect(images).not.toHaveAccessibleDescription(expect.stringContaining(wrong));
    await expect(pdfs).toHaveAccessibleDescription(expect.stringContaining(wrong));
    // Correcting the PDFs' zoom leaves the failed save.
    await userEvent.type(pdfs, "{Backspace}");
    await expect(canvas.getByRole("alert")).toHaveTextContent(failed);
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
