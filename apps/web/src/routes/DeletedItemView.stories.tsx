import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { withWorkspace, demoNestParam } from "../../.storybook/story-router";
import { demoAnswers } from "@/demo/demo-answers";
import { DeletedItemView } from "./DeletedItemView";

const meta = {
  title: "Nido/DeletedItemView",
  component: DeletedItemView,
  tags: ["autodocs"],
  decorators: [withWorkspace],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "In place of an item that was deleted, while open or before an old link to it was opened: where it was, as a path from the Nest's name, Go back when there is a page to go back to, and the folder it was in, or the nearest folder that still exists.",
      },
    },
  },
  args: {
    item: {
      nestId: demoAnswers.nest.id,
      nest: demoNestParam,
      path: "resources/samples/sample.png",
    },
    nearest: "resources/samples",
  },
} satisfies Meta<typeof DeletedItemView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Deleted while open: Go back is the main action. */
export const Default: Story = {
  parameters: { previous: `/n/${demoNestParam}` },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Personal / resources / samples").tagName).toBe("CODE");
    await expect(canvas.getByRole("button", { name: "Go back" })).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Open parent folder" })).toBeVisible();
  },
};

/** Opened from an old link, with no page to go back to: the folder is the main action. */
export const FromAnOldLink: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("button", { name: "Go back" })).toBeNull();
    await expect(canvas.getByRole("link", { name: "Open parent folder" })).toBeVisible();
  },
};

/** The folder it was in is gone too: the link goes to the nearest one that still exists. */
export const ItsFolderIsGoneToo: Story = {
  args: { nearest: "resources" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: "Open nearest folder" })).toBeVisible();
  },
};

/** In a Nest whose name isn't known here: its folder is named, and the Nest isn't. */
export const InAnotherNest: Story = {
  args: {
    item: {
      nestId: "01900000-0000-7000-8000-00000000abcd",
      nest: "0190000000007000800000000000abcd",
      path: "notes/old.md",
    },
    nearest: "notes",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText((_, element) =>
        element?.tagName === "P"
          ? element.textContent === "This item was deleted from notes in another Nest."
          : false,
      ),
    ).toBeVisible();
  },
};
