import type { SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { SettingsContext } from "@/settings/settings-context";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { SimpleSetting } from "./SimpleSetting";
import { withFetch, withSettings } from "../../../.storybook/settings-state";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

function snapshotWithTheme(theme: "nido-light" | "nido-dark"): SettingsSnapshot {
  return {
    status: "ok",
    revision: "0".repeat(64),
    client: null,
    values: {
      ...DEFAULT_SETTING_VALUES,
      "appearance.theme": theme,
    },
    sources: {
      ...DEFAULT_SETTING_SOURCES,
      "appearance.theme": "file",
    },
    issues: [],
  };
}

const live = (theme: "nido-light" | "nido-dark"): SettingsStreamState => ({
  connection: "live",
  snapshot: snapshotWithTheme(theme),
  ready: true,
});

const meta = {
  title: "Settings/SimpleSetting",
  tags: ["autodocs"],
  component: SimpleSetting,
  args: { settingKey: "appearance.theme" },
  render: (args) => (
    <div className="max-w-2xl">
      <SimpleSetting {...args} />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Settings window → Workspace → Appearance: the Color theme, File icon pack and Interface icon pack rows. Each is a `SettingsRow` with Core's title and description (`SETTING_TEXT`), and draws the setting from Core's `SETTING_CHOICES` with its display names: radios for two or three choices, a dropdown otherwise. Choosing saves the key through `PATCH /v1/settings` at once; the choice shows until the stream brings the new value. A refused or failed save shows the reason in an Alert and goes back to the file's value. While the stream is connecting, the API can't be reached or settings.json can't be used, the control is disabled and its description points to the window's one banner (shown above it in these stories), and it enables again live.",
      },
    },
  },
} satisfies Meta<typeof SimpleSetting>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Light: Story = {
  decorators: [withSettings(live("nido-light"))],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("radiogroup", { name: "Color theme" })).toBeVisible();
    await expect(canvas.getByRole("radio", { name: "Light" })).toBeChecked();
    await expect(canvas.getByRole("radio", { name: "Dark" })).not.toBeChecked();
  },
};

export const Dark: Story = {
  decorators: [withSettings(live("nido-dark"))],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("radio", { name: "Dark" })).toBeChecked();
  },
};

/** One choice: a dropdown that shows the display name. */
export const FileIcons: Story = {
  args: { settingKey: "appearance.fileIconTheme" },
  decorators: [withSettings(live("nido-light"))],
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("combobox", { name: "File icon pack" }),
    ).toHaveTextContent("Modern File Icons");
  },
};

/** Picking the shown option changes nothing, so nothing is sent. */
export const InterfaceIconsChoosingTheCurrentOption: Story = {
  args: { settingKey: "appearance.interfaceIconTheme" },
  decorators: [withSettings(live("nido-light"))],
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("combobox", { name: "Interface icon pack" });
    await expect(trigger).toHaveTextContent("Nido default");
    await userEvent.click(trigger);
    // The list is portalled to the document body.
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("option", { name: "Nido default" }));
    await waitFor(() =>
      expect(body.queryByRole("option", { name: "Nido default" })).not.toBeInTheDocument(),
    );
    await expect(globalThis.fetch).not.toHaveBeenCalled();
  },
};

/** No API: the default shows, and the choices are disabled with the reason next to them. */
export const Offline: Story = {
  decorators: [withSettings({ connection: "offline", snapshot: null, ready: true })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("radio", { name: "Light" })).toBeChecked();
    await expect(canvas.getByRole("radio", { name: "Dark" })).toBeDisabled();
    await expect(
      canvas.getByRole("radiogroup", { name: "Color theme" }),
    ).toHaveAccessibleDescription(expect.stringContaining("Unable to connect to the server."));
    // Open settings.json belongs to a broken file only.
    await expect(canvas.queryByText("Open settings.json")).not.toBeInTheDocument();
  },
};

export const OfflineDropdown: Story = {
  args: { settingKey: "appearance.fileIconTheme" },
  decorators: [withSettings({ connection: "offline", snapshot: null, ready: true })],
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("combobox", { name: "File icon pack" });
    await expect(trigger).toBeDisabled();
    await expect(trigger).toHaveAccessibleDescription(
      expect.stringContaining("Unable to connect to the server."),
    );
    await expect(trigger).toHaveTextContent("Modern File Icons");
  },
};

/** Still connecting: the choices wait for the first snapshot, with no loading text. */
export const Connecting: Story = {
  decorators: [withSettings({ connection: "connecting", snapshot: null, ready: false })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("radio", { name: "Dark" })).toBeDisabled();
    await expect(
      canvas.getByRole("radiogroup", { name: "Color theme" }),
    ).toHaveAccessibleDescription("Light or dark colors for everything in Nido.");
  },
};

/**
 * settings.json can't be used: the choices are disabled until it's fixed and point to the banner,
 * which names the first error and `nido settings validate`, next to a disabled Open settings.json.
 */
export const FileInvalid: Story = {
  decorators: [
    withSettings({
      connection: "live",
      snapshot: {
        ...snapshotWithTheme("nido-light"),
        status: "invalid",
        issues: [
          {
            severity: "error",
            code: "syntax-error",
            line: 3,
            column: 1,
            message: "Missing comma on line 3, column 1.",
          },
        ],
      },
      ready: true,
    }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("radio", { name: "Dark" })).toBeDisabled();
    await expect(
      canvas.getByRole("radiogroup", { name: "Color theme" }),
    ).toHaveAccessibleDescription(
      expect.stringContaining(
        "Fix “settings.json” first: Missing comma on line 3, column 1. Run nido settings validate to check it.",
      ),
    );
    // The banner shows the reason once; the control has no copy of it.
    await expect(canvas.getAllByRole("alert")).toHaveLength(1);
    await expect(canvas.getByRole("button", { name: "Open settings.json" })).toBeDisabled();
  },
};

