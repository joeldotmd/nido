import type { Meta, StoryObj } from "@storybook/react-vite";
import { http } from "msw";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { Dialog } from "@nido/ui";
import { storyWorkspace, withWorkspace } from "../../../../.storybook/story-router";
import { NAME_HAS_SLASH } from "./move-sentences";
import { MoveDialogContent } from "./MoveDialogContent";

const meta = {
  title: "Nido/Move/MoveDialogContent",
  tags: ["autodocs"],
  component: MoveDialogContent,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The Move dialog, drawn from its state. It opens from an item's menu with the item's folder picked under Destination, and a new name is optional. Pressing Move closes it; the move's toast says how it goes. These stories also cover PlacePicker and FolderPicker; typing in the search field is in MoveDialog's stories.",
      },
    },
  },
  decorators: [
    (Story) => (
      <Dialog open>
        <Story />
      </Dialog>
    ),
    withWorkspace,
  ],
  args: {
    name: "notes.txt",
    onNameChange: fn(),
    folder: "resources/samples",
    onFolderChange: fn(),
    search: {
      query: "",
      onQuery: fn(),
      searching: false,
      found: null,
      error: null,
      retry: fn(),
      row: -1,
      choose: fn(),
    },
    canPick: () => true,
    fieldError: null,
    canMove: false,
    onMove: fn(),
    returnFocus: null,
  },
} satisfies Meta<typeof MoveDialogContent>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const dialog = () => within(document.body).getByRole("dialog", { name: "Move" });

/** As it opens: the item's folder is picked, and Move waits for another folder or name. */
export const Opened: Story = {
  play: async () => {
    const destination = await within(dialog()).findByRole("list", { name: "Destination" });
    const samples = await within(destination).findByRole("button", { name: "samples" });
    await expect(samples).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(samples).toHaveFocus());
    await expect(within(dialog()).getByRole("textbox", { name: "Name" })).toHaveValue("notes.txt");
    await expect(within(dialog()).getByRole("button", { name: "Move" })).toBeDisabled();
    const footer = within(dialog()).getByRole("button", { name: "Cancel" }).parentElement;
    await expect(
      within(footer ?? dialog())
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Move", "Cancel"]);
  },
};
export const OpenedDark: Story = { ...Opened, ...dark };

/** Holds the picked folder's listing until the story lets it through. */
let samplesListing = Promise.withResolvers<void>();

/**
 * The picked folder's listing arrives after it took focus, with no folders inside: its arrow goes
 * away, and it keeps focus.
 */
export const EmptyFolderKeepsFocus: Story = {
  loaders: [
    () => {
      samplesListing = Promise.withResolvers<void>();
    },
  ],
  parameters: {
    docs: { story: { inline: false, iframeHeight: 520 } },
    demoHandlers: [
      http.get("/v1/nests/:nestId/items", async ({ request }) => {
        if (new URL(request.url).searchParams.get("path") !== "resources/samples") return;
        await samplesListing.promise;
      }),
    ],
  },
  play: async () => {
    const destination = await within(dialog()).findByRole("list", { name: "Destination" });
    const samples = await within(destination).findByRole("button", { name: "samples" });
    await waitFor(() => expect(samples).toHaveFocus());
    const arrow = within(destination).getByRole("button", { name: "samples contents" });
    await expect(arrow).toHaveAttribute("aria-expanded", "true");
    samplesListing.resolve();
    await waitFor(() => expect(arrow).not.toBeInTheDocument());
    await expect(samples).toBeInTheDocument();
    await expect(samples).toHaveFocus();
  },
};

/** Pressing a folder picks it; its arrow opens it without picking it. */
export const PickFolder: Story = {
  play: async ({ args }) => {
    const destination = await within(document.body).findByRole("list", { name: "Destination" });
    await userEvent.click(await within(destination).findByRole("button", { name: "inbox" }));
    // The selected folder keeps the reading from the picker’s list.
    await expect(args.onFolderChange).toHaveBeenCalledWith(
      expect.objectContaining({ path: "inbox", seen: "demo.0" }),
    );
    const archive = within(destination).getByRole("button", { name: "archive contents" });
    await userEvent.click(archive);
    await expect(archive).toHaveAttribute("aria-expanded", "true");
    await expect(args.onFolderChange).toHaveBeenCalledOnce();
  },
};

/** Another folder picked: Move can be pressed. */
export const FolderPicked: Story = {
  args: { folder: "resources", canMove: true },
  play: async ({ args }) => {
    const resources = await within(dialog()).findByRole("button", { name: "resources" });
    await expect(resources).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Move" }));
    await expect(args.onMove).toHaveBeenCalledOnce();
  },
};
export const FolderPickedDark: Story = { ...FolderPicked, ...dark };

/** A new name in the same folder is a move too. */
export const NameChanged: Story = {
  args: { name: "meeting-notes.txt", canMove: true },
  play: async () => {
    await expect(within(dialog()).getByRole("button", { name: "Move" })).toBeEnabled();
  },
};

/** The Nest's top is a folder to pick too, drawn with the Nest's name and icon. */
export const NestTop: Story = {
  args: { name: "samples", folder: "." },
  play: async () => {
    const destination = await within(document.body).findByRole("list", { name: "Destination" });
    const [top] = within(destination).getAllByRole("button", { pressed: true });
    await expect(top).toHaveTextContent(storyWorkspace.nest.displayName);
  },
};

/** A `/` in the name: the field says why, and Move stays off. */
export const NameHasSlash: Story = {
  args: { name: "old/notes.txt", fieldError: NAME_HAS_SLASH },
  play: async () => {
    await expect(
      within(document.body).getByRole("textbox", { name: "Name" }),
    ).toHaveAccessibleDescription(/^A name can't contain \/ ?\.$/);
    await expect(within(dialog()).getByRole("button", { name: "Move" })).toBeDisabled();
  },
};
export const NameHasSlashDark: Story = { ...NameHasSlash, ...dark };

/** The folders are still loading. */
export const FoldersLoading: Story = {
  parameters: { demoState: "slow" },
  play: async () => {
    await expect(
      within(document.body).getByRole("status", { name: "Loading folders" }),
    ).toBeInTheDocument();
  },
};

/** The folders didn't load: the list says so, as the Explorer does. */
export const FoldersError: Story = {
  parameters: { demoState: "error" },
};
