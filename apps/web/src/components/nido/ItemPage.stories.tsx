import type { Meta, StoryObj } from "@storybook/react-vite";
import type { Decorator } from "@storybook/react-vite";
import { expect, fn, waitFor, within } from "storybook/test";
import { SettingsContext } from "@/settings/settings-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { storyWorkspace, withWorkspace } from "../../../.storybook/story-router";
import { ItemPage } from "./ItemPage";
import { WorkspaceContext, type WorkspaceTab } from "./workspace-context";

const meta = {
  title: "Nido/ItemPage",
  tags: ["autodocs"],
  component: ItemPage,
  parameters: {
    layout: "fullscreen",
    // A loading page must pass axe. Its placeholders fill past the scrolling area, which has
    // nothing to focus yet, so only the rule that a scrolling area holds something focusable is
    // off.
    a11y: {
      test: "error",
      config: { rules: [{ id: "scrollable-region-focusable", enabled: false }] },
    },
    docs: {
      description: {
        component:
          "An item's page while its details haven't arrived (`item` null): the page it will be, in the mode it will most likely show in. The Nest's crumb, the actions (not usable yet) and each mode's header show at once; the item's name is a placeholder as long as the address's title, unless memory or its open tab has it. The mode comes from `?mode=` or Core's guess from the address's kind and title: `p` a page, `d` Contents, a file by its name (`script-ts` Source, `sample-png` Preview). Contents loads in the folder's own layout (`loadingFolderKey`, a `folderLayoutKey`), else the Layout setting.",
      },
      story: { inline: false, height: "40rem" },
    },
  },
  args: {
    item: null,
    address: { kind: "p", title: "syntax-tour" },
    mode: undefined,
    onModeChange: fn(),
  },
  decorators: [
    (Story) => (
      <div className="bg-canvas h-[40rem]">
        <Story />
      </div>
    ),
    // The breadcrumbs read the workspace, for the Nest's icon.
    withWorkspace,
  ],
} satisfies Meta<typeof ItemPage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The Nest's crumb and the actions show at once; the actions can't be used yet. */
async function expectRealBar(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await expect(canvas.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(
    "Personal",
  );
  // Inert: in the page, but out of reach.
  await expect(canvasElement.querySelector('[aria-label="Favorite"]')?.closest("[inert]")).not.toBe(
    null,
  );
  await expect(canvas.queryByRole("alert")).toBeNull();
}

/** The page's one loading status says `text` once its placeholders show. */
async function expectStatus(canvasElement: HTMLElement, text: string) {
  await waitFor(() =>
    expect(
      within(canvasElement)
        .queryAllByRole("status")
        .filter((status) => status.textContent?.startsWith("Loading"))
        .map((status) => status.textContent),
    ).toEqual([text]),
  );
  await expect(canvasElement.querySelector('[aria-busy="true"]')).not.toBeNull();
}

/** An open tab for the item, which names it and its folders while it loads. */
const withTab =
  (tab: Omit<WorkspaceTab, "id" | "key" | "href">): Decorator =>
  (Story) => (
    <WorkspaceContext
      value={{ ...storyWorkspace, tabFor: (key) => ({ ...tab, id: key, key, href: "" }) }}
    >
      <Story />
    </WorkspaceContext>
  );

/** The placeholders fill the page's scrolling area, down to its bottom. */
async function expectFilled(canvasElement: HTMLElement) {
  const scroller = canvasElement.querySelector(".overflow-y-auto")!;
  const placeholders = scroller.querySelectorAll('[data-slot="text-skeleton"]');
  const last = placeholders[placeholders.length - 1]!;
  await expect(last.getBoundingClientRect().bottom).toBeGreaterThan(
    scroller.getBoundingClientRect().bottom,
  );
}

export const LoadingContents: Story = {
  args: { address: { kind: "d", title: "samples" } },
  play: async ({ canvasElement }) => {
    await expectRealBar(canvasElement);
    await expectStatus(canvasElement, "Loading folder");
    await expect(within(canvasElement).getByRole("button", { name: "Grid" })).toBeVisible();
    await expectFilled(canvasElement);
  },
};

/** The Nest's top folder: its name and icon are known, so its title is real. */
export const LoadingNestTop: Story = {
  args: { address: { path: ".", kind: "d" } },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("heading", { level: 1, name: "Personal" }),
    ).toBeVisible();
    await expectStatus(canvasElement, "Loading “Personal”");
  },
};

