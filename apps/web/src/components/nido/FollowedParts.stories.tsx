import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import {
  currentStyleTemplate,
  defaultStyleTemplate,
  isStyleTemplate,
} from "@nido/ui/style-templates";
import { measureFollowedParts } from "@nido/ui/style-test";
import { demoFolderItems } from "../../../.storybook/demo-items";
import { demoNestParam, NidoAppStory, withWorkspace } from "../../../.storybook/story-router";
import { StoryScroll } from "../../../.storybook/story-scroll";
import { SettingsWindow } from "../settings/SettingsWindow";
import { ContentsTable } from "./ContentsTable";

const meta = {
  title: "Nido/Followed parts",
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The style test for Nido's own parts, which aren't shadcn components: each follows the nearest shadcn part in the story's template, Luma, Rhea, Vega, Nova, Maia, Mira or Lyra (`followedParts` in `@nido/ui`'s `style-templates/parts.ts`), for the properties listed there. Sidebar rows follow shadcn's sidebar row, the activity bar's buttons its icon button, opened tabs its small button, the grid's cards its card, and a folder's list its table. Measured at desktop size: on a touch screen, small controls keep their touch size.",
      },
      story: { inline: false, height: "40rem" },
    },
  },
  globals: { viewport: { value: "desktop" } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

// The whole app loads its answers and icons first, which takes a few seconds on a busy runner.
const loaded = { timeout: 15_000 };

/**
 * Measures the page against the story's template (Storybook's Style switch): the page is drawn in
 * it, every listed part is found, and every value matches.
 */
async function expectFollows(parts: readonly string[], globals: Record<string, unknown>) {
  const template = isStyleTemplate(globals.styleTemplate)
    ? globals.styleTemplate
    : defaultStyleTemplate;
  expect(currentStyleTemplate()).toBe(template);
  await waitFor(() => {
    const found = new Set(
      [...document.querySelectorAll("[data-nido-part]")].map((element) =>
        element.getAttribute("data-nido-part"),
      ),
    );
    expect(parts.filter((part) => !found.has(part.split(" ")[0] ?? ""))).toEqual([]);
  }, loaded);
  // Without focus, so no focus ring is measured: Nido keeps its own.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const { parts: measured, differences } = measureFollowedParts(document.body, template);
  const found: ReadonlySet<string> = measured;
  expect(parts.filter((part) => !found.has(part))).toEqual([]);
  expect(differences).toEqual([]);
}

/** The whole app on the Nest's top: the Explorer's rows, the activity bar, a tab and the grid. */
export const Workspace: Story = {
  render: () => <NidoAppStory address={`/n/${demoNestParam}`} />,
  play: async ({ canvasElement, globals }) => {
    await within(canvasElement).findByRole("heading", { name: "Personal" }, loaded);
    await expectFollows(["sidebar-row", "activity-bar-button", "tab", "contents-card"], globals);
  },
};

/** A folder's list: its header row and its rows. */
export const List: Story = {
  decorators: [withWorkspace],
  render: () => (
    <StoryScroll>
      {(scrollRef) => (
        <div className="p-8">
          <ContentsTable
            items={demoFolderItems("resources")}
            scrollRef={scrollRef}
            onShowDetails={fn()}
          />
        </div>
      )}
    </StoryScroll>
  ),
  play: ({ globals }) => expectFollows(["list-head", "list-cell"], globals),
};

/** The Settings sidebar: its categories, and the sections under the selected one. */
export const SettingsSidebar: Story = {
  name: "Settings sidebar",
  render: () => <SettingsWindow onClose={fn()} />,
  play: async ({ globals }) => {
    const dialog = await within(document.body).findByRole("dialog", { name: "Settings" });
    // Appearance has sections, so its rows show under it.
    await userEvent.click(await within(dialog).findByRole("button", { name: "Appearance" }));
    await within(dialog).findByRole("button", { name: "Theme" });
    await expectFollows(["sidebar-row", "sidebar-row size=sm"], globals);
  },
};

// The same stories in Rhea: each sets the Style switch, as the toolbar does.
const rhea = { styleTemplate: "rhea" };

export const WorkspaceRhea: Story = { ...Workspace, name: "Workspace, Rhea", globals: rhea };
export const ListRhea: Story = { ...List, name: "List, Rhea", globals: rhea };
export const SettingsSidebarRhea: Story = {
  ...SettingsSidebar,
  name: "Settings sidebar, Rhea",
  globals: rhea,
};

// And in Maia.
const maia = { styleTemplate: "maia" };

export const WorkspaceMaia: Story = { ...Workspace, name: "Workspace, Maia", globals: maia };
export const ListMaia: Story = { ...List, name: "List, Maia", globals: maia };
export const SettingsSidebarMaia: Story = {
  ...SettingsSidebar,
  name: "Settings sidebar, Maia",
  globals: maia,
};

// And in Vega and Nova.
const vega = { styleTemplate: "vega" };

export const WorkspaceVega: Story = { ...Workspace, name: "Workspace, Vega", globals: vega };
export const ListVega: Story = { ...List, name: "List, Vega", globals: vega };
export const SettingsSidebarVega: Story = {
  ...SettingsSidebar,
  name: "Settings sidebar, Vega",
  globals: vega,
};

const nova = { styleTemplate: "nova" };

export const WorkspaceNova: Story = { ...Workspace, name: "Workspace, Nova", globals: nova };
export const ListNova: Story = { ...List, name: "List, Nova", globals: nova };
export const SettingsSidebarNova: Story = {
  ...SettingsSidebar,
  name: "Settings sidebar, Nova",
  globals: nova,
};

// And in Mira.
const mira = { styleTemplate: "mira" };

export const WorkspaceMira: Story = { ...Workspace, name: "Workspace, Mira", globals: mira };
export const ListMira: Story = { ...List, name: "List, Mira", globals: mira };
export const SettingsSidebarMira: Story = {
  ...SettingsSidebar,
  name: "Settings sidebar, Mira",
  globals: mira,
};

// And in Lyra.
const lyra = { styleTemplate: "lyra" };

export const WorkspaceLyra: Story = { ...Workspace, name: "Workspace, Lyra", globals: lyra };
export const ListLyra: Story = { ...List, name: "List, Lyra", globals: lyra };
export const SettingsSidebarLyra: Story = {
  ...SettingsSidebar,
  name: "Settings sidebar, Lyra",
  globals: lyra,
};
