import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import { MoveToDialog } from "./MoveToDialog";

const meta = {
  title: "Nido/Move/MoveToDialog",
  tags: ["autodocs"],
  component: MoveToDialog,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The window of “Move to…” in a block's menu: the Move dialog's search and tree, with every page in them. It opens at the block's own page, which can't be picked. A sentence says what will happen.",
      },
    },
  },
  decorators: [withWorkspace],
  args: {
    path: "inbox/quick-note.md",
    title: "Book the hotel",
    open: true,
    returnFocus: null,
    onOpenChange: fn(),
    onMove: fn(),
    onClosed: fn(),
  },
} satisfies Meta<typeof MoveToDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };
const phoneDark = { globals: { ...phone.globals, theme: "dark" } };

const dialog = () => within(screen.getByRole("dialog", { name: "Move to" }));
const move = () => dialog().getByRole("button", { name: "Move" });
const tree = () => dialog().findByRole("list", { name: "Move to" });
const row = async (name: string) => within(await tree()).findByRole("button", { name });
const search = async (words: string) => {
  await userEvent.click(dialog().getByRole("textbox", { name: "Search pages and folders" }));
  await userEvent.paste(words);
};

/**
 * Move is disabled and the preview is empty until a destination is selected. Only pages and
 * folders appear.
 */
export const NoDestinationSelected: Story = {
  play: async () => {
    await expect(await row("quick-note.md")).toBeDisabled();
    await expect(await row("tagged-note.md")).toBeEnabled();
    await expect(within(await tree()).queryByRole("button", { name: "notes.log" })).toBeNull();
    await expect((await tree()).querySelector("[aria-pressed=true]")).toBeNull();
    await expect(dialog().getByRole("status")).toBeEmptyDOMElement();
    await expect(move()).toBeDisabled();
  },
};
export const NoDestinationSelectedDark: Story = { ...NoDestinationSelected, ...dark };

/** The block goes at the end of a page. */
export const PagePicked: Story = {
  play: async ({ args }) => {
    await userEvent.click(await row("tagged-note.md"));
    await expect(dialog().getByRole("status")).toHaveTextContent(
      "This block will be added to the end of “tagged-note”.",
    );
    await userEvent.click(move());
    await expect(args.onMove).toHaveBeenCalledWith({
      place: expect.objectContaining({ path: "inbox/tagged-note.md", seen: "demo.0" }),
      asNewPage: false,
      name: "tagged-note",
    });
  },
};

/** The block becomes a new page in a folder. */
export const FolderPicked: Story = {
  play: async () => {
    await userEvent.click(await row("projects"));
    await expect(dialog().getByRole("status")).toHaveTextContent(
      "This block will become a new page titled “Book the hotel” in “projects”.",
    );
    await expect(move()).toBeEnabled();
  },
};
export const FolderPickedDark: Story = { ...FolderPicked, ...dark };

/** The window and list stay the same height whether the preview takes one line or two. */
export const ListStaysInPlace: Story = {
  play: async () => {
    await row("tagged-note.md");
    const window = (await tree()).closest<HTMLElement>("[role=dialog]")!;
    const sizes = async () => [window.offsetHeight, (await tree()).parentElement!.offsetHeight];
    const opened = await sizes();
    for (const name of ["tagged-note.md", "projects"]) {
      await userEvent.click(await row(name));
      await expect(dialog().getByRole("status")).not.toBeEmptyDOMElement();
      await expect(await sizes()).toEqual(opened);
    }
  },
};

/** The preview uses the Nest name and defaults to Untitled when the block has no title. */
export const NestRoot: Story = {
  args: { title: null },
  play: async () => {
    await userEvent.click(await row("Personal"));
    await expect(dialog().getByRole("status")).toHaveTextContent(
      "This block will become a new page titled “Untitled” in “Personal”.",
    );
  },
};

/** Only destinations that create a page need to wait for the title. */
export const WaitingForTitle: Story = {
  args: { title: undefined },
  play: async () => {
    await userEvent.click(await row("projects"));
    await expect(move()).toBeDisabled();
    await userEvent.click(await row("tagged-note.md"));
    await expect(move()).toBeEnabled();
  },
};

const collection = { fields: [], views: [], issues: [] };
const view = { name: "Table", layout: "table", filter: null, sort: [], group: null };
const table = { ...view, hiddenGroups: [], show: [] };

/** Wait for the Collection lookup before offering to create a page. */
export const CollectionPicked: Story = {
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/items/collection", () =>
        HttpResponse.json({
          collection,
          views: [table],
          view: table,
          run: {
            items: [],
            group: null,
            needsGroupField: false,
            dates: null,
            needsDateField: false,
          },
          issues: [],
        }),
      ),
    ],
  },
  play: async () => {
    await search("health");
    const sentence = "This block will become a new page titled “Book the hotel” in “Health”.";
    await dialog().findByText(sentence);
    await expect(move()).toBeEnabled();
  },
};

/** Search selects the first matching page or folder. */
export const SearchResults: Story = {
  play: async () => {
    await search("notes");
    const list = await dialog().findByRole("listbox", { name: "Move to" });
    await expect(within(list).getAllByRole("option")).toHaveLength(3);
    await dialog().findByText("This block will be added to the end of “Notes”.");
  },
};
export const SearchResultsDark: Story = { ...SearchResults, ...dark };

/** Search includes single-file pages and excludes the source page. */
export const SingleFilePageInSearch: Story = {
  args: { path: "areas/health" },
  play: async () => {
    await search("readme");
    await dialog().findByRole("option", { name: "README.md" });
    await userEvent.clear(dialog().getByRole("textbox"));
    await search("health");
    await dialog().findByText("No matches");
    await waitFor(() => expect(move()).toBeDisabled());
  },
};

/** On a phone the window fills the screen. */
export const Phone: Story = { ...FolderPicked, ...phone };
export const PhoneDark: Story = { ...FolderPicked, ...phoneDark };
export const PhoneSearchResults: Story = { ...SearchResults, ...phone };
export const PhoneListStaysInPlace: Story = { ...ListStaysInPlace, ...phone };
