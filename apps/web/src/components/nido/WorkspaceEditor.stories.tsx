import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { demoItem } from "../../../.storybook/demo-items";
import { withWorkspace } from "../../../.storybook/story-router";
import { StoryScroll } from "../../../.storybook/story-scroll";
import { WorkspaceEditor } from "./WorkspaceEditor";

const meta = {
  title: "Nido/WorkspaceEditor",
  tags: ["autodocs"],
  component: WorkspaceEditor,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Shows a demo Nest item in the mode chosen for it: Page, Contents, Preview or Source. Core says which modes an item has.",
      },
      story: { inline: false, height: "32rem" },
    },
  },
  decorators: [withWorkspace],
  args: {
    item: demoItem("projects/general-project"),
    title: "general-project",
    titleLength: 15,
    top: false,
    layout: "grid",
    mode: "page",
    scrollRef: { current: null },
    onModeChange: fn(),
    onShowDetails: fn(),
  },
  render: (args) => (
    <StoryScroll>{(scrollRef) => <WorkspaceEditor {...args} scrollRef={scrollRef} />}</StoryScroll>
  ),
} satisfies Meta<typeof WorkspaceEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Page: Story = {};

export const Contents: Story = {
  args: { mode: "contents" },
};

export const Preview: Story = {
  args: { item: demoItem("resources/samples/sample.png"), title: "sample.png", mode: "preview" },
};

export const Source: Story = {
  args: { item: demoItem("resources/samples/script.ts"), title: "script.ts", mode: "source" },
};
