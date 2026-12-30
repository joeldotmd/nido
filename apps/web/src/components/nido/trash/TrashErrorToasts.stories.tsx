import type { ApiErrorBody } from "@nido/core/content-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { expect, within } from "storybook/test";
import { Toaster, toast } from "@nido/ui";
import { ApiError } from "@/api/api-client";
import { MessageLines } from "../MessageLines";
import { trashError } from "./trash-sentences";

const LONG =
  "projects/general-project/reference/quarterly-reports-and-supporting-documents/notes.md";

/** Shows the same error toast as the trash actions in the app. */
function TrashErrorToast({ error }: { error: ApiErrorBody["error"] }) {
  useEffect(() => {
    toast.add({
      id: "trash-error",
      title: (
        <MessageLines
          message={trashError(new ApiError("conflict", 409, error, ""), null, {
            nestName: "Personal",
          })}
        />
      ),
      timeout: 0,
    });
  }, [error]);
  return <Toaster timeout={0} />;
}

const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };
const phoneDark = { globals: { ...phone.globals, ...dark.globals } };

const meta = {
  title: "Nido/Trash/TrashErrorToasts",
  tags: ["autodocs"],
  component: TrashErrorToast,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 240 },
      description: {
        component:
          "These notices explain why a trash action failed. A long path can appear on a separate line. The notice stays open until you close it.",
      },
    },
  },
  beforeEach: () => {
    toast.close();
  },
} satisfies Meta<typeof TrashErrorToast>;

export default meta;
type Story = StoryObj<typeof meta>;

const says =
  (...lines: string[]): Story["play"] =>
  async () => {
    const shown = await within(document.body).findByRole("dialog");
    for (const line of lines) await expect(shown).toHaveTextContent(line);
  };

export const Damaged: Story = {
  args: { error: { code: "trash-damaged", refusal: { action: "trash", path: LONG } } },
  play: says("The trash can't be used because .nido/trash isn't a folder.", LONG),
};
export const DamagedDark: Story = { ...Damaged, ...dark };
export const DamagedPhone: Story = { ...Damaged, ...phone };
export const DamagedPhoneDark: Story = { ...Damaged, ...phoneDark };

export const StoppedDelete: Story = {
  args: {
    error: {
      code: "not-permitted",
      refusal: { action: "delete", path: LONG, systemCode: "EACCES", partial: true },
    },
  },
  play: says(
    `You don't have permission to delete ${LONG}. Some items inside it may already have been deleted.`,
  ),
};
export const StoppedDeleteDark: Story = { ...StoppedDelete, ...dark };
export const StoppedDeletePhone: Story = { ...StoppedDelete, ...phone };
export const StoppedDeletePhoneDark: Story = { ...StoppedDelete, ...phoneDark };

export const StoppedEmptying: Story = {
  args: {
    error: {
      code: "not-permitted",
      refusal: { action: "empty", path: "notes.md", systemCode: "EACCES", deleted: 2 },
    },
  },
  play: says(
    "You don't have permission to delete notes.md. 2 items were deleted before the error.",
  ),
};

export const AnotherApp: Story = {
  args: {
    error: {
      code: "not-permitted",
      refusal: { action: "trash", path: "docs/notes", systemCode: "EBUSY" },
    },
  },
  play: says("docs/notes is in use."),
};
