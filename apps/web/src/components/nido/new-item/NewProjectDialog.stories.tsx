import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { StoryRouter, withWorkspace } from "../../../../.storybook/story-router";
import { NewProjectDialog } from "./NewProjectDialog";

const onOpenChange = fn();

/** The create route refuses every name as taken. */
const nameTaken = [
  http.post("/v1/nests/:nestId/items/create", () =>
    HttpResponse.json(
      {
        error: {
          code: "name-taken",
          message: "Unable to create `kitchen`: the name is taken",
          existing: "project",
        },
      },
      { status: 409 },
    ),
  ),
];

const meta = {
  title: "Nido/New item/NewProjectDialog",
  tags: ["autodocs"],
  component: NewProjectDialog,
  parameters: {
    // The dialog's answers belong to the page, so each story gets its own frame on Docs.
    docs: {
      story: { inline: false, height: "520px" },
      description: {
        component:
          "Asks for a new Project's name, template and place, from the Projects list's New project or the Projects view's +. Template starts at General; Location starts where New puts an item and changes with Choose folder, which shows the Move dialog's folder picker. Enter or Create makes the Project and opens it; Escape, Cancel or Close makes nothing. A name with a `/`, or one the create route refuses, says why under the field and keeps the dialog open.",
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
  args: { folder: { path: ".", seen: null }, open: true, onOpenChange, returnFocus: null },
  beforeEach: () => {
    onOpenChange.mockClear();
  },
} satisfies Meta<typeof NewProjectDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const dialog = () => within(document.body).findByRole("dialog", { name: "New project" });

/** Name has focus; General and the Nest's top to begin with; Create waits for a name. */
export const Default: Story = {
  play: async () => {
    const shown = await dialog();
    const field = within(shown).getByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    await expect(within(shown).getByRole("combobox", { name: "Template" })).toHaveTextContent(
      "General",
    );
    await expect(within(shown).getByRole("button", { name: "Create" })).toBeDisabled();
    const buttons = within(shown)
      .getAllByRole("button")
      .map((button) => button.textContent);
    await expect(buttons.slice(-3)).toEqual(["Create", "Cancel", "Close"]);
  },
};
export const DefaultDark: Story = { ...Default, globals: { theme: "dark" } };

/** On a phone, the buttons stack, in the same order. */
export const Phone: Story = { ...Default, globals: { viewport: { value: "phone" } } };
export const PhoneDark: Story = { ...Phone, globals: { ...Phone.globals, theme: "dark" } };

/** Started in a folder, Location is that folder. */
export const InFolder: Story = {
  args: { folder: { path: "inbox", seen: null } },
  play: async () => {
    const shown = await dialog();
    await expect(
      within(shown).getByRole("button", { name: "Choose folder" }),
    ).toHaveAccessibleDescription("Location inbox");
  },
};
export const InFolderDark: Story = { ...InFolder, globals: { theme: "dark" } };

/** Choose folder shows the folder picker under Location; pressing a folder picks it. */
export const ChangeLocation: Story = {
  play: async () => {
    const shown = await dialog();
    await userEvent.click(within(shown).getByRole("button", { name: "Choose folder" }));
    const folders = await within(shown).findByRole("list", { name: "Location" });
    await userEvent.click(await within(folders).findByRole("button", { name: "inbox" }));
    await expect(
      within(shown).getByRole("button", { name: "Choose folder" }),
    ).toHaveAccessibleDescription("Location inbox");
  },
};
export const ChangeLocationDark: Story = { ...ChangeLocation, globals: { theme: "dark" } };

/** A taken name: the create route's reason shows under the field, and the dialog stays open. */
export const NameTaken: Story = {
  parameters: { demoHandlers: nameTaken },
  play: async () => {
    const shown = await dialog();
    const field = within(shown).getByRole("textbox", { name: "Name" });
    await userEvent.type(field, "kitchen{Enter}");
    await expect(await within(shown).findByRole("alert")).toHaveTextContent(
      "A Project with this name already exists in Personal.",
    );
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(onOpenChange).not.toHaveBeenCalled();
  },
};
export const NameTakenDark: Story = { ...NameTaken, globals: { theme: "dark" } };

/** Escape closes it, and nothing is made. */
export const Escape: Story = {
  play: async () => {
    const shown = await dialog();
    await userEvent.type(within(shown).getByRole("textbox", { name: "Name" }), "kitchen");
    await userEvent.keyboard("{Escape}");
    await expect(onOpenChange).toHaveBeenCalledWith(false);
  },
};
