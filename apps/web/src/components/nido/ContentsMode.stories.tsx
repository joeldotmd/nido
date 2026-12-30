import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
import { demoItem } from "../../../.storybook/demo-items";
import { withWorkspace } from "../../../.storybook/story-router";
import { StoryScroll } from "../../../.storybook/story-scroll";
import { ContentsMode } from "./ContentsMode";

const meta = {
  title: "Nido/ContentsMode",
  component: ContentsMode,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A folder's Contents, read from the demo Nest, as a grid or a list. The layout is the folder's own, once chosen with the item bar's Grid and List switch (`contents.folderLayouts`), else the Layout setting (`contents.layout`). Show hidden files is remembered in this browser. Shows a skeleton while the folder loads, the error in place when it fails, and Nothing inside for an empty folder.",
      },
      story: { inline: false, height: "32rem" },
    },
  },
  decorators: [withWorkspace],
  args: {
    folder: demoItem("resources"),
    title: "resources",
    titleLength: 9,
    top: false,
    layout: "grid",
    scrollRef: { current: null },
    onShowDetails: fn(),
  },
  render: (args) => (
    <StoryScroll>{(scrollRef) => <ContentsMode {...args} scrollRef={scrollRef} />}</StoryScroll>
  ),
} satisfies Meta<typeof ContentsMode>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Grid: Story = {};

/** As a list: the item bar's switch chooses the layout. */
export const List: Story = {
  args: { layout: "list" },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("table")).toBeVisible();
  },
};

export const Empty: Story = {
  args: { folder: demoItem("archive"), title: "archive" },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText("Nothing inside")).toBeVisible();
  },
};

export const Loading: Story = {
  parameters: { demoState: "slow" },
  play: async ({ canvasElement }) => {
    // Placeholders in the mode's own layout; the item page around it says it's loading.
    await expect(
      canvasElement.querySelectorAll('[data-slot="text-skeleton"]').length,
    ).toBeGreaterThan(0);
    await expect(within(canvasElement).queryByRole("status")).toBeNull();
  },
};

export const Failing: Story = {
  parameters: { demoState: "error" },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("alert")).toHaveTextContent(
      "The folder couldn't be loaded.",
    );
  },
};
