import type { NidoSettings, SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { IconRoleSettings } from "./IconRoleSettings";
import { withFetch, withSettings } from "../../../.storybook/settings-state";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

function snapshotWith(
  overrides: NidoSettings["appearance.iconOverrides"],
  issues: SettingsSnapshot["issues"] = [],
): SettingsSnapshot {
  return {
    status: "ok",
    revision: "0".repeat(64),
    client: null,
    values: {
      ...DEFAULT_SETTING_VALUES,
      "appearance.iconOverrides": overrides,
    },
    sources: {
      ...DEFAULT_SETTING_SOURCES,
      "appearance.iconOverrides": "file",
    },
    issues,
  };
}

const star = { library: "solar", name: "star" } as const;
const live = (snapshot: SettingsSnapshot): SettingsStreamState => ({
  connection: "live",
  snapshot,
  ready: true,
});
const saved = () => withFetch(async () => new Response("{}", { status: 200 }));

const meta = {
  title: "Settings/IconRoleSettings",
  tags: ["autodocs"],
  component: IconRoleSettings,
  args: { labelledBy: "icons-heading" },
  decorators: [
    (Story) => (
      <section aria-labelledby="icons-heading" className="max-w-2xl">
        <h4 id="icons-heading" className="pb-2 font-semibold">
          Icons
        </h4>
        <Story />
      </section>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          "Settings window → Workspace → Appearance → Icons → Interface icon pack → Icon overrides, a collapsible subsection. Every interface icon role, grouped as in Core's registry and drawn as it is now. Each role's Change opens the icon picker (see Settings/IconPicker). A role with an override for the current interface icon theme says Customized and has Reset, which removes that one entry from `appearance.iconOverrides`; Core removes the key from settings.json when nothing is left. Change and Reset are disabled while the settings stream is connecting, the API can't be reached or settings.json can't be used, and the section points to the window's one banner (shown above it in these stories). Each save changes one entry, so roles Core doesn't know and hand edits elsewhere stay.",
      },
    },
  },
} satisfies Meta<typeof IconRoleSettings>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [withSettings(live(snapshotWith({})))],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("region", { name: "Navigation and sidebar" })).toBeVisible();
    await expect(canvas.getByText("Home destination")).toBeVisible();
    await expect(canvas.queryByText("Customized")).not.toBeInTheDocument();
    // Role IDs are for developers and agents; rows show titles only.
    await expect(canvas.queryByText("ui.home")).not.toBeInTheDocument();
    // A role whose title needs it gets a description line.
    const row = (title: string) => within(canvas.getByText(title).closest("li")!);
    for (const [title, description] of [
      [
        "File",
        "Only changes the icon for New file in menus. Files in lists use the file icon pack.",
      ],
      [
        "Folder, collapsed",
        "Changes the icon for New folder in menus. Collapsed folders in lists also use this icon when the file icon pack has no folder icon.",
      ],
      ["Folder, expanded", "Used when the file icon pack has no folder icon."],
    ] as const) {
      await expect(row(title).getByText(description)).toBeVisible();
    }
  },
};

/** The block menu's block icons, each a row under "Nido content" with its own Change. */
export const BlockIcons: Story = {
  decorators: [withSettings(live(snapshotWith({})))],
  play: async ({ canvasElement }) => {
    const content = within(within(canvasElement).getByRole("region", { name: "Nido content" }));
    for (const title of [
      "Text block",
      "Headings",
      "Heading 1",
      "Heading 2",
      "Heading 3",
      "Heading 4",
      "Heading 5",
      "Heading 6",
      "Bulleted list",
      "Numbered list",
      "To-do list",
      "Quote",
      "Code block",
      "Divider",
      "Table",
      "Callout",
    ]) {
      await expect(content.getByText(title, { exact: true })).toBeVisible();
      await expect(content.getByRole("button", { name: `Change ${title}` })).toBeEnabled();
    }
  },
};

/** The selection toolbar's icons, each a row under "Nido content" with its own Change. */
export const StyleIcons: Story = {
  decorators: [withSettings(live(snapshotWith({})))],
  play: async ({ canvasElement }) => {
    const content = within(within(canvasElement).getByRole("region", { name: "Nido content" }));
    for (const title of ["Bold", "Italic", "Underline", "Strikethrough", "Inline code", "Link"]) {
      await expect(content.getByText(title, { exact: true })).toBeVisible();
      await expect(content.getByRole("button", { name: `Change ${title}` })).toBeEnabled();
    }
  },
};

/** The phone bar's Undo and Redo, each a row under "Nido content" with its own Change. */
export const EditIcons: Story = {
  decorators: [withSettings(live(snapshotWith({})))],
  play: async ({ canvasElement }) => {
    const content = within(within(canvasElement).getByRole("region", { name: "Nido content" }));
    for (const title of ["Undo", "Redo"]) {
      await expect(content.getByText(title, { exact: true })).toBeVisible();
      await expect(content.getByRole("button", { name: `Change ${title}` })).toBeEnabled();
    }
  },
};

