import type { SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { PatternListSetting } from "./PatternListSetting";
import { withFetch, withSettings } from "../../../.storybook/settings-state";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

function live(patterns: string[]): SettingsStreamState {
  const snapshot: SettingsSnapshot = {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, "files.hide": patterns },
    sources: { ...DEFAULT_SETTING_SOURCES, "files.hide": "file" },
    issues: [],
  };
  return { connection: "live", snapshot, ready: true };
}

const defaults = ["**/Thumbs.db", "**/desktop.ini", "**/~$*"];
const saved = new Response("{}", { status: 200 });
const sentList = (patterns: string[]) => ({
  method: "PATCH",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ set: { "files.hide": patterns }, client: "web" }),
});

const meta = {
  title: "Settings/PatternListSetting",
  tags: ["autodocs"],
  component: PatternListSetting,
  args: { settingKey: "files.hide" },
  render: (args) => (
    <div className="max-w-2xl">
      <PatternListSetting {...args} />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Settings window → Content → Files: the Other hidden files row. Each pattern has a Remove button named after it; the field below adds one with Add or Enter, and Restore defaults brings back Core's list. A pattern is checked as Core checks it (`hidePatternProblem`), and an empty, repeated or unusable pattern shows why and is never sent. Every change saves the whole list through `PATCH /v1/settings` at once.",
      },
    },
  },
} satisfies Meta<typeof PatternListSetting>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The error's lines: the reason, then each detail. */
const messageLines = (canvasElement: HTMLElement) =>
  [...within(canvasElement).getByRole("alert").querySelectorAll("p > span")].map(
    (line) => line.textContent,
  );

export const Default: Story = {
  decorators: [withSettings(live(defaults))],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("group", { name: "Other hidden files" })).toBeVisible();
    await expect(within(canvas.getByRole("list")).getAllByRole("listitem")).toHaveLength(3);
    await expect(canvas.getByRole("button", { name: "Remove **/Thumbs.db" })).toBeEnabled();
    await expect(canvas.getByRole("textbox", { name: "Pattern to hide" })).toBeEnabled();
  },
};

/** Still connecting: the list's shape waits for the first snapshot, with no loading text. */
export const Connecting: Story = {
  decorators: [withSettings({ connection: "connecting", snapshot: null, ready: false })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("list")).not.toBeInTheDocument();
    await expect(canvas.getByRole("textbox", { name: "Pattern to hide" })).toBeDisabled();
  },
};

export const Empty: Story = {
  decorators: [withSettings(live([]))],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("No patterns.")).toBeVisible();
  },
};

/** The API went away: the last list shows, disabled, with the reason next to the field. */
export const Offline: Story = {
  decorators: [withSettings({ ...live(defaults), connection: "offline" })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Remove **/desktop.ini" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Restore defaults" })).toBeDisabled();
    const field = canvas.getByRole("textbox", { name: "Pattern to hide" });
    await expect(field).toBeDisabled();
    await expect(field).toHaveAccessibleDescription(
      expect.stringContaining("Unable to connect to the server."),
    );
  },
};

/** Enter adds the pattern and saves the whole list as the Web's value. */
export const AddingWithEnterSaves: Story = {
  decorators: [withSettings(live(defaults))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("textbox", { name: "Pattern to hide" });
    await userEvent.type(field, "  **/*.log  {Enter}");
    await expect(globalThis.fetch).toHaveBeenCalledWith(
      "/v1/settings",
      sentList([...defaults, "**/*.log"]),
    );
    await expect(field).toHaveValue("");
  },
};

/** A pattern Core would refuse says why, in the field's description, and isn't sent. */
export const InvalidPattern: Story = {
  decorators: [withSettings(live(defaults))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("textbox", { name: "Pattern to hide" });
    await userEvent.type(field, "/build");
    await userEvent.click(canvas.getByRole("button", { name: "Add" }));
    const message = "Remove / from the start of the pattern.";
    await expect(messageLines(canvasElement)).toEqual([
      "Invalid pattern.",
      message,
      "Patterns match paths inside the Nest.",
    ]);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(expect.stringContaining(message));
    await expect(field).toHaveValue("/build");
    await expect(globalThis.fetch).not.toHaveBeenCalled();
    // Editing the pattern clears the message.
    await userEvent.type(field, "x");
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

export const DuplicatePattern: Story = {
  decorators: [withSettings(live(defaults))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(
      canvas.getByRole("textbox", { name: "Pattern to hide" }),
      "**/desktop.ini{Enter}",
    );
    await expect(messageLines(canvasElement)).toEqual([
      "Pattern already listed.",
      "“**/desktop.ini”",
    ]);
    await expect(globalThis.fetch).not.toHaveBeenCalled();
  },
};

/** Remove saves the list without the pattern and moves focus to the next Remove button. */
export const RemovingSaves: Story = {
  decorators: [withSettings(live(defaults))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Remove **/Thumbs.db" }));
    await expect(globalThis.fetch).toHaveBeenCalledWith(
      "/v1/settings",
      sentList(["**/desktop.ini", "**/~$*"]),
    );
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Remove **/desktop.ini" })).toHaveFocus(),
    );
  },
};

export const RestoringDefaultsSaves: Story = {
  decorators: [withSettings(live(["**/*.log"]))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Restore defaults" }));
    await expect(globalThis.fetch).toHaveBeenCalledWith("/v1/settings", sentList(defaults));
  },
};

/** The save request fails: the reason shows and the list goes back. */
export const SaveFails: Story = {
  decorators: [withSettings(live(defaults))],
  beforeEach: withFetch(async () => {
    throw new TypeError("Failed to fetch");
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Remove **/~$*" }));
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "Unable to connect to the server. Your change may not have been saved.",
      ),
    );
    await expect(canvas.getByRole("button", { name: "Remove **/~$*" })).toBeVisible();
  },
};
