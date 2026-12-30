import type { SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { SwitchSetting } from "./SwitchSetting";
import { withConnection, withFetch, withSettings } from "../../../.storybook/settings-state";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

function live(hideDotfiles: boolean): SettingsStreamState {
  const snapshot: SettingsSnapshot = {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, "files.hideDotfiles": hideDotfiles },
    sources: { ...DEFAULT_SETTING_SOURCES, "files.hideDotfiles": "file" },
    issues: [],
  };
  return { connection: "live", snapshot, ready: true };
}

const meta = {
  title: "Settings/SwitchSetting",
  tags: ["autodocs"],
  component: SwitchSetting,
  args: { settingKey: "files.hideDotfiles" },
  render: (args) => (
    <div className="max-w-2xl">
      <SwitchSetting {...args} />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Settings window → Content → Files: the Hide dotfiles and Hide Git-ignored files rows. A `SettingsRow` with Core's title and description (`SETTING_TEXT`) and a switch named by the title and described by the description. Flipping it, by pointer or with Space, saves the key through `PATCH /v1/settings` at once; the new value shows until the stream brings it back. A failed save shows the reason and goes back to the file's value. Until the first snapshot, the switch's shape stands in for it; while settings can't be saved, it's disabled and points to the window's one banner.",
      },
    },
  },
} satisfies Meta<typeof SwitchSetting>;

export default meta;
type Story = StoryObj<typeof meta>;

export const On: Story = {
  decorators: [withSettings(live(true))],
  play: async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole("switch", { name: "Hide dotfiles" });
    await expect(toggle).toBeChecked();
    await expect(toggle).toHaveAccessibleDescription(
      "Hide files and folders whose names start with a dot.",
    );
  },
};

export const Off: Story = {
  args: { settingKey: "files.hideGitIgnored" },
  decorators: [withSettings(live(true))],
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("switch", { name: "Hide Git-ignored files" }),
    ).not.toBeChecked();
  },
};

/** Still connecting: the switch's shape waits for the first snapshot, with no loading text. */
export const Connecting: Story = {
  decorators: [withSettings({ connection: "connecting", snapshot: null, ready: false })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Hide dotfiles")).toBeVisible();
    await expect(canvas.queryByRole("switch")).not.toBeInTheDocument();
    const shape = canvasElement.querySelector("[data-slot=skeleton]")!;
    const probe = document.createElement("span");
    probe.className = "rounded-switch";
    canvasElement.append(probe);
    const corner = getComputedStyle(probe).borderTopLeftRadius;
    probe.remove();
    await expect(getComputedStyle(shape).borderTopLeftRadius).toBe(corner);
  },
};

/** The API went away: the last value shows, disabled, with the reason next to it. */
export const Offline: Story = {
  decorators: [withSettings({ ...live(true), connection: "offline" })],
  play: async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole("switch", { name: "Hide dotfiles" });
    await expect(toggle).toBeChecked();
    await expect(toggle).toBeDisabled();
    await expect(toggle).toHaveAccessibleDescription(
      expect.stringContaining("Unable to connect to the server."),
    );
  },
};

/** No API before the first snapshot: the value is unknown, so only the shape shows. */
export const OfflineBeforeTheFirstSnapshot: Story = {
  decorators: [withSettings({ connection: "offline", snapshot: null, ready: true })],
  beforeEach: withConnection("unreachable"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The page's connection notice says it; here, only screen readers read the reason.
    await expect(canvas.getByRole("alert")).toHaveTextContent("Unable to connect to the server.");
    await expect(canvas.getByRole("alert")).toHaveClass("sr-only");
    await expect(canvas.queryByRole("switch")).not.toBeInTheDocument();
  },
};

/**
 * The settings stream is offline while the page still reaches the server, so no connection notice
 * shows: the reason shows here.
 */
export const OfflineWhileThePageIsConnected: Story = {
  decorators: [withSettings({ connection: "offline", snapshot: null, ready: true })],
  beforeEach: withConnection("live"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent("Unable to connect to the server.");
  },
};

/** Tab reaches the switch and Space flips it, which saves the Web's value. */
export const FlippingWithTheKeyboardSaves: Story = {
  decorators: [withSettings(live(true))],
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  play: async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole("switch", { name: "Hide dotfiles" });
    await userEvent.tab();
    await expect(toggle).toHaveFocus();
    await userEvent.keyboard(" ");
    await expect(globalThis.fetch).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"files.hideDotfiles":false},"client":"web"}',
    });
    // The stream in this story never sends the new value, so the new value keeps showing.
    await expect(toggle).not.toBeChecked();
  },
};

/** The save request fails: the reason shows and the switch goes back. */
export const SaveFails: Story = {
  decorators: [withSettings(live(true))],
  beforeEach: withFetch(async () => {
    throw new TypeError("Failed to fetch");
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toggle = canvas.getByRole("switch", { name: "Hide dotfiles" });
    await userEvent.click(toggle);
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "Unable to connect to the server. Your change may not have been saved.",
      ),
    );
    await expect(toggle).toBeChecked();
    await expect(toggle).toHaveAccessibleDescription(
      expect.stringContaining("Unable to connect to the server."),
    );
  },
};
