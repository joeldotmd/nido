import type { NidoSettings, SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { SortOrderSetting } from "./SortOrderSetting";
import { withConnection, withFetch, withSettings } from "../../../.storybook/settings-state";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

function live(values: Partial<NidoSettings> = {}): SettingsStreamState {
  const snapshot: SettingsSnapshot = {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, ...values },
    sources: { ...DEFAULT_SETTING_SOURCES },
    issues: [],
  };
  return { connection: "live", snapshot, ready: true };
}

const saved = new Response("{}", { status: 200 });

const meta = {
  title: "Settings/SortOrderSetting",
  tags: ["autodocs"],
  component: SortOrderSetting,
  args: { settingKey: "explorer.sortOrder" },
  render: (args) => (
    <div className="max-w-2xl">
      <SortOrderSetting {...args} />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Settings window → Features → Explorer › Sorting and Pages › Pages list: one setting row per part of the sort order, Sort by, Order and (for the Explorer) Folders, each with Core's title and description (`SORT_ORDER_FIELD_TEXT`) and a shadcn Select on the right with Core's choices (`SORT_ORDER_CHOICES`). Each dropdown is named by its row's title and described by its description. Opening one closes any other. Choosing a value, by pointer or keyboard, saves the whole order through `PATCH /v1/settings` at once (the API keeps sort orders shared, not in the Web's block); the new value shows until the stream brings it back. A failed save shows the reason and goes back to the file's value. Until the first snapshot, the dropdowns' shapes stand in for it; while settings can't be saved, they're disabled and point to the window's one banner.",
      },
    },
  },
} satisfies Meta<typeof SortOrderSetting>;

export default meta;
type Story = StoryObj<typeof meta>;

const request = (order: object) => ({
  method: "PATCH",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ set: { "explorer.sortOrder": order }, client: "web" }),
});

export const Default: Story = {
  decorators: [withSettings(live())],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const sortBy = canvas.getByRole("combobox", { name: "Sort by" });
    await expect(sortBy).toHaveAccessibleDescription(
      "Order files and folders in the Explorer and Contents mode.",
    );
    await expect(sortBy).toHaveTextContent("Name");
    await expect(canvas.getByRole("combobox", { name: "Order" })).toHaveAccessibleDescription(
      "Sort A to Z, newest first, or the reverse.",
    );
    await expect(canvas.getByRole("combobox", { name: "Order" })).toHaveTextContent("A to Z");
    await expect(canvas.getByRole("combobox", { name: "Folders" })).toHaveAccessibleDescription(
      "Show folders before files, after them, or mixed in with them.",
    );
    await expect(canvas.getByRole("combobox", { name: "Folders" })).toHaveTextContent("First");
  },
};

/** The pages list's order: Sort by and Order only, with its own value and descriptions. */
export const PagesList: Story = {
  args: { settingKey: "pages.sortOrder" },
  decorators: [
    withSettings(live({ "pages.sortOrder": { by: "modified", direction: "descending" } })),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const sortBy = canvas.getByRole("combobox", { name: "Sort by" });
    await expect(sortBy).toHaveAccessibleDescription(
      "Order pages and their folder groups by name, date, kind, or size.",
    );
    await expect(sortBy).toHaveTextContent("Date modified");
    await expect(canvas.getByRole("combobox", { name: "Order" })).toHaveTextContent("Newest first");
    await expect(canvas.queryByRole("combobox", { name: "Folders" })).not.toBeInTheDocument();
  },
};

/** Still connecting: the dropdowns' shapes wait for the first snapshot, with no loading text. */
export const Connecting: Story = {
  decorators: [withSettings({ connection: "connecting", snapshot: null, ready: false })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Sort by")).toBeVisible();
    await expect(canvas.getByText("Folders")).toBeVisible();
    await expect(canvas.queryByRole("combobox")).not.toBeInTheDocument();
    const fields = canvasElement.querySelectorAll("[data-slot=select-trigger]");
    await expect(fields).toHaveLength(3);
    for (const field of fields) await expect(field).toHaveAttribute("inert");
  },
};

/**
 * One menu at a time, with a pointer: opening Order, then clicking Folders' dropdown, leaves only
 * Folders' menu open, and its options show the pointer cursor.
 */
