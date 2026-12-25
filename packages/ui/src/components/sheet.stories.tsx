import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { Button } from "./button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "./sheet";

function SheetExample() {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline">Open panel</Button>
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>notes.md</SheetTitle>
          <SheetDescription>Markdown file in inbox</SheetDescription>
        </SheetHeader>
      </SheetContent>
    </Sheet>
  );
}

const meta = {
  title: "UI/Sheet",
  tags: ["autodocs"],
  component: SheetExample,
  parameters: {
    layout: "centered",
    docs: {
      story: { inline: false, iframeHeight: 420 },
      description: {
        component:
          "shadcn's Sheet on the Base UI Dialog: a panel that slides in from an edge over a dimmed backdrop. Like the Dialog, it keeps focus inside, closes with Esc, the Close button or a click on the backdrop, and returns focus to the opener. The slide follows the shared panel motion and stops under reduced motion.",
      },
    },
  },
} satisfies Meta<typeof SheetExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const OpenAndClose: Story = {
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    const opener = within(canvasElement).getByRole("button", { name: "Open panel" });
    await userEvent.click(opener);
    const panel = body.getByRole("dialog", { name: "notes.md" });
    await expect(panel).toHaveAccessibleDescription("Markdown file in inbox");

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
  },
};
