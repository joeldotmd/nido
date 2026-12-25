import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { Button } from "@nido/ui";
import { demoItem } from "../../../../.storybook/demo-items";
import { withWorkspace } from "../../../../.storybook/story-router";
import { FileCard } from "./FileCard";

const meta = {
  title: "Nido/FileCard",
  component: FileCard,
  tags: ["autodocs"],
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "A file Nido doesn't show: its icon, name, size and dates, and Download. Source uses it for a file too large to open or one that isn't text, with a message, and adds Open anyway for a large one. Preview uses it for a PDF it can't read, with the reason under the message when it's known. While the file loads (`item` null), its shape shows.",
      },
    },
  },
  decorators: [withWorkspace],
  args: { item: demoItem("resources/samples/sample.zip") },
} satisfies Meta<typeof FileCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** While the file loads: its icon and name when known, placeholders for the rest. */
export const Loading: Story = {
  args: { item: null, known: { name: null, nameLength: 10, kind: null } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("link", { name: "Download" })).toBeNull();
  },
};

export const Large: Story = {
  args: {
    item: demoItem("resources/samples/notes.txt"),
    message: "This file is over the warning limit (5 MB). Opening it may be slow.",
    actions: <Button>Open anyway</Button>,
  },
};

export const TooLarge: Story = {
  args: {
    item: demoItem("resources/samples/notes.txt"),
    message: "Unable to open this file in Nido: it's 60 MB, over the Download-only limit (50 MB).",
  },
};

/** A PDF that can't be read: the message, and why under it, in the muted color. */
export const WithReason: Story = {
  args: {
    item: demoItem("resources/samples/sample.pdf"),
    message: "Unable to show this PDF.",
    reason: "The file is locked with a password.",
  },
  play: async ({ canvas }) => {
    const message = canvas.getByText("Unable to show this PDF.");
    const reason = canvas.getByText("The file is locked with a password.");
    await expect(message.nextElementSibling).toBe(reason);
    await expect(reason).toHaveClass("text-muted-foreground");
    await expect(canvas.getByRole("link", { name: "Download" })).toBeVisible();
  },
};
