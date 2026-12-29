import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { demoItem } from "../../../../.storybook/demo-items";
import { withWorkspace } from "../../../../.storybook/story-router";
import { MoveDialog } from "./MoveDialog";

const meta = {
  title: "Nido/Move/MoveDialog",
  tags: ["autodocs"],
  component: MoveDialog,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The Move dialog with its search. Typing swaps the folders for the places found: folders, and pages in folder form, each with its folder. The first one is picked until another is chosen, and emptying the field brings the folders back.",
      },
    },
  },
  decorators: [withWorkspace],
  args: {
    item: demoItem("resources/samples/notes.txt"),
    open: true,
    returnFocus: null,
    onOpenChange: fn(),
    onMove: fn(),
    onClosed: fn(),
  },
} satisfies Meta<typeof MoveDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const dialog = () => within(within(document.body).getByRole("dialog", { name: "Move" }));
const field = () => dialog().getByRole("textbox", { name: "Search pages and folders" });
const move = () => dialog().getByRole("button", { name: "Move" });

/** The first match is selected by default. The arrow keys change the destination. */
export const Found: Story = {
  play: async ({ args }) => {
    await userEvent.click(field());
    await userEvent.paste("notes");
    const list = await dialog().findByRole("listbox", { name: "Destination" });
    // Only places that can hold the file: no `notes.log` or `notes.txt`.
    const places = within(list).getAllByRole("option");
    await expect(places).toHaveLength(3);
    await expect(places[0]).toHaveAttribute("aria-selected", "true");
    await expect(move()).toBeEnabled();
    await userEvent.keyboard("{ArrowDown}");
    await expect(places[1]).toHaveAttribute("aria-selected", "true");
    await expect(field()).toHaveAttribute("aria-activedescendant", places[1]?.id);
    await userEvent.click(move());
    await expect(args.onMove).toHaveBeenCalledWith({
      folder: expect.objectContaining({ path: "projects/general-project/notes", seen: "demo.0" }),
      name: "notes.txt",
    });
  },
};

/** Search results with the first match selected. */
export const Typing: Story = {
  play: async () => {
    await userEvent.click(field());
    await userEvent.paste("notes");
    await dialog().findByRole("listbox", { name: "Destination" });
    await expect(move()).toBeEnabled();
  },
};
export const TypingDark: Story = { ...Typing, ...dark };

/** Clearing the search selects the clicked result in the tree. */
export const ChosenThenEmptied: Story = {
  play: async () => {
    await userEvent.click(field());
    await userEvent.paste("notes");
    const list = await dialog().findByRole("listbox", { name: "Destination" });
    const place = within(list).getAllByRole("option")[2];
    await expect(place).toHaveTextContent("resources");
    if (place) await userEvent.click(place);
    await expect(place).toHaveAttribute("aria-selected", "true");
    await expect(field()).toHaveFocus();
    await userEvent.clear(field());
    const tree = await dialog().findByRole("list", { name: "Destination" });
    await expect(await within(tree).findByRole("button", { name: "notes" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(move()).toBeEnabled();
  },
};

/** Clearing the search without choosing a result restores the previous folder. */
export const EmptiedKeepsFolder: Story = {
  play: async () => {
    await userEvent.click(field());
    await userEvent.paste("notes");
    await dialog().findByRole("listbox", { name: "Destination" });
    await userEvent.clear(field());
    const tree = await dialog().findByRole("list", { name: "Destination" });
    await expect(await within(tree).findByRole("button", { name: "samples" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(field()).toHaveValue("");
    await expect(field()).toHaveFocus();
    await expect(move()).toBeDisabled();
  },
};

/** Move is disabled when nothing matches. */
export const NoMatches: Story = {
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/items/search", () =>
        HttpResponse.json({ items: [], truncated: false }),
      ),
    ],
  },
  play: async () => {
    await userEvent.click(field());
    await userEvent.paste("trib");
    await dialog().findByText("No matches");
    await expect(move()).toBeDisabled();
  },
};
export const NoMatchesDark: Story = { ...NoMatches, ...dark };

/** The folder being moved stays closed and disabled. Search excludes it and its contents. */
export const MovingAFolder: Story = {
  args: { item: demoItem("resources") },
  play: async () => {
    const tree = await dialog().findByRole("list", { name: "Destination" });
    await waitFor(() =>
      expect(within(tree).getByRole("button", { name: "resources" })).toBeDisabled(),
    );
    await expect(within(tree).queryByRole("button", { name: "resources contents" })).toBeNull();
    await userEvent.click(field());
    await userEvent.paste("notes");
    const list = await dialog().findByRole("listbox", { name: "Destination" });
    // `resources/notes` is inside the folder being moved.
    await expect(within(list).getAllByRole("option")).toHaveLength(2);
  },
};
export const MovingAFolderDark: Story = { ...MovingAFolder, ...dark };