/** A table row's icons, each a row under "Lists, menus, and controls" with its own Change. */
export const TableRowIcons: Story = {
  decorators: [withSettings(live(snapshotWith({})))],
  play: async ({ canvasElement }) => {
    const controls = within(
      within(canvasElement).getByRole("region", { name: "Lists, menus, and controls" }),
    );
    for (const title of [
      "Table row handle",
      "Table row",
      "Insert row above",
      "Insert row below",
      "Move row up",
      "Move row down",
      "Duplicate row",
      "Clear row",
      "Delete row",
      "Clear cells",
    ]) {
      await expect(controls.getByText(title, { exact: true })).toBeVisible();
      await expect(controls.getByRole("button", { name: `Change ${title}` })).toBeEnabled();
    }
  },
};

export const TableColumnIcons: Story = {
  decorators: [withSettings(live(snapshotWith({})))],
  play: async ({ canvasElement }) => {
    const controls = within(
      within(canvasElement).getByRole("region", { name: "Lists, menus, and controls" }),
    );
    for (const title of [
      "Table column handle",
      "Table column",
      "Insert column left",
      "Insert column right",
      "Move column left",
      "Move column right",
      "Align column left",
      "Align column center",
      "Align column right",
      "Duplicate column",
      "Clear column",
      "Delete column",
    ]) {
      await expect(controls.getByText(title, { exact: true })).toBeVisible();
      await expect(controls.getByRole("button", { name: `Change ${title}` })).toBeEnabled();
    }
  },
};

/** The block menu's Table row has its own icon under "Nido content". */
export const TableBlockIcon: Story = {
  decorators: [withSettings(live(snapshotWith({})))],
  play: async ({ canvasElement }) => {
    const content = within(within(canvasElement).getByRole("region", { name: "Nido content" }));
    await expect(content.getByText("Table", { exact: true })).toBeVisible();
    await expect(content.getByRole("button", { name: "Change Table" })).toBeEnabled();
  },
};

/** "Delete table" has its own icon under "Lists, menus, and controls". */
export const DeleteTableIcon: Story = {
  decorators: [withSettings(live(snapshotWith({})))],
  play: async ({ canvasElement }) => {
    const controls = within(
      within(canvasElement).getByRole("region", { name: "Lists, menus, and controls" }),
    );
    await expect(controls.getByText("Delete table", { exact: true })).toBeVisible();
    await expect(controls.getByRole("button", { name: "Change Delete table" })).toBeEnabled();
  },
};

export const Customized: Story = {
  decorators: [
    withSettings(live(snapshotWith({ "nido-default": { "ui.home": star, "ui.search": star } }))),
  ],
  beforeEach: saved(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByText("Customized")).toHaveLength(2);
    await userEvent.click(canvas.getByRole("button", { name: "Reset Home destination" }));
    await expect(globalThis.fetch).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        iconOverride: { theme: "nido-default", role: "ui.home", icon: null },
        client: "web",
      }),
    });
  },
};

/** settings.json can't be used: every Change and Reset waits, and the one banner says why. */
export const FileInvalid: Story = {
  decorators: [
    withSettings(
      live({
        ...snapshotWith({ "nido-default": { "ui.home": star } }, [
          {
            severity: "error",
            code: "syntax-error",
            line: 3,
            column: 1,
            message: "Missing comma on line 3, column 1.",
          },
        ]),
        status: "invalid",
      }),
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Change Home destination" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Reset Home destination" })).toBeDisabled();
    await expect(canvas.getByRole("group", { name: "Icons" })).toHaveAccessibleDescription(
      "Fix “settings.json” first: Missing comma on line 3, column 1. Run nido settings validate to check it.",
    );
    // The banner shows the reason once; the section has no copy of it.
    await expect(canvas.getAllByRole("alert")).toHaveLength(1);
    await expect(canvas.getAllByRole("button", { name: "Open settings.json" })).toHaveLength(1);
  },
};

/** Core leaves out a role it doesn't know, and a one-entry save keeps it, so nothing is blocked. */
export const UnknownRoleElsewhere: Story = {
  decorators: [
    withSettings(
      live(
        snapshotWith({ "nido-default": { "ui.home": star } }, [
          {
            severity: "warning",
            code: "unknown-icon-role",
            key: "appearance.iconOverrides",
            message:
              'Unknown icon role "ui.later" in appearance.iconOverrides.nido-default is ignored.',
          },
        ]),
      ),
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Reset Home destination" })).toBeEnabled();
    await expect(canvas.getByRole("button", { name: "Change Home destination" })).toBeEnabled();
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
  },
};

export const Offline: Story = {
  decorators: [
    withSettings({
      connection: "offline",
      snapshot: snapshotWith({ "nido-default": { "ui.home": star } }),
      ready: true,
    }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Reset Home destination" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Change Search" })).toBeDisabled();
    await expect(canvas.getByRole("group", { name: "Icons" })).toHaveAccessibleDescription(
      "Unable to connect to the server.",
    );
  },
};

export const ResetFails: Story = {
  decorators: [withSettings(live(snapshotWith({ "nido-default": { "ui.home": star } })))],
  beforeEach: withFetch(async () => {
    throw new TypeError("Failed to fetch");
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Reset Home destination" }));
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "Unable to connect to the server. Your change may not have been saved.",
      ),
    );
    await expect(canvas.getByRole("button", { name: "Reset Home destination" })).toBeEnabled();
  },
};
