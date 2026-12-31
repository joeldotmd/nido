import type { NidoSettings, SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { NumberSetting } from "./NumberSetting";
import { withFetch, withSettings } from "../../../.storybook/settings-state";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

function live(values: Partial<NidoSettings> = {}): SettingsStreamState {
  const snapshot: SettingsSnapshot = {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, ...values },
    sources: { ...DEFAULT_SETTING_SOURCES },
    issues: [],
  };
  return { connection: "live", snapshot, ready: true };
}

const warn = { name: "Warning limit" };
const downloadOnly = { name: "Download-only limit" };
const saved = new Response("{}", { status: 200 });

const meta = {
  title: "Settings/NumberSetting",
  tags: ["autodocs"],
  component: NumberSetting,
  args: { settingKey: "source.warnAboveMB" },
  render: (args) => (
    <div className="max-w-2xl">
      <NumberSetting {...args} />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Settings window → Workspace → Editor → Source mode: the size limits, and later the pages limit. A `SettingsRow` with Core's title and description (`SETTING_TEXT`), a number field named by the title and described first by its unit (`SETTING_UNITS`: MB, blocks or tabs), and the unit after it. Core's note, when the setting has one, shows under the description and describes the field last. On a narrow page the field narrows before the unit would clip. It saves through `PATCH /v1/settings` when the field loses focus or on Enter, not while typing. A value the schema refuses (`SETTING_NUMBER_LIMITS`) says “Invalid number.” with what to enter on the next line, such as “Enter a number greater than 0.”; a limit that crosses the other says “Download-only limit too low.” or “Warning limit too high.”, with the other limit and what to enter on lines of their own. Either way the value stays in the field, isn't sent, and the last valid value stays in use. What the user typed stays while it saves; a failed save shows the reason and keeps it, so saving again resends it. Until the first snapshot, the field's shape stands in for it; while settings can't be saved, it's disabled and points to the window's one banner.",
      },
    },
  },
} satisfies Meta<typeof NumberSetting>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The error's lines: the reason, then each detail. */
const messageLines = (canvasElement: HTMLElement) =>
  [...within(canvasElement).getByRole("alert").querySelectorAll("p > span")].map(
    (line) => line.textContent,
  );

export const Default: Story = {
  decorators: [withSettings(live())],
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("spinbutton", warn);
    await expect(field).toHaveValue(5);
    await expect(field).toHaveAccessibleDescription(
      "MB Ask before opening a file larger than this in Source mode.",
    );
    await expect(field).not.toHaveAttribute("min");
    await expect(within(canvasElement).getByText("MB")).toBeVisible();
  },
};

/** Still connecting: the field's shape waits for the first snapshot, with no loading text. */
export const Connecting: Story = {
  decorators: [withSettings({ connection: "connecting", snapshot: null, ready: false })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Warning limit")).toBeVisible();
    await expect(canvas.queryByRole("spinbutton")).not.toBeInTheDocument();
    const field = canvasElement.querySelector("[data-slot=input]")!;
    await expect(field.closest("[inert]")).not.toBeNull();
    await expect(field.getBoundingClientRect().width).toBe(96);
  },
};

/** Typing doesn't save; Enter does, as the Web's request (the API keeps it shared). */
export const SavingWithEnter: Story = {
  decorators: [withSettings(live())],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("spinbutton", warn);
    await userEvent.tripleClick(field);
    await userEvent.keyboard("12");
    await expect(globalThis.fetch).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await expect(globalThis.fetch).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"source.warnAboveMB":12},"client":"web"}',
    });
    await expect(field).toHaveValue(12);
  },
};

/** A value the schema refuses says why, stays in the field and isn't sent. */
export const InvalidValue: Story = {
  decorators: [withSettings(live())],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("spinbutton", warn);
    await userEvent.tripleClick(field);
    await userEvent.keyboard("0");
    await userEvent.tab();
    const message = "Enter a number greater than 0.";
    await expect(messageLines(canvasElement)).toEqual(["Invalid number.", message]);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(expect.stringContaining(message));
    await expect(field).toHaveValue(0);
    await expect(globalThis.fetch).not.toHaveBeenCalled();
  },
};

