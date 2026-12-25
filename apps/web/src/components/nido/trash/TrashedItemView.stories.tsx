import type { TrashListItem } from "@nido/core/content-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { demoAnswers } from "@/demo/demo-answers";
import { demoNestParam, NidoAppStory } from "../../../../.storybook/story-router";

const entryId = "0193a000-0000-7000-8000-000000000001";

const entry = (fields: Partial<TrashListItem> & Pick<TrashListItem, "name" | "path">) =>
  ({
    id: entryId,
    kind: "page",
    role: null,
    chat: null,
    trashedAt: "2026-12-06T09:14:00.000Z",
    expiresAt: null,
    size: 1_200,
    items: null,
    pages: 0,
    projects: 0,
    damaged: false,
    ...fields,
  }) satisfies TrashListItem;

/**
 * The trash holds `trashed`. Reads from its entry get the demo's answers for the same path, as if
 * the item were still there.
 */
const holding = (trashed: TrashListItem) => ({
  demoHandlers: [
    http.get("/v1/nests/:nestId/trash", ({ params }) =>
      HttpResponse.json({ nestId: params.nestId, retention: "30-days", entries: [trashed] }),
    ),
  ],
});

const page = entry({ name: "health", path: "areas/health" });
const folder = entry({ name: "inbox", path: "inbox", kind: "container", size: null, items: 3 });

const meta = {
  title: "Nido/TrashedItemView",
  tags: ["autodocs"],
  component: NidoAppStory,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A trashed item in the whole app, opened from the Trash in a tab on its entry: its contents as usual, read-only, under the red bar with Restore. More actions has only Copy link, Download and View details. A folder lists what's in it, in rows that open nothing.",
      },
      story: { inline: false, height: "40rem" },
    },
    ...holding(page),
  },
  args: { address: `/n/${demoNestParam}/trash/${entryId}` },
  // The sidebar's open folders are kept in this browser: each story starts with none open.
  beforeEach: () => {
    localStorage.removeItem(`nido.openFolders.${demoAnswers.nest.id}`);
  },
} satisfies Meta<typeof NidoAppStory>;

export default meta;
type Story = StoryObj<typeof meta>;

const loaded = { timeout: 5000 };
const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };

/** Cards 16B and 30: a Page under the bar, which says it's in the trash. */
export const Page: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const bar = await canvas.findByRole("status", { name: "Trash" }, loaded);
    await expect(bar).toHaveTextContent("This item is in the trash.");
    await expect(
      await canvas.findByRole("heading", { level: 1, name: "Health" }, loaded),
    ).toBeVisible();
    await expect(await canvas.findByText("Sleep and exercise.", {}, loaded)).toBeVisible();
    await expect(await within(bar).findByRole("button", { name: "Restore" }, loaded)).toBeVisible();
  },
};
export const PageDark: Story = { ...Page, ...dark };
export const PagePhone: Story = { ...Page, ...phone };
export const PagePhoneDark: Story = { ...Page, globals: { ...phone.globals, theme: "dark" } };

/** Card 34: More actions keeps the three that only read. */
export const MoreActions: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText("Sleep and exercise.", {}, loaded);
    // Usable once the item is in. Looked up on each try, as the button may be drawn again.
    const more = await waitFor(() => {
      const button = canvas.getByRole("button", { name: "More actions" });
      expect(button.closest("[inert]")).toBeNull();
      return button;
    }, loaded);
    await userEvent.click(more);
    const menu = await within(document.body).findByRole("menu", {}, loaded);
    await expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Copy link", "Download", "View details"]);
  },
};
export const MoreActionsDark: Story = { ...MoreActions, ...dark };
export const MoreActionsPhone: Story = { ...MoreActions, ...phone };

/**
 * Card 24: a trashed folder lists what's in it, in rows that open nothing and have no menu. On a
 * phone, each row has its size and date under its name.
 */
export const Folder: Story = {
  parameters: holding(folder),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("status", { name: "Trash" }, loaded);
    // Scope the lookup to folder rows because the sidebar can display the same name.
    const row = await waitFor(() => {
      const found = canvas
        .getAllByText("notes.log")
        .map((name) => name.closest("tr[data-drop-path], li"))
        .find((element) => element !== null);
      expect(found).toBeDefined();
      return found!;
    }, loaded);
    await expect(row).toBeVisible();
    await expect(within(row.closest("table, ul")!).queryAllByRole("link")).toEqual([]);
  },
};
export const FolderDark: Story = { ...Folder, ...dark };
export const FolderPhone: Story = { ...Folder, ...phone };