export const OneMenuAtATime: Story = {
  decorators: [withSettings(live())],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    // An open menu hides the rest of the page from screen readers, so find Folders first.
    const folders = canvas.getByRole("combobox", { name: "Folders" });
    await userEvent.click(canvas.getByRole("combobox", { name: "Order" }));
    const zToA = await body.findByRole("option", { name: "Z to A" });
    await waitFor(() => expect(zToA).toBeVisible());
    // An open list keeps the pointer off the page, but a real mouse still clicks there, so this
    // click skips the pointer check.
    const mouse = userEvent.setup({ pointerEventsCheck: 0 });
    await mouse.click(folders);
    await waitFor(() =>
      expect(body.queryByRole("option", { name: "Z to A" })).not.toBeInTheDocument(),
    );
    await expect(body.queryAllByRole("listbox").length).toBeLessThanOrEqual(1);
    if (body.queryByRole("listbox") === null) await mouse.click(folders);
    const option = await body.findByRole("option", { name: "Last" });
    await waitFor(() => expect(option).toBeVisible());
    await expect(body.getAllByRole("listbox")).toHaveLength(1);
    await expect(getComputedStyle(option).cursor).toBe("pointer");
    await userEvent.keyboard("{Escape}");
  },
};

/** Choosing a value saves the whole order with only that field changed. */
export const ChoosingSavesTheWholeOrder: Story = {
  decorators: [withSettings(live())],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("combobox", { name: "Sort by" }));
    await userEvent.click(await body.findByRole("option", { name: "Date modified" }));
    await waitFor(() =>
      expect(body.queryByRole("option", { name: "Date modified" })).not.toBeInTheDocument(),
    );
    await expect(globalThis.fetch).toHaveBeenLastCalledWith(
      "/v1/settings",
      request({ by: "modified", direction: "ascending", folders: "first" }),
    );
    await userEvent.click(canvas.getByRole("combobox", { name: "Order" }));
    await userEvent.click(await body.findByRole("option", { name: "Newest first" }));
    await waitFor(() =>
      expect(body.queryByRole("option", { name: "Newest first" })).not.toBeInTheDocument(),
    );
    await expect(globalThis.fetch).toHaveBeenLastCalledWith(
      "/v1/settings",
      request({ by: "modified", direction: "descending", folders: "first" }),
    );
    await userEvent.click(canvas.getByRole("combobox", { name: "Folders" }));
    await userEvent.click(await body.findByRole("option", { name: "Mixed with files" }));
    await waitFor(() =>
      expect(body.queryByRole("option", { name: "Mixed with files" })).not.toBeInTheDocument(),
    );
    await expect(globalThis.fetch).toHaveBeenLastCalledWith(
      "/v1/settings",
      request({ by: "modified", direction: "descending", folders: "mixed" }),
    );
  },
};

/** Tab reaches each dropdown in order; Enter opens it, the arrows move and Enter picks. */
export const KeyboardOperation: Story = {
  decorators: [withSettings(live())],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole("combobox", { name: "Sort by" })).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole("combobox", { name: "Order" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    const body = within(canvasElement.ownerDocument.body);
    await body.findByRole("option", { name: "Z to A" });
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(globalThis.fetch).toHaveBeenCalledWith(
      "/v1/settings",
      request({ by: "name", direction: "descending", folders: "first" }),
    );
  },
};

/** The save request fails: the reason shows and the dropdown goes back to the file's value. */
export const SaveFails: Story = {
  decorators: [withSettings(live())],
  beforeEach: withFetch(async () => {
    throw new TypeError("Failed to fetch");
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("combobox", { name: "Folders" }));
    await userEvent.click(await body.findByRole("option", { name: "Mixed with files" }));
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "Unable to connect to the server. Your change may not have been saved.",
      ),
    );
    await expect(canvas.getByRole("combobox", { name: "Folders" })).toHaveTextContent("First");
    await expect(canvas.getByRole("combobox", { name: "Folders" })).toHaveAccessibleDescription(
      expect.stringContaining("Unable to connect to the server."),
    );
  },
};

/** The API went away: the last value shows, disabled, with the reason next to it. */
export const Offline: Story = {
  decorators: [withSettings({ ...live(), connection: "offline" })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const name of ["Sort by", "Order", "Folders"]) {
      await expect(canvas.getByRole("combobox", { name })).toBeDisabled();
    }
    await expect(canvas.getByRole("combobox", { name: "Sort by" })).toHaveTextContent("Name");
    await expect(canvas.getByRole("combobox", { name: "Sort by" })).toHaveAccessibleDescription(
      expect.stringContaining("Unable to connect to the server."),
    );
  },
};

/** No API before the first snapshot: the value is unknown, so only shapes show. */
export const OfflineBeforeTheFirstSnapshot: Story = {
  decorators: [withSettings({ connection: "offline", snapshot: null, ready: true })],
  beforeEach: withConnection("unreachable"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The page's connection notice says it; here, only screen readers read the reason.
    await expect(canvas.getByRole("alert")).toHaveTextContent("Unable to connect to the server.");
    await expect(canvas.getByRole("alert")).toHaveClass("sr-only");
    await expect(canvas.queryByRole("combobox")).not.toBeInTheDocument();
  },
};