/** The Download-only limit can't start below the warning limit: the reason, the other limit and what to enter, and nothing is sent. */
export const DownloadBelowWarn: Story = {
  args: { settingKey: "source.downloadOnlyAboveMB" },
  decorators: [withSettings(live())],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("spinbutton", downloadOnly);
    await userEvent.tripleClick(field);
    await userEvent.keyboard("3{Enter}");
    await expect(messageLines(canvasElement)).toEqual([
      "Download-only limit too low.",
      "Warning limit: 5 MB",
      "Enter 5 MB or more.",
    ]);
    await expect(field).toHaveValue(3);
    await expect(globalThis.fetch).not.toHaveBeenCalled();
  },
};

/** The save request fails: the reason shows and what the user typed stays, to save again. */
export const SaveFails: Story = {
  decorators: [withSettings(live())],
  beforeEach: withFetch(async () => {
    throw new TypeError("Failed to fetch");
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("spinbutton", warn);
    await userEvent.tripleClick(field);
    await userEvent.keyboard("8{Enter}");
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "Unable to connect to the server. Your change may not have been saved.",
      ),
    );
    await expect(field).toHaveValue(8);
  },
};

/** The API went away: the last value shows, disabled, with the reason next to it. */
export const Offline: Story = {
  decorators: [withSettings({ ...live(), connection: "offline" })],
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("spinbutton", warn);
    await expect(field).toHaveValue(5);
    await expect(field).toBeDisabled();
    await expect(field).toHaveAccessibleDescription(
      expect.stringContaining("Unable to connect to the server."),
    );
  },
};

/** A whole number of blocks, where 0 is allowed and never asks; a fraction isn't. */
export const BlocksWithZero: Story = {
  args: { settingKey: "pages.warnAboveBlocks" },
  decorators: [withSettings(live({ "pages.warnAboveBlocks": 0 }))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("spinbutton", {
      name: "Warning limit",
    });
    await expect(field).toHaveValue(0);
    await expect(field).toHaveAttribute("min", "0");
    await expect(canvas.getByText("blocks")).toBeVisible();
    await userEvent.tripleClick(field);
    await userEvent.keyboard("2.5{Enter}");
    await expect(messageLines(canvasElement)).toEqual([
      "Invalid number.",
      "Enter 0 or a positive whole number.",
    ]);
    await expect(globalThis.fetch).not.toHaveBeenCalled();
  },
};

/** The open tab limit, a whole number of tabs, with its note under the description. */
export const TabLimitWithNote: Story = {
  args: { settingKey: "editor.tabLimit" },
  decorators: [withSettings(live())],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("spinbutton", { name: "Open tab limit" });
    await expect(field).toHaveValue(0);
    await expect(field).toHaveAttribute("min", "0");
    await expect(canvas.getByText("tabs")).toBeVisible();
    await expect(canvas.getByText("0 means no limit.")).toBeVisible();
    await expect(field).toHaveAccessibleDescription(
      "tabs Maximum number of tabs that can be open at once. 0 means no limit.",
    );
  },
};

/** As narrow as the Settings page gets on a phone: the field narrows, and the unit stays inside. */
export const NarrowPage: Story = {
  decorators: [withSettings(live())],
  render: (args) => (
    <div data-testid="page" className="w-[6.5rem]">
      <NumberSetting {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = canvas.getByTestId("page").getBoundingClientRect();
    const field = canvas.getByRole("spinbutton", warn).getBoundingClientRect();
    const unit = canvas.getByText("MB").getBoundingClientRect();
    await expect(unit.right).toBeLessThanOrEqual(page.right);
    await expect(field.left).toBeGreaterThanOrEqual(page.left);
    await expect(Math.round(unit.top)).toBeLessThan(Math.round(field.bottom));
  },
};
