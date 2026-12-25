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
          "Source's box while a file's text or the editor loads: each line's length, with its line number, in the editor's font, size, line height and padding, so the text lands where its placeholder was. The box is the editor's, whatever the number of lines. Hidden from screen readers.",
      },
    },
  },
  args: { lines: unknown },
} satisfies Meta<typeof SourceViewerPlaceholder>;

export default meta;
type Story = StoryObj<typeof meta>;

/** As many lines as the box holds, with seeded lengths: a file nothing is known about. */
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