function ReconnectingExample() {
  const [state, setState] = useState<SettingsStreamState>({
    connection: "offline",
    snapshot: snapshotWithTheme("nido-light"),
    ready: true,
  });
  return (
    <SettingsContext.Provider value={state}>
      <SimpleSetting settingKey="appearance.theme" />
      <button type="button" className="mt-4 underline" onClick={() => setState(live("nido-light"))}>
        Stream reconnects
      </button>
    </SettingsContext.Provider>
  );
}

/** The choices enable again as soon as the stream reconnects. */
export const Reconnecting: Story = {
  render: () => <ReconnectingExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("radio", { name: "Dark" })).toBeDisabled();
    await userEvent.click(canvas.getByRole("button", { name: "Stream reconnects" }));
    await expect(canvas.getByRole("radio", { name: "Dark" })).toBeEnabled();
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

export const ChoosingSaves: Story = {
  decorators: [withSettings(live("nido-light"))],
  beforeEach: withFetch(async () => new Response("{}", { status: 200 })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("radio", { name: "Dark" }));
    await expect(globalThis.fetch).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"appearance.theme":"nido-dark"},"client":"web"}',
    });
    // The stream in this story never sends the new value, so the choice keeps showing.
    await expect(canvas.getByRole("radio", { name: "Dark" })).toBeChecked();
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

export const SaveRefused: Story = {
  decorators: [withSettings(live("nido-light"))],
  beforeEach: withFetch(
    async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "settings-file-invalid",
            message:
              "Missing comma on line 3, column 1. Fix settings.json first; nothing was changed.",
          },
        }),
        { status: 409 },
      ),
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("radio", { name: "Dark" }));
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "Missing comma on line 3, column 1. Fix “settings.json” first. Nothing was changed.",
      ),
    );
    await expect(canvas.getByRole("radio", { name: "Light" })).toBeChecked();
    await expect(
      canvas.getByRole("radiogroup", { name: "Color theme" }),
    ).toHaveAccessibleDescription(
      expect.stringContaining(
        "Missing comma on line 3, column 1. Fix “settings.json” first. Nothing was changed.",
      ),
    );
  },
};

/** The stream is live but the save request itself fails. */
export const SaveRequestFails: Story = {
  decorators: [withSettings(live("nido-light"))],
  beforeEach: withFetch(async () => {
    throw new TypeError("Failed to fetch");
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("radio", { name: "Dark" }));
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "Unable to connect to the server. Your change may not have been saved.",
      ),
    );
    await expect(canvas.getByRole("radio", { name: "Light" })).toBeChecked();
  },
};

const inverted = "Dark in light mode, light in dark mode.";
const tooltip = () => within(document.body).queryByRole("tooltip");

/** Inverted glass explains itself on hover and keyboard focus, and always to screen readers. */
export const ChoiceWithTooltip: Story = {
  args: { settingKey: "appearance.surfaceStyle" },
  decorators: [withSettings(live("nido-light"))],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const radio = canvas.getByRole("radio", { name: "Inverted glass" });
    await expect(radio).toHaveAccessibleDescription(inverted);
    await expect(canvas.getByRole("radio", { name: "Glass" })).not.toHaveAccessibleDescription();

    await userEvent.hover(canvas.getByText("Inverted glass"));
    await waitFor(() => expect(tooltip()).toHaveTextContent(inverted));
    await userEvent.unhover(canvas.getByText("Inverted glass"));
    await waitFor(() => expect(tooltip()).toBeNull());
  },
};

/** The arrow keys reach Inverted glass, which shows its tooltip while it has the focus. */
export const ChoiceTooltipOnFocus: Story = {
  ...ChoiceWithTooltip,
  tags: ["!autodocs"],
  // The choice stays shown while its save is on the way.
  beforeEach: withFetch(() => new Promise(() => {})),
  play: async ({ canvasElement }) => {
    await userEvent.tab();
    await expect(within(canvasElement).getByRole("radio", { name: "Glass" })).toHaveFocus();
    await expect(tooltip()).toBeNull();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(tooltip()).toHaveTextContent(inverted));
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(tooltip()).toBeNull());
  },
};

/** A tap on the name chooses Inverted glass and shows its tooltip until the next tap. */
export const ChoiceTooltipOnTap: Story = {
  ...ChoiceTooltipOnFocus,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const touch = { pointerType: "touch", button: 0, bubbles: true } as const;
    const label = canvas.getByText("Inverted glass");
    fireEvent.pointerDown(label, touch);
    fireEvent.pointerUp(label, touch);
    await expect(fireEvent.touchEnd(label)).toBe(true);
    fireEvent.click(label, { detail: 1 });
    await waitFor(() =>
      expect(canvas.getByRole("radio", { name: "Inverted glass" })).toBeChecked(),
    );
    await waitFor(() => expect(tooltip()).toHaveTextContent(inverted));
    fireEvent.pointerDown(document.body, touch);
    await waitFor(() => expect(tooltip()).toBeNull());
  },
};
