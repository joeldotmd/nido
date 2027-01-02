import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { expect, waitFor } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import { pageExtensions } from "./page-schema";

const text = (words: string): JSONContent[] => [{ type: "text", text: words }];
const paragraph = (words: string): JSONContent => ({ type: "paragraph", content: text(words) });
const list = (words: string): JSONContent => ({
  type: "bulletList",
  content: [{ type: "listItem", content: [paragraph(words)] }],
});

const photo = (color: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="70"><rect width="300" height="70" fill="${color}"/></svg>`)}`;
const image = (attrs: JSONContent["attrs"]): JSONContent => ({
  type: "paragraph",
  content: [{ type: "nidoImage", attrs }],
});
const HALL = image({ src: photo("steelblue"), alt: "The hall" });

const BLOCKS: JSONContent[] = [
  { type: "nidoCode", content: text("Booking 48213") },
  { type: "opaque", attrs: { label: "HTML" }, content: text("<b>Booking 48213</b>") },
  {
    type: "callout",
    attrs: { kind: "note" },
    content: [{ type: "calloutTitle" }, paragraph("Bring the booking number.")],
  },
  { type: "blockquote", content: [paragraph("The ramp is in the back.")] },
  HALL,
];

/** Show images beside other blocks and each other, then an image in a paragraph with text. */
const IMAGES: JSONContent[] = [
  HALL,
  image({ src: photo("seagreen"), alt: "The garden" }),
  { type: "nidoCode", content: text("Booking 48213") },
  HALL,
  { type: "horizontalRule" },
  image({ href: "https://example.com/map.png", alt: "Map of the site" }),
  HALL,
  paragraph("Both photos are from May."),
  {
    type: "paragraph",
    content: [...text("The hall: "), { type: "nidoImage", attrs: HALL.content?.[0]?.attrs }],
  },
];

/** Each block appears twice, once before a paragraph and once before a list. */
const EXAMPLES = BLOCKS.flatMap((block) => [
  paragraph("Pick up the van at six."),
  block,
  paragraph("The deposit comes back within a week."),
  block,
  list("Check the tires"),
]).concat(paragraph("Return it with a full tank."), paragraph("Leave the keys."));

function SpacedPage({ blocks }: { blocks: JSONContent[] }) {
  const editor = useEditor({
    extensions: pageExtensions(),
    content: { type: "doc", content: blocks },
  });
  return (
    <div className="nido-markdown mx-auto max-w-xl p-10">
      <EditorContent editor={editor} className="nido-page-content" />
    </div>
  );
}

const meta = {
  title: "Nido/Page/BlockSpacing",
  tags: ["autodocs"],
  component: SpacedPage,
  args: { blocks: EXAMPLES },
  decorators: [withWorkspace],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Paragraphs, lists, code blocks, blocks shown as source, callouts, quotes and images on their own line have 20 px of visible space between them. List items stay 18 px apart. Margins next to text are smaller because the letters already have space above and below them.",
      },
    },
  },
} satisfies Meta<typeof SpacedPage>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Wait for the images to load, then measure the gap between each pair of adjacent block boxes in
 * pixels.
 */
async function gapsOf(canvasElement: HTMLElement): Promise<number[]> {
  await waitFor(() => expect(canvasElement.querySelector(".ProseMirror")).not.toBeNull());
  await Promise.all(
    [...canvasElement.querySelectorAll("img[src]")].map(
      (img) => img instanceof HTMLImageElement && img.decode(),
    ),
  );
  const boxes = [...canvasElement.querySelector(".ProseMirror")!.children].map((block) =>
    block.getBoundingClientRect(),
  );
  return boxes.slice(1).map((box, index) => Math.round(box.top - boxes[index]!.bottom));
}

export const SameAboveAndBelow: Story = {
  play: async ({ canvasElement }) => {
    const gaps = await gapsOf(canvasElement);
    // Take the two gaps around each copy. Skip the gap between examples.
    const kinds = BLOCKS.map((block, index) => [block.type, gaps.slice(index * 5, index * 5 + 4)]);
    await expect(kinds).toEqual(BLOCKS.map((block) => [block.type, [12, 14, 12, 14]]));
    // Check the gap from a list to a paragraph and between two paragraphs.
    await expect(gaps.slice(-2)).toEqual([6, 6]);
  },
};

/**
 * An image on its own line gets 20 px of visible space above and below it. An image beside text uses
 * paragraph spacing.
 */
export const Images: Story = {
  args: { blocks: IMAGES },
  play: async ({ canvasElement }) => {
    await expect(await gapsOf(canvasElement)).toEqual([20, 20, 20, 20, 20, 20, 14, 6]);
    // Check that the image fills the paragraph's height so the measured gap matches the visible gap.
    for (const shown of canvasElement.querySelectorAll(".nido-image-only > [data-nido-image]")) {
      // Until Chrome lays out a block, its height is a guess (`content-visibility: auto`).
      await waitFor(() =>
        expect(shown.checkVisibility({ contentVisibilityAuto: true })).toBe(true),
      );
      const { top, bottom } = shown.getBoundingClientRect();
      const line = shown.parentElement!.getBoundingClientRect();
      await expect([
        shown.tagName,
        Math.round(top - line.top),
        Math.round(line.bottom - bottom),
      ]).toEqual([shown.tagName, 0, 0]);
    }
  },
};

export const Dark: Story = { globals: { theme: "dark" } };
