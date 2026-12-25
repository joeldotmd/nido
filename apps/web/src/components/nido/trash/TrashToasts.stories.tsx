import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { Toaster, toast } from "@nido/ui";
import type { TrashedItem } from "@/api/api-guards";
import { showTrashed } from "./trash-toasts";

const boardingPass: TrashedItem = {
  id: "0193a5b0-0000-7000-8000-000000000001",
  name: "boarding-pass.pdf",
  path: "inbox/boarding-pass.pdf",
  kind: "file",
};

/** Shows the message after Move to trash, as the menu's action would. */
function TrashedToast({ entry, undo }: { entry: TrashedItem; undo(): void }) {
  useEffect(() => showTrashed(entry, undo), [entry, undo]);
  return <Toaster timeout={0} />;
}

const meta = {
  title: "Nido/Trash/TrashToasts",
  tags: ["autodocs"],
  component: TrashedToast,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 200 },
      description: {
        component:
          "The message after Move to trash, and after Replace in a restore for the item that was in the way: it names the item's path and offers Undo, which restores it. It stays 10 seconds; Nido's other messages stay 4.",
      },
    },
  },
  args: { entry: boardingPass, undo: fn() },
  beforeEach: () => {
    toast.close();
  },
} satisfies Meta<typeof TrashedToast>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Trashed: Story = {
  play: async ({ args }) => {
    const shown = await within(document.body).findByRole("dialog");
    await expect(shown).toHaveTextContent("Moved inbox/boarding-pass.pdf to trash");
    await userEvent.click(within(shown).getByRole("button", { name: "Undo" }));
    await expect(args.undo).toHaveBeenCalledOnce();
  },
};

export const TrashedDark: Story = {
  globals: { theme: "dark" },
  play: async () => {
    await expect(await within(document.body).findByRole("dialog")).toHaveTextContent(
      "Moved inbox/boarding-pass.pdf to trash",
    );
  },
};
