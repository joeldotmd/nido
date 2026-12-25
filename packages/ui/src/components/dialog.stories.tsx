import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { Button } from "./button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./dialog";

function DialogExample() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Open dialog</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename note</DialogTitle>
          <DialogDescription>The file is renamed in your Nido Home.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button>Rename</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const meta = {
  title: "UI/Dialog",
  tags: ["autodocs"],
  component: DialogExample,
  parameters: {
    layout: "centered",
    docs: {
      story: { inline: false, iframeHeight: 360 },
      description: {
        component:
          "shadcn's Dialog on Base UI: a modal over a dimmed, slightly blurred backdrop, rendered through a portal. It keeps focus inside, closes with Esc, the Close button or a click on the backdrop, and returns focus to the opener. DialogFooter holds the main actions and adds Cancel last, on phones too, where the buttons stack. Focus starts on Cancel when the footer's buttons are the first ones Tab reaches.",
      },
    },
  },
} satisfies Meta<typeof DialogExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** The footer: the main action, then Cancel, which has focus and closes the dialog. */
export const CancelLast: Story = {
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Open dialog" }));
    const dialog = await body.findByRole("dialog", { name: "Rename note" });
    const buttons = within(dialog).getAllByRole("button");
    await expect(buttons.map((button) => button.textContent)).toEqual([
      "Rename",
      "Cancel",
      "Close",
    ]);
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(body.queryByRole("dialog")).not.toBeInTheDocument());
  },
};

// Runs with animations on, so closing waits for the fade-out to finish. The 5s ceiling only
// catches a dialog that never closes; slow machines still pass.
export const OpenAndClose: Story = {
  tags: ["motion"],
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    const opener = within(canvasElement).getByRole("button", { name: "Open dialog" });
    await userEvent.click(opener);
    const dialog = body.getByRole("dialog", { name: "Rename note" });
    await expect(dialog).toHaveAccessibleDescription("The file is renamed in your Nido Home.");

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("dialog")).not.toBeInTheDocument(), {
      timeout: 5000,
    });
    await waitFor(() => expect(opener).toHaveFocus());

    await userEvent.click(opener);
    await userEvent.click(within(body.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(body.queryByRole("dialog")).not.toBeInTheDocument(), {
      timeout: 5000,
    });
    await waitFor(() => expect(opener).toHaveFocus());
  },
};

/** A dialog opened from another one: Escape closes only the one on top, and focus goes back. */
export const EscapeClosesOnlyTheTopDialog: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Open dialog</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
        </DialogHeader>
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="outline">Choose icon</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Icons</DialogTitle>
            </DialogHeader>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  ),
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Open dialog" }));
    const settings = await body.findByRole("dialog", { name: "Settings" });
    const inner = within(settings).getByRole("button", { name: "Choose icon" });
    await userEvent.click(inner);
    await body.findByRole("dialog", { name: "Icons" });

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("dialog", { name: "Icons" })).toBeNull());
    await expect(body.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await waitFor(() => expect(inner).toHaveFocus());
  },
};
