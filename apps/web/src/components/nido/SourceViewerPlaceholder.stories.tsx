import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { SourceViewerPlaceholder, sourcePlaceholderLines } from "./SourceViewerPlaceholder";

const unknown = sourcePlaceholderLines("script.ts", null);

const meta = {
  title: "Nido/SourceViewerPlaceholder",
  tags: ["autodocs"],
  component: SourceViewerPlaceholder,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "Source while a file's text or the editor loads: each line's length, with its line number, in the editor's font, size, line height and spaces, so the text lands where its placeholder was. It fills its parent, as the editor does. Hidden from screen readers.",
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="h-96">
        <Story />
      </div>
    ),
  ],
  args: { lines: unknown },
} satisfies Meta<typeof SourceViewerPlaceholder>;

export default meta;
type Story = StoryObj<typeof meta>;

/** When the file size is unknown, use a seed to vary line lengths and fill the window. */
export const Unknown: Story = {
  play: async ({ canvasElement }) => {
    const box = canvasElement.querySelector(".nido-source-viewer")!;
    await expect(box).toHaveAttribute("aria-hidden", "true");
    await expect(box.querySelectorAll("[data-line]")).toHaveLength(unknown.length);
  },
};

/** A one-line file, as its text says once it's in and only the editor is still loading. */
export const OneLine: Story = {
  args: { lines: [34, 0] },
};
