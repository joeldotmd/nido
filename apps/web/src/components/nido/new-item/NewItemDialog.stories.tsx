import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { StoryRouter, withWorkspace } from "../../../../.storybook/story-router";
import { NewItemDialog } from "./NewItemDialog";

const onOpenChange = fn();

/** The create route refuses every name as taken. */
const nameTaken = [
  http.post("/v1/nests/:nestId/items/create", () =>
    HttpResponse.json(
      {
        error: {
          code: "name-taken",
          message: "Unable to create `tickets`: the name is taken",
          existing: "folder",
        },
      },
      { status: 409 },
    ),
  ),
];

const meta = {
  title: "Nido/New item/NewItemDialog",
  tags: ["autodocs"],
  component: NewItemDialog,
  parameters: {
    // The dialog's answers belong to the page, so each story gets its own frame on Docs.
    docs: {
      story: { inline: false, height: "320px" },
      description: {
        component:
          "Asks for a new folder's or file's name when New folder or New file is chosen outside the Explorer, such as from Contents' +. Its title says what it makes; Enter or Create makes the item in its folder and opens it; Escape, Cancel or Close makes nothing. A name with a `/`, or one the create route refuses, says why under the field and keeps the dialog open.",
      },
    },
  },
  decorators: [
    (Story) => (
      <StoryRouter address="/">
        <Story />
      </StoryRouter>
    ),
    withWorkspace,
  ],
  args: {
    naming: { kind: "folder", folder: { path: "inbox", seen: null } },
    open: true,
    onOpenChange,
    returnFocus: null,
  },
  beforeEach: () => {
    onOpenChange.mockClear();
  },
} satisfies Meta<typeof NewItemDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const dialogNamed = (name: string) => within(document.body).findByRole("dialog", { name });

/** New folder: the Name field has focus, and Create waits for a name. */
export const Folder: Story = {
  play: async () => {
    const dialog = await dialogNamed("New folder");
    const field = within(dialog).getByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    await expect(within(dialog).getByRole("button", { name: "Create" })).toBeDisabled();
    const buttons = within(dialog)
      .getAllByRole("button")
      .map((button) => button.textContent);
    await expect(buttons).toEqual(["Create", "Cancel", "Close"]);
  },
};
export const FolderDark: Story = { ...Folder, globals: { theme: "dark" } };

/** New file, the same dialog with its own title. */
export const File: Story = {
  args: { naming: { kind: "file", folder: { path: "inbox", seen: null } } },
  play: async () => {
    await dialogNamed("New file");
  },
};
export const FileDark: Story = { ...File, globals: { theme: "dark" } };

/** On a phone, the buttons stack, in the same order. */
export const Phone: Story = {
  ...Folder,
  globals: { viewport: { value: "phone" } },
};
export const PhoneDark: Story = { ...Phone, globals: { ...Phone.globals, theme: "dark" } };

/** A `/` in the name says why under the field, and Create can't be pressed. */
export const NameWithSlash: Story = {
  play: async () => {
    const dialog = await dialogNamed("New folder");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "a/b");
    const alert = await within(dialog).findByRole("alert");
    await expect(alert).toHaveTextContent("A name can't contain /.");
    await expect(within(dialog).getByRole("button", { name: "Create" })).toBeDisabled();
  },
};
export const NameWithSlashDark: Story = { ...NameWithSlash, globals: { theme: "dark" } };

/** A taken name: the create route's reason shows under the field, and the dialog stays open. */
export const NameTaken: Story = {
  parameters: { demoHandlers: nameTaken },
  play: async () => {
    const dialog = await dialogNamed("New folder");
    const field = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.type(field, "tickets{Enter}");
    const alert = await within(dialog).findByRole("alert");
    await expect(alert).toHaveTextContent("A folder with this name already exists in “inbox”.");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(onOpenChange).not.toHaveBeenCalled();
    // Typing again clears it.
    await userEvent.type(field, "-2");
    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull());
  },
};
export const NameTakenDark: Story = { ...NameTaken, globals: { theme: "dark" } };

/** Escape closes it, and nothing is made. */
export const Escape: Story = {
  play: async () => {
    const dialog = await dialogNamed("New folder");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "tickets");
    await userEvent.keyboard("{Escape}");
    await expect(onOpenChange).toHaveBeenCalledWith(false);
  },
};
