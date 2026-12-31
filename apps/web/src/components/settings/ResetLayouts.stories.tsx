import type { NidoSettings, SettingKey } from "@nido/core/settings-contract";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { demoAnswers } from "@/demo/demo-answers";
import { SettingsContext } from "@/settings/settings-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { demoItem } from "../../../.storybook/demo-items";
import { ResetFolderLayouts, ResetPageLayouts } from "./ResetLayouts";

const withFolderLayouts = (folders: NidoSettings["contents.folderLayouts"]) =>
  withSettings({ "contents.folderLayouts": folders }, "contents.folderLayouts");

/** Settings in which some folders or pages have their own layout. */
function withSettings(own: Partial<NidoSettings>, key: SettingKey): Decorator {
  return (Story) => (
    <SettingsContext.Provider
      value={{
        connection: "live",
        ready: true,
        snapshot: {
          status: "ok",
          revision: "0".repeat(64),
          client: "web",
          values: { ...DEFAULT_SETTING_VALUES, ...own },
          sources: { ...DEFAULT_SETTING_SOURCES, [key]: "file" },
          issues: [],
        },
      }}
    >
      <section className="p-6">
        <Story />
      </section>
    </SettingsContext.Provider>
  );
}

const meta = {
  title: "Settings/ResetLayouts",
  component: ResetFolderLayouts,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Layout's Reset selections, beside its note in Settings › Editor › Contents mode. Shown only while a folder has its own layout. It opens a dialog listing each such folder by Nest, path inside the Nest (Top folder for a Nest's top) and layout, read from the demo answers; a folder whose item no longer exists shows Missing. Reset all removes every folder's own layout, so they follow the Layout setting again; Cancel changes nothing. `ResetPageLayouts` does the same for pages with their own property layout, beside Property layout's note in Settings › Pages › Page mode.",
      },
      story: { inline: false, height: "28rem" },
    },
  },
} satisfies Meta<typeof ResetFolderLayouts>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Three folders with their own layout: the Nest's top, a folder, and one that's gone. */
export const ListsTheFolders: Story = {
  decorators: [
    withFolderLayouts({
      [demoAnswers.nest.id]: "list",
      [demoItem("resources/samples").id ?? ""]: "list",
      "01900000-0000-7000-8000-0000000000ff": "grid",
    }),
  ],
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Reset selections" }));
    const dialog = await screen.findByRole("dialog", { name: "Reset selections" });
    await waitFor(() => expect(within(dialog).getByText("resources/samples")).toBeVisible());
    await expect(within(dialog).getByText("Top folder")).toBeVisible();
    await expect(within(dialog).getByText("Missing")).toBeVisible();
    await expect(within(dialog).getByRole("button", { name: "Reset all" })).toBeEnabled();
    // Cancel comes last and starts with focus, so Enter resets nothing.
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

/** Pages with their own property layout. */
export const ListsThePages: Story = {
  decorators: [
    withSettings(
      {
        "pages.ownPropertyLayouts": {
          [demoItem("resources/manual-page").id ?? ""]: "compact",
          "01900000-0000-7000-8000-0000000000ff": "hidden",
        },
      },
      "pages.ownPropertyLayouts",
    ),
  ],
  render: () => <ResetPageLayouts />,
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Reset selections" }));
    const dialog = await screen.findByRole("dialog", { name: "Reset selections" });
    await waitFor(() => expect(within(dialog).getByText("resources/manual-page")).toBeVisible());
    await expect(within(dialog).getByText("Compact")).toBeVisible();
  },
};

/** No folder has its own layout, so there's nothing to reset. */
export const NothingToReset: Story = {
  decorators: [withFolderLayouts({})],
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole("button", { name: "Reset selections" }),
    ).toBeNull();
  },
};
