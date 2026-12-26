import type { SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import type { SettingsSection as Section } from "./settings-categories";
import { SettingsSection } from "./SettingsSection";
import { withSettings } from "../../../.storybook/settings-state";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

function ExampleContent({ labelledBy }: { labelledBy: string }) {
  return (
    <p role="group" aria-labelledby={labelledBy} className="text-muted-foreground">
      Every interface icon, grouped by role.
    </p>
  );
}

const plain: Section = {
  id: "appearance.icons",
  label: "Icons",
  blocks: [
    {
      kind: "group",
      blocks: [
        {
          kind: "subsection",
          heading: "Icon overrides",
          description: "File icon overrides are coming later.",
        },
      ],
    },
  ],
};

const collapsible: Section = {
  ...plain,
  blocks: [
    {
      kind: "group",
      blocks: [
        {
          kind: "subsection",
          heading: "Icon overrides",
          description: "Choose a different icon for any part of Nido's interface.",
          collapsible: true,
          Content: ExampleContent,
        },
      ],
    },
  ],
};

const withRows: Section = {
  id: "editor.preview",
  label: "Preview mode",
  blocks: [
    {
      kind: "subsection",
      heading: "Display",
      blocks: [
        { kind: "setting", setting: "preview.background" },
        { kind: "setting", setting: "preview.edge" },
      ],
    },
    {
      kind: "subsection",
      heading: "Video and audio",
      blocks: [
        { kind: "number", setting: "preview.audioDetailsLimitMB" },
        { kind: "number", setting: "preview.coverArtLimitMB" },
      ],
    },
  ],
};

const described: Section = {
  id: "general.sidebarRows",
  label: "New items",
  description: 'What the "+" button on a page, folder, or project creates.',
  blocks: [
    { kind: "setting", setting: "pages.plusClick" },
    { kind: "setting", setting: "preview.background" },
  ],
};

const snapshot: SettingsSnapshot = {
  status: "ok",
  revision: "0".repeat(64),
  client: "web",
  values: { ...DEFAULT_SETTING_VALUES },
  sources: { ...DEFAULT_SETTING_SOURCES },
  issues: [],
};

const meta = {
  title: "Settings/SettingsSection",
  tags: ["autodocs"],
  component: SettingsSection,
  args: { section: plain, headingRef: () => {} },
  parameters: {
    docs: {
      description: {
        component:
          "One section of a Settings category page: its heading with a divider under it, an optional description, then its blocks from `settings-categories.tsx`: setting rows, switch rows, pattern lists, groups (such as one icon pack, headed by its first row, with its subsections indented under it), and subsections with a smaller heading, a description, and setting rows indented under the heading. A collapsible subsection starts collapsed: it is a shadcn Collapsible whose heading is the trigger, with `aria-expanded`, and its content unmounts while closed. A subsection without content is a placeholder. A row with no description of its own is described by the section's description.",
      },
    },
  },
} satisfies Meta<typeof SettingsSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A group with a placeholder subsection. */
export const Plain: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("region", { name: "Icons" })).toBeVisible();
    // A group has no heading of its own: its first row heads it.
    await expect(canvas.queryByRole("heading", { name: "File icon pack" })).toBeNull();
    await expect(canvas.getByText("File icon overrides are coming later.")).toBeVisible();
  },
};

export const Collapsible: Story = {
  args: { section: collapsible },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const disclosure = canvas.getByRole("button", { name: "Icon overrides" });
    await expect(disclosure).toHaveAttribute("aria-expanded", "false");
    await expect(canvas.queryByText(/grouped by role/)).toBeNull();
    await userEvent.click(disclosure);
    await expect(disclosure).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByRole("group", { name: "Icon overrides" })).toBeVisible();
  },
};

/** Subsections' headings over their setting rows: choices and number fields. */
export const WithSettingRows: Story = {
  args: { section: withRows },
  decorators: [withSettings({ connection: "live", snapshot, ready: true })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const display = canvas.getByRole("region", { name: "Display" });
    const background = within(display).getByRole("radiogroup", { name: "Preview background" });
    await expect(within(background).getByRole("radio", { name: "Page" })).toBeChecked();
    const edge = within(display).getByRole("radiogroup", { name: "Preview edge" });
    await expect(within(edge).getByRole("radio", { name: "Shadow" })).toBeChecked();
    const media = canvas.getByRole("region", { name: "Video and audio" });
    await expect(
      within(media).getByRole("spinbutton", { name: "Audio details limit" }),
    ).toHaveValue(16);
    await expect(within(media).getByRole("spinbutton", { name: "Cover art limit" })).toHaveValue(5);
  },
};

/** A section's description, which also describes each row that has none of its own. */
export const WithDescription: Story = {
  args: { section: described },
  decorators: [withSettings({ connection: "live", snapshot, ready: true })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const line = 'What the "+" button on a page, folder, or project creates.';
    await expect(canvas.getByText(line)).toBeVisible();
    await expect(canvas.getByRole("combobox", { name: "Pages" })).toHaveAccessibleDescription(line);
    // A row with its own description keeps it.
    await expect(
      canvas.getByRole("radiogroup", { name: "Preview background" }),
    ).not.toHaveAccessibleDescription(line);
  },
};
