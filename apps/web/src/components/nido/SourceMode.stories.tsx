import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { demoItem } from "../../../.storybook/demo-items";
import { withWorkspace } from "../../../.storybook/story-router";
import { SourceMode } from "./SourceMode";

const meta = {
  title: "Nido/SourceMode",
  component: SourceMode,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A demo Nest file's text, read-only in SourceViewer, which loads lazily behind SourceViewerPlaceholder and fills the area. A page folder shows its page.md. A large file waits for Open anyway, and one too large to open gets the file card: see FileCard. No editing, diagnostics or Git diff.",
      },
      story: { inline: false, height: "32rem" },
    },
  },
  decorators: [withWorkspace],
  args: { item: demoItem("projects/general-project"), title: "general-project" },
} satisfies Meta<typeof SourceMode>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Page: Story = {};

export const TypeScriptFile: Story = {
  args: { item: demoItem("resources/samples/script.ts"), title: "script.ts" },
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
      "The file couldn't be loaded.",
    );
  },
};
