import { bypassingWords } from "@nido/chats/client";
import { MessageBox } from "@nido/chats/screens";
import { composeStories, type Meta, type StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { styleTemplates } from "@nido/ui/style-templates";
import { drawnInStyle } from "../../../.storybook/drawn-in-style";
import { demoNestParam, NidoAppStory } from "../../../.storybook/story-router";
import * as installs from "../chats/AgentInstall.stories";
import { SettingsWindow } from "../settings/SettingsWindow";
import * as projectDialogs from "./new-item/NewProjectDialog.stories";
import * as clashes from "./upload/UploadClashDialog.stories";

const meta = {
  title: "Nido/Text levels",
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "These stories compare text sizes in all seven styles. Selecting an Explorer row should leave its text the same size. In Settings, a section name should be smaller than its category name.",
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

type Pair = { above: Element; below: Element; larger?: boolean };

/**
 * Report one line per style and pair that fails the size check. Some pairs need different sizes, so a
 * tie can fail too.
 */
function reversed(pairs: Record<string, Pair>): string[] {
  const size = (element: Element) => Number.parseFloat(getComputedStyle(element).fontSize);
  return styleTemplates.flatMap((style) =>
    drawnInStyle(style, () =>
      Object.entries(pairs).flatMap(([name, { above, below, larger = false }]) => {
        const [upper, lower] = [size(above), size(below)];
        return (larger ? upper > lower : upper >= lower)
          ? []
          : [`${style} — ${name} (got ${lower}px and ${upper}px)`];
      }),
    ),
  );
}

/** Wait for “inbox” to appear, then limit queries to the Explorer panel. */
async function explorerOf(canvasElement: HTMLElement) {
  const list = await within(canvasElement).findByRole("tabpanel", { name: "Explorer" }, loaded);
  await within(list).findByText("inbox", undefined, loaded);
  return within(list);
}

export const SidebarAndTabs: Story = {
  name: "Sidebar and tabs",
  render: () => <NidoAppStory address={`/n/${demoNestParam}`} />,
  play: async ({ canvasElement }) => {
    const explorer = await explorerOf(canvasElement);
    const selected = explorer.getByText("inbox");
    const row = explorer.getByText("projects");
    await userEvent.click(selected);
    await waitFor(
      () => expect(selected.closest("[data-nido-part]")).toHaveClass("text-selection-foreground"),
      loaded,
    );
    const tabs = within(canvasElement).getByRole("tablist", { name: "Open tabs" });
    const tab = await within(tabs).findByText("inbox", undefined, loaded);
    await expect(
      reversed({
        "Selected row must match the unselected row": { above: row, below: selected },
        "Unselected row must match the selected row": { above: selected, below: row },
        "Search text must be no larger than an Explorer row": {
          above: row,
          below: explorer.getByLabelText("Search files"),
        },
        "Tab name must be no larger than an Explorer row": { above: row, below: tab },
      }),
    ).toEqual([]);
  },
};

export const SidebarSearch: Story = {
  name: "Sidebar search",
  render: () => <NidoAppStory address={`/n/${demoNestParam}`} />,
  play: async ({ canvasElement }) => {
    const explorer = await explorerOf(canvasElement);
    await userEvent.type(explorer.getByLabelText("Search files"), "notes");
    const name = await explorer.findByText("notes.txt", undefined, loaded);
    await expect(
      reversed({
        "Folder path must be smaller than the file name": {
          above: name,
          below: explorer.getByText("resources/samples"),
          larger: true,
        },
      }),
    ).toEqual([]);
  },
};

export const NoMatches: Story = {
  name: "No matches",
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/items/search", () =>
        HttpResponse.json({ items: [], truncated: false }),
      ),
    ],
  },
  render: () => <NidoAppStory address={`/n/${demoNestParam}`} />,
  play: async ({ canvasElement }) => {
    const explorer = await explorerOf(canvasElement);
    await userEvent.type(explorer.getByLabelText("Search files"), "zebra");
    const message = await explorer.findByText("No matches", undefined, loaded);
    const row = within(canvasElement).getByText("Trash");
    await expect(
      reversed({ "“No matches” must be no larger than “Trash”": { above: row, below: message } }),
    ).toEqual([]);
  },
};

