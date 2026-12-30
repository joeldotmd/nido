import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { demoItem } from "../../../../.storybook/demo-items";
import { StoryRouter, withWorkspace } from "../../../../.storybook/story-router";
import { NewItemProvider } from "../new-item/new-item-rows";
import { UploadsContext } from "./UploadProvider";
import { FolderAddButton } from "./UploadMenus";

const pickFiles = fn();
const pickFolder = fn();
const samples = demoItem("resources/samples");

const meta = {
  title: "Nido/Upload/AddButton",
  tags: ["autodocs"],
  component: FolderAddButton,
  parameters: {
    docs: {
      description: {
        component:
          "Contents' floating +, at the bottom right of the folder shown, on desktop and phones: it opens New page, which makes an Untitled page in that folder at once and opens it, New collection, which does the same with a Collection, New folder and New file, which ask for the name in a dialog and make the item in that folder, New project, which opens the New project dialog with Location at that folder, then Upload files and Upload folder into it. A browser's picker chooses files or one folder, not both, hence two upload rows. The same two upload rows are in More actions and in the right-click menu of every folder, folder page and Project, of Contents' empty space, and of the Explorer's (into the Nest's top).",
      },
    },
  },
  decorators: [
    (Story) => (
      <StoryRouter address="/">
        <UploadsContext value={{ pickFiles, pickFolder, drop: fn() }}>
          <NewItemProvider>
            <div className="flex h-80 flex-col">
              <Story />
            </div>
          </NewItemProvider>
        </UploadsContext>
      </StoryRouter>
    ),
    withWorkspace,
  ],
  args: { folder: samples },
  beforeEach: () => {
    pickFiles.mockClear();
    pickFolder.mockClear();
  },
} satisfies Meta<typeof FolderAddButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The + menu lists the five New actions first, followed by Upload files and Upload folder. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Add" }));
    const menu = await within(document.body).findByRole("menu");
    const rows = within(menu).getAllByRole("menuitem");
    await expect(rows.map((row) => row.textContent)).toEqual([
      "New page",
      "New collection",
      "New folder",
      "New file",
      "New project",
      "Upload files",
      "Upload folder",
    ]);
    await expect(within(menu).getAllByRole("separator")).toHaveLength(1);
    await userEvent.click(rows[5]!);
    await expect(pickFiles).toHaveBeenCalledWith(samples);
  },
};

export const Dark: Story = { ...Default, globals: { theme: "dark" } };

/** Enter on + opens it from the keyboard. */
export const Keyboard: Story = {
  play: async ({ canvasElement }) => {
    within(canvasElement).getByRole("button", { name: "Add" }).focus();
    await userEvent.keyboard("{Enter}");
    const menu = await within(document.body).findByRole("menu");
    // It fades in.
    await waitFor(() => expect(menu).toBeVisible());
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Upload folder" }));
    await expect(pickFolder).toHaveBeenCalledWith(samples);
  },
};

/** The same + on phones. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: "phone" } },
};
export const PhoneDark: Story = { ...Phone, globals: { ...Phone.globals, theme: "dark" } };

/** New folder opens the dialog that asks for the name. */
export const NewFolder: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Add" }));
    const menu = await within(document.body).findByRole("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "New folder" }));
    const dialog = await within(document.body).findByRole("dialog", { name: "New folder" });
    await waitFor(() =>
      expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveFocus(),
    );
  },
};

/** New project opens its dialog, with Location at the folder the + is over. */
export const NewProject: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Add" }));
    const menu = await within(document.body).findByRole("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "New project" }));
    const dialog = await within(document.body).findByRole("dialog", { name: "New project" });
    await waitFor(() =>
      expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveFocus(),
    );
    await expect(dialog).toHaveTextContent("samples");
  },
};

/** When uploads are unavailable, the + menu still offers all five New actions. */
export const WithoutUploads: Story = {
  decorators: [
    (Story) => (
      <UploadsContext value={null}>
        <Story />
      </UploadsContext>
    ),
  ],
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Add" }));
    const menu = await within(document.body).findByRole("menu");
    const rows = within(menu).getAllByRole("menuitem");
    await expect(rows.map((row) => row.textContent)).toEqual([
      "New page",
      "New collection",
      "New folder",
      "New file",
      "New project",
    ]);
    await expect(within(menu).queryByRole("separator")).toBeNull();
  },
};

/** Nothing for a file, which holds no items. */
export const NotForAFile: Story = {
  args: { folder: demoItem("inbox/quick-note.md") },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("button", { name: "Add" })).toBeNull();
  },
};

/** Toasts at the bottom right, over the +: the page's `--toast-clearance` lifts them just above it. */
export const LiftsToasts: Story = {
  decorators: [
    (Story) => (
      <>
        <Story />
        <div data-slot="toast-viewport" className="fixed right-0 bottom-0 h-20 w-80" />
      </>
    ),
  ],
  play: async ({ canvasElement }) => {
    const plus = within(canvasElement).getByRole("button", { name: "Add" });
    await waitFor(() => {
      const clearance = parseFloat(
        document.documentElement.style.getPropertyValue("--toast-clearance"),
      );
      // The toasts' bottom edge (16px up, plus the clearance) clears the +'s top.
      expect(16 + clearance).toBeGreaterThan(window.innerHeight - plus.getBoundingClientRect().top);
    });
  },
};

/** No toasts in the way: no clearance. */
export const NoToastsInTheWay: Story = {
  play: async () => {
    await expect(document.documentElement.style.getPropertyValue("--toast-clearance")).toBe("");
  },
};