const listFolder = "01900000-0000-7000-8000-00000000000a";

/** A folder whose own layout is List loads as rows, though the Layout setting is Grid. */
export const LoadingContentsInItsOwnLayout: Story = {
  args: {
    address: { kind: "d", title: "samples" },
    loadingFolderKey: listFolder,
  },
  parameters: {
    // The list's Actions column has no visible header, loaded or not (`ContentsTableHeader`).
    a11y: {
      config: {
        rules: [
          { id: "scrollable-region-focusable", enabled: false },
          { id: "empty-table-header", enabled: false },
        ],
      },
    },
  },
  decorators: [
    (Story) => (
      <SettingsContext.Provider
        value={{
          connection: "live",
          ready: true,
          snapshot: {
            status: "ok",
            revision: "0".repeat(64),
            client: "web",
            values: {
              ...DEFAULT_SETTING_VALUES,
              "contents.folderLayouts": { [listFolder]: "list" },
            },
            sources: { ...DEFAULT_SETTING_SOURCES, "contents.folderLayouts": "file" },
            issues: [],
          },
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectStatus(canvasElement, "Loading folder");
    await expect(canvas.getByRole("button", { name: "List" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Rows in the list's table, not cards.
    await expect(await canvas.findByRole("table")).toBeVisible();
  },
};

export const LoadingPage: Story = {
  play: async ({ canvasElement }) => {
    await expectRealBar(canvasElement);
    await expectStatus(canvasElement, "Loading page");
    // No title above a Page, not even a placeholder, and no empty heading.
    await expect(within(canvasElement).queryByRole("heading")).toBeNull();
    await expectFilled(canvasElement);
  },
};

export const LoadingPreview: Story = {
  args: { address: { kind: "f", title: "sample-png" } },
  play: async ({ canvasElement }) => {
    await expectRealBar(canvasElement);
    await expectStatus(canvasElement, "Loading file");
  },
};

export const LoadingSource: Story = {
  args: { address: { kind: "f", title: "script-ts" } },
  play: async ({ canvasElement }) => {
    await expectRealBar(canvasElement);
    await expectStatus(canvasElement, "Loading file");
  },
};

/** With the item's open tab: its folders and name show for real, and the status names it. */
export const LoadingContentsNameKnown: Story = {
  args: { address: { id: "samples", kind: "d", title: "samples" } },
  decorators: [withTab({ label: "samples", kind: "container", path: "resources/samples" })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: "resources" })).toBeVisible();
    await expect(canvas.getByRole("heading", { level: 1, name: "samples" })).toBeVisible();
    await expectStatus(canvasElement, "Loading “samples”");
  },
};

export const LoadingPageNameKnown: Story = {
  args: { address: { id: "tour", kind: "p", title: "syntax-tour" } },
  decorators: [withTab({ label: "Syntax Tour", kind: "page", path: "resources/syntax-tour" })],
  play: async ({ canvasElement }) => {
    const crumbs = within(canvasElement).getByRole("navigation", { name: "Breadcrumb" });
    // The title its tab shows, as the last crumb.
    await expect(within(crumbs).getByText("Syntax Tour")).toHaveAttribute("aria-current", "page");
    // Nothing above the Page until it's in: its title comes with it.
    await expect(within(canvasElement).queryByRole("heading")).toBeNull();
    await expectStatus(canvasElement, "Loading “Syntax Tour”");
  },
};

/** The name says it's a PDF: the PDF viewer's frame, under the file's real icon and name. */
export const LoadingPreviewNameKnown: Story = {
  args: { address: { id: "pdf", kind: "f", title: "sample-pdf" } },
  decorators: [
    withTab({ label: "sample.pdf", kind: "file", path: "resources/samples/sample.pdf" }),
  ],
  play: async ({ canvasElement }) => {
    // Over the placeholder that fills the area, the title is for screen readers only.
    await expect(
      within(canvasElement).getByRole("heading", { level: 1, name: "sample.pdf" }),
    ).toHaveClass("sr-only");
    await expectStatus(canvasElement, "Loading “sample.pdf”");
  },
};

export const LoadingSourceNameKnown: Story = {
  args: { address: { id: "script", kind: "f", title: "script-ts" } },
  decorators: [withTab({ label: "script.ts", kind: "file", path: "resources/samples/script.ts" })],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("link", { name: "samples" })).toBeVisible();
    await expectStatus(canvasElement, "Loading “script.ts”");
  },
};
