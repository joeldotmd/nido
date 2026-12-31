import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button } from "@nido/ui";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { InlineCodeText } from "../InlineCodeText";
import { deleteSeveralQuestion } from "../several/several-sentences";
import { DeleteDialog } from "./DeleteDialog";
import { deleteQuestion, emptyTrashQuestion } from "./delete-text";

const meta = {
  title: "Nido/Trash/DeleteDialog",
  component: DeleteDialog,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 320 },
      description: {
        component:
          "Delete and Empty trash ask for confirmation. The message identifies what will be deleted and explains any effect on version history. Cancel has focus. The buttons stack on phones.",
      },
    },
  },
  args: {
    question: {
      title: "Delete",
      text: deleteQuestion({
        name: "boarding-pass.pdf",
        kind: "file",
        items: null,
        versionHistory: null,
      }),
    },
    onConfirm: fn(),
    onCancel: fn(),
  },
} satisfies Meta<typeof DeleteDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };

/** A file: Cancel has the focus, so Enter deletes nothing; Delete answers yes. */
export const File: Story = {
  play: async ({ args }) => {
    const dialog = await within(document.body).findByRole("dialog", { name: "Delete" });
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    await expect(cancel).toHaveFocus();
    await expect(
      within(dialog)
        .getAllByRole("button")
        .filter((button) => button.dataset.slot !== "dialog-close")
        .map((button) => button.textContent),
    ).toEqual(["Delete", "Cancel"]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await expect(args.onConfirm).toHaveBeenCalledOnce();
  },
};
/** The same question as it opens, with Cancel focused. */
export const FileDark: Story = { ...dark };
export const FilePhone: Story = { ...phone };

/** A folder, with how many items it holds. */
export const Folder: Story = {
  args: {
    question: {
      title: "Delete",
      text: deleteQuestion({
        name: "receipts",
        kind: "container",
        items: 14,
        versionHistory: null,
      }),
    },
  },
};
export const FolderDark: Story = { ...Folder, ...dark };

/** In a Nest that keeps version history. */
export const VersionHistory: Story = {
  args: {
    question: {
      title: "Delete",
      text: deleteQuestion({
        name: "boarding-pass.pdf",
        kind: "file",
        items: null,
        versionHistory: "kept",
      }),
    },
  },
};
export const VersionHistoryDark: Story = { ...VersionHistory, ...dark };

/** A folder that keeps its own version history. */
export const FolderWithHistory: Story = {
  args: {
    question: {
      title: "Delete",
      text: deleteQuestion({
        name: "receipts",
        kind: "container",
        items: 14,
        versionHistory: "deleted-too",
      }),
    },
  },
};

/**
 * The dialog lists three paths in each group and counts the rest. Ten folders will lose their
 * version history and 30 will keep it.
 */
export const Several: Story = {
  args: {
    question: {
      title: "Delete",
      text: (
        <InlineCodeText
          message={deleteSeveralQuestion(
            Array.from({ length: 40 }, (_, index) => ({
              path: `projects/website-redesign/${index < 10 ? "repository" : "meeting-notes"}-${index}`,
              name: `${index}`,
              kind: "container",
              items: 3,
              versionHistory: index < 10 ? "deleted-too" : "kept",
            })),
          )}
        />
      ),
    },
  },
  play: async () => {
    const dialog = await within(document.body).findByRole("dialog", { name: "Delete" });
    await expect(dialog).toHaveTextContent("7 more items");
    await expect(dialog).not.toHaveTextContent("`");
    await waitFor(() => {
      const { top, bottom } = dialog.getBoundingClientRect();
      return expect(top >= 0 && bottom <= window.innerHeight).toBe(true);
    });
  },
};
export const SeveralDark: Story = { ...Several, ...dark };
export const SeveralPhone: Story = { ...Several, ...phone };

/** "Empty trash", with the count. */
export const EmptyTrash: Story = {
  args: { question: { title: "Empty trash", text: emptyTrashQuestion(6, "all") } },
};
export const EmptyTrashDark: Story = { ...EmptyTrash, ...dark };
export const EmptyTrashPhone: Story = { ...EmptyTrash, ...phone };

/** "Empty trash" under "Pages": only what that list's Trash shows, named in the question. */
export const EmptyTrashUnderPages: Story = {
  args: { question: { title: "Empty trash", text: emptyTrashQuestion(4, "pages") } },
};

/** What opened the question, here a button, gets focus back when it closes. */
function AskFromButton() {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  return (
    <>
      <Button variant="outline" onClick={(event) => setOpener(event.currentTarget)}>
        Ask
      </Button>
      <DeleteDialog
        question={
          opener
            ? {
                title: "Delete",
                text: "This will permanently delete “a.txt”.",
                returnFocus: opener,
              }
            : null
        }
        onConfirm={() => setOpener(null)}
        onCancel={() => setOpener(null)}
      />
    </>
  );
}

export const ReturnsFocus: Story = {
  render: () => <AskFromButton />,
  play: async ({ canvasElement }) => {
    const ask = within(canvasElement).getByRole("button", { name: "Ask" });
    await userEvent.click(ask);
    const dialog = await within(document.body).findByRole("dialog", { name: "Delete" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(ask).toHaveFocus());
  },
};
