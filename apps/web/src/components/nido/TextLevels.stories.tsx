import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import {
  styleTemplateAttribute,
  styleTemplates,
  type StyleTemplate,
} from "@nido/ui/style-templates";
import { demoNestParam, NidoAppStory } from "../../../.storybook/story-router";
import { SettingsWindow } from "../settings/SettingsWindow";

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
  const root = document.documentElement;
  const before = root.getAttribute(styleTemplateAttribute);
  // Disable transitions so the browser reports the new style’s text size immediately. Otherwise it can
  // still report the previous size.
  const still = document.createElement("style");
  still.textContent = "* { transition: none !important; }";
  document.head.append(still);
  const size = (element: Element) => Number.parseFloat(getComputedStyle(element).fontSize);
  const check = (style: StyleTemplate) => {
    root.setAttribute(styleTemplateAttribute, style);
    return Object.entries(pairs).flatMap(([name, { above, below, larger = false }]) => {
      const [upper, lower] = [size(above), size(below)];
      return (larger ? upper > lower : upper >= lower)
        ? []
        : [`${style} — ${name} (got ${lower}px and ${upper}px)`];
    });
  };
  try {
    return styleTemplates.flatMap(check);
  } finally {
    still.remove();
    if (before === null) root.removeAttribute(styleTemplateAttribute);
    else root.setAttribute(styleTemplateAttribute, before);
  }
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