export const SettingsSidebar: Story = {
  name: "Settings sidebar and style cards",
  render: () => <SettingsWindow onClose={fn()} />,
  play: async () => {
    const dialog = within(await within(document.body).findByRole("dialog", { name: "Settings" }));
    const nav = within(dialog.getByRole("navigation", { name: "Settings categories" }));
    const category = nav.getByRole("button", { name: "Appearance" });
    await userEvent.click(category);
    const section = await nav.findByRole("button", { name: "Theme" });
    const cards = within(await dialog.findByRole("radiogroup", { name: "Style template" }));
    const card = within(cards.getByRole("radio", { name: "Soft" }).closest("label")!);
    const name = card.getByText("Soft");
    await expect(
      reversed({
        "Settings section must be smaller than its category": {
          above: category,
          below: section,
          larger: true,
        },
        "Selected category must be no larger than an unselected category": {
          above: nav.getByRole("button", { name: "Editor" }),
          below: category,
        },
        "Style name must be smaller than the setting title": {
          above: dialog.getByText("Style template", { selector: "p" }),
          below: name,
          larger: true,
        },
        "Style description must be smaller than the style name": {
          above: name,
          below: card.getByText(/shadcn/),
          larger: true,
        },
      }),
    ).toEqual([]);
  },
};

const { Default: NewProject } = composeStories(projectDialogs);
const { WithOthers } = composeStories(clashes);

export const ProjectDialog: Story = {
  name: "New project dialog",
  render: () => <NewProject />,
  play: async () => {
    const dialog = within(
      await within(document.body).findByRole("dialog", { name: "New project" }, loaded),
    );
    const title = dialog.getByRole("heading", { name: "New project" });
    const label = dialog.getByText("Location");
    const button = dialog.getByRole("button", { name: /Choose folder/ });
    const location = button.previousElementSibling;
    if (location === null) throw new Error("No location beside its button.");
    await expect(
      reversed({
        "Folder name must be no larger than the Location label": { above: label, below: location },
        "Location label must be no larger than the New project title": {
          above: title,
          below: label,
        },
      }),
    ).toEqual([]);
  },
};

export const NameTakenDialog: Story = {
  name: "File already exists dialog",
  render: () => <WithOthers />,
  play: async () => {
    const dialog = within(await within(document.body).findByRole("dialog", undefined, loaded));
    const title = dialog.getByRole("heading", { name: "File already exists" });
    const line = dialog.getByText(/already exists in/);
    await expect(
      reversed({
        "Message must be no larger than the “File already exists” title": {
          above: title,
          below: line,
        },
        "“Apply to all” label must be no larger than the message": {
          above: line,
          below: dialog.getByText("Apply to all 3 when possible"),
        },
      }),
    ).toEqual([]);
  },
};

const { NotInstalled } = composeStories(installs);

export const AgentsAndMessageBox: Story = {
  name: "Available agents and message box",
  render: () => (
    <div className="space-y-8 p-8">
      <NotInstalled />
      <MessageBox
        text=""
        onTextChange={fn()}
        placeholder="Message Fake agent"
        working={false}
        notice={bypassingWords("Fake agent")}
        pickerError={new Error("Couldn’t switch models.")}
        onSend={async () => {}}
        onStop={fn()}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole("textbox");
    await expect(
      reversed({
        "“Install an agent to get started.” must be smaller than “Available agents”": {
          above: canvas.getByRole("heading", { name: "Available agents" }),
          below: canvas.getByText("Install an agent to get started."),
          larger: true,
        },
        "“Not installed” must be smaller than the agent’s name": {
          above: canvas.getByText("Claude Agent", { selector: "[data-slot=install-row] *" }),
          below: canvas.getByText("Not installed", { selector: "[data-slot=install-row] *" }),
          larger: true,
        },
        "The error must be no larger than the text in the message box": {
          above: field,
          below: canvas.getByRole("alert"),
        },
        "The warning must be no larger than the text in the message box": {
          above: field,
          below: canvas.getByText(bypassingWords("Fake agent")),
        },
      }),
    ).toEqual([]);
  },
};
