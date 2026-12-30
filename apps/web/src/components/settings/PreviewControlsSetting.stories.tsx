import type { SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { PreviewControlsSetting } from "./PreviewControlsSetting";
import { withFetch, withSettings } from "../../../.storybook/settings-state";

function live(controls = DEFAULT_SETTING_VALUES["preview.controls"]): SettingsStreamState {
  const snapshot: SettingsSnapshot = {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, "preview.controls": controls },
    sources: { ...DEFAULT_SETTING_SOURCES, "preview.controls": "file" },
    issues: [],
  };
  return { connection: "live", snapshot, ready: true };
}

const meta = {
  title: "Settings/PreviewControlsSetting",
  tags: ["autodocs"],
  component: PreviewControlsSetting,
  render: () => (
    <div className="max-w-2xl">
      <PreviewControlsSetting />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Settings window → Editor → Preview mode → Controls: the Preview controls row. A checklist for each file type (Images, SVGs, Videos, Audio files), named by the type. Controls that always show are checked and locked: Zoom out, Zoom level and Zoom in for images and SVGs; Play and pause, Timeline and Full screen for videos; Play and pause, Timeline and Time for audio files. The rest can be unchecked. A change saves that type's list through `PATCH /v1/settings` at once. The note says hidden buttons stay in More controls. Until the first snapshot, a shape stands in for the lists.",
      },
    },
  },
} satisfies Meta<typeof PreviewControlsSetting>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [withSettings(live())],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const images = canvas.getByRole("group", { name: "Images" });
    await expect(within(images).getByRole("checkbox", { name: "Zoom out" })).toBeChecked();
    await expect(within(images).getByRole("checkbox", { name: "Zoom out" })).toBeDisabled();
    await expect(
      within(images).getByRole("checkbox", { name: "Dimensions and size" }),
    ).toBeEnabled();
    await expect(
      canvas.getByRole("group", { name: "Preview controls" }),
    ).toHaveAccessibleDescription(
      "Buttons shown in preview controls for each file type. Hidden buttons stay in More controls.",
    );
  },
};

/** Videos lock Play and pause, Timeline and Full screen, and start with the rarer controls off. */
export const Videos: Story = {
  decorators: [withSettings(live())],
  play: async ({ canvasElement }) => {
    const videos = within(within(canvasElement).getByRole("group", { name: "Videos" }));
    for (const name of ["Play and pause", "Timeline", "Full screen"]) {
      await expect(videos.getByRole("checkbox", { name })).toBeDisabled();
      await expect(videos.getByRole("checkbox", { name })).toBeChecked();
    }
    for (const name of ["Time", "Volume", "Captions", "Zoom out", "Zoom level", "Zoom in"]) {
      await expect(videos.getByRole("checkbox", { name })).toBeChecked();
    }
    for (const name of ["Playback speed", "Picture in picture", "Loop"]) {
      await expect(videos.getByRole("checkbox", { name })).not.toBeChecked();
    }
  },
};

/** Audio files lock Play and pause, Timeline and Time, and start with only Volume on. */
export const AudioFiles: Story = {
  decorators: [withSettings(live())],
  play: async ({ canvasElement }) => {
    const audio = within(within(canvasElement).getByRole("group", { name: "Audio files" }));
    for (const name of ["Play and pause", "Timeline", "Time"]) {
      await expect(audio.getByRole("checkbox", { name })).toBeDisabled();
      await expect(audio.getByRole("checkbox", { name })).toBeChecked();
    }
    await expect(audio.getByRole("checkbox", { name: "Volume" })).toBeChecked();
    for (const name of ["Playback speed", "Loop"]) {
      await expect(audio.getByRole("checkbox", { name })).not.toBeChecked();
    }
  },
};

/** Unchecking Dimensions and size for SVGs saves only the SVG list. */
export const HidingAButtonSaves: Story = {
  decorators: [withSettings(live())],
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  play: async ({ canvasElement }) => {
    const svgs = within(canvasElement).getByRole("group", { name: "SVGs" });
    const size = within(svgs).getByRole("checkbox", { name: "Dimensions and size" });
    await userEvent.click(size);
    await expect(globalThis.fetch).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        set: {
          "preview.controls": {
            ...DEFAULT_SETTING_VALUES["preview.controls"],
            svg: [],
          },
        },
        client: "web",
      }),
    });
    await expect(size).not.toBeChecked();
  },
};

/** Still connecting: a shape waits for the first snapshot. */
export const Connecting: Story = {
  decorators: [withSettings({ connection: "connecting", snapshot: null, ready: false })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Preview controls")).toBeVisible();
    await expect(canvas.queryByRole("checkbox")).not.toBeInTheDocument();
    await expect(canvasElement.querySelector("[inert] legend")).toBeVisible();
  },
};
