import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { useEffect } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { markNotSaved, notSavedMarks, notSavedMarksKey } from "./not-saved-marks";
import { NotSavedTags } from "./NotSavedTags";
import { pageExtensions } from "./page-schema";
import { CHANGES_OTHER_TEXT, CONFLICT, EDITED_ELSEWHERE, NOT_SAVED } from "./save-sentences";

const paragraph = (text: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

const underHeading: JSONContent = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Friday" }] },
    paragraph("We land in Lisbon at 15:40 and take the metro to the flat."),
    paragraph("Dinner is at eight, a short walk from the flat."),
  ],
};

const inList: JSONContent = {
  type: "doc",
  content: [
    paragraph("Before we leave:"),
    {
      type: "bulletList",
      content: [
        "Book the tram tickets the day before.",
        "Print the boarding passes and the door code for the flat.",
        "Charge the camera.",
      ].map((text) => ({ type: "listItem", content: [paragraph(text)] })),
    },
  ],
};

const eachKind: JSONContent = {
  type: "doc",
  content: [
    paragraph("We land in Lisbon at 15:40 and take the metro to the flat."),
    {
      type: "bulletList",
      content: ["Book the tram tickets.", "Print the boarding passes."].map((text) => ({
        type: "listItem",
        content: [paragraph(text)],
      })),
    },
    {
      type: "orderedList",
      attrs: { start: 1 },
      content: ["Pack the bags.", "Lock the door."].map((text) => ({
        type: "listItem",
        content: [paragraph(text)],
      })),
    },
    {
      type: "taskList",
      content: ["Water the plants.", "Leave a key with Ana."].map((text) => ({
        type: "taskItem",
        attrs: { checked: false },
        content: [paragraph(text)],
      })),
    },
  ],
};

/**
 * A Page whose blocks holding `marked` Core refused: as edited elsewhere, or, for the words in
 * `safetyCheck`, by its safety check.
 */
function MarkedPage({
  content,
  marked,
  safetyCheck = [],
}: {
  content: JSONContent;
  marked: string | string[];
  safetyCheck?: string[];
}) {
  const editor = useEditor({ extensions: pageExtensions(), content, editable: false });
  useEffect(() => {
    if (!editor) return;
    if (!notSavedMarksKey.getState(editor.state)) editor.registerPlugin(notSavedMarks());
    // For each words, the first block with them: a list item before the paragraph inside it.
    const refused: Parameters<typeof markNotSaved>[1] = [];
    const left = new Set(typeof marked === "string" ? [marked] : marked);
    editor.state.doc.descendants((node) => {
      const markable = ["listItem", "taskItem"].includes(node.type.name) || node.isTextblock;
      if (markable && left.delete(node.textContent)) {
        const reason = safetyCheck.includes(node.textContent) ? "changes-other-text" : "malformed";
        refused.push({ nodes: [node], reason });
        return false;
      }
      return left.size > 0;
    });
    editor.view.dispatch(markNotSaved(editor.state, refused));
  }, [editor, marked, safetyCheck]);
  return (
    <div className="nido-markdown mx-auto max-w-xl p-8">
      <EditorContent editor={editor} className="nido-page-content" />
      {editor && <NotSavedTags editor={editor} />}
    </div>
  );
}

const meta = {
  title: "Nido/Page/NotSavedMark",
  tags: ["autodocs"],
  component: MarkedPage,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A block Core refused: a tinted band behind it in the error color, with a tag at its top right, and no left edge. The tag says \"Conflict\" when the edit no longer fits the file because the block changed elsewhere, and \"Not saved\" when Core's safety check refused it. Hovering the tag, focusing it from the keyboard or tapping it shows a tooltip with the toast's sentence for that block. The tag has a very thin border in its own color, so it keeps its contrast against a tint above it. In a list the band is a little taller, with 12px more room above the item, and the tag sits on its top corner. An item's band starts where a paragraph's does, with its bullet, number or box inside. The mark goes once the block saves.",
      },
    },
  },
  args: {
    content: underHeading,
    marked: "We land in Lisbon at 15:40 and take the metro to the flat.",
  },
} satisfies Meta<typeof MarkedPage>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };

/** A block edited elsewhere says "Conflict"; hovering the tag gives the toast's sentence. */
export const UnderAHeading: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const mark = await canvas.findByText(
      "We land in Lisbon at 15:40 and take the metro to the flat.",
    );
    await expect(mark).toHaveClass("nido-not-saved");
    const tag = await canvas.findByRole("button", { name: CONFLICT });
    await userEvent.hover(tag);
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent(EDITED_ELSEWHERE));
  },
};
export const UnderAHeadingDark: Story = { ...UnderAHeading, ...dark };
export const UnderAHeadingPhone: Story = { ...UnderAHeading, ...phone };
export const UnderAHeadingPhoneDark: Story = {
  ...UnderAHeading,
  globals: { ...phone.globals, ...dark.globals },
};

/** Core's safety check: the tag says "Not saved", and keyboard focus shows why. */
export const SafetyCheck: Story = {
  args: { safetyCheck: ["We land in Lisbon at 15:40 and take the metro to the flat."] },
  play: async ({ canvasElement }) => {
    const tag = await within(canvasElement).findByRole("button", { name: NOT_SAVED });
    await userEvent.tab();
    await expect(tag).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent(CHANGES_OTHER_TEXT));
  },
};
export const SafetyCheckDark: Story = { ...SafetyCheck, ...dark };

/**
 * On a phone, a tap on the tag shows why. It stays open when the touch screen then says the pointer
 * left, until a press elsewhere.
 */
export const TappedOnAPhone: Story = {
  ...phone,
  play: async ({ canvasElement }) => {
    const tag = await within(canvasElement).findByRole("button", { name: CONFLICT });
    await userEvent.click(tag);
    await userEvent.unhover(tag);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(screen.getByRole("tooltip")).toHaveTextContent(EDITED_ELSEWHERE);
    await userEvent.click(canvasElement.querySelector("p")!);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  },
};
export const TappedOnAPhoneDark: Story = {
  ...TappedOnAPhone,
  globals: { ...phone.globals, ...dark.globals },
};

export const InAList: Story = {
  args: { content: inList, marked: "Print the boarding passes and the door code for the flat." },
  play: async ({ canvasElement }) => {
    const text = await within(canvasElement).findByText(
      "Print the boarding passes and the door code for the flat.",
    );
    await expect(text.closest("li")).toHaveClass("nido-not-saved");
  },
};
export const InAListDark: Story = { ...InAList, ...dark };
export const InAListPhone: Story = { ...InAList, ...phone };
export const InAListPhoneDark: Story = {
  ...InAList,
  globals: { ...phone.globals, ...dark.globals },
};

/** The left edge of `element`'s band, on the screen. */
function bandLeft(element: Element): number {
  return (
    element.getBoundingClientRect().left + parseFloat(getComputedStyle(element, "::before").left)
  );
}

/** The right edge of `element`'s band, on the screen. */
function bandRight(element: Element): number {
  return (
    element.getBoundingClientRect().right - parseFloat(getComputedStyle(element, "::before").right)
  );
}

/**
 * A paragraph, a bullet, a numbered item and a to-do, each refused. Every band starts where the
 * paragraph's does, with the bullet, number or box inside it. Every tag sits inside its band's top
 * right corner, on the screen.
 */
export const InEachKindOfList: Story = {
  args: {
    content: eachKind,
    marked: [
      "We land in Lisbon at 15:40 and take the metro to the flat.",
      "Print the boarding passes.",
      "Lock the door.",
      "Leave a key with Ana.",
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const paragraphBand = bandLeft(
      await canvas.findByText("We land in Lisbon at 15:40 and take the metro to the flat."),
    );
    expect(paragraphBand).toBeGreaterThanOrEqual(0);
    for (const words of ["Print the boarding passes.", "Lock the door.", "Leave a key with Ana."]) {
      const item = canvas.getByText(words).closest("li");
      await expect(item).toHaveClass("nido-not-saved");
      expect(bandLeft(item!)).toBeCloseTo(paragraphBand, 0);
    }
    const tags = canvas.getAllByRole("button", { name: CONFLICT });
    expect(tags).toHaveLength(4);
    const blocks = [...canvasElement.querySelectorAll(".nido-not-saved")];
    tags.forEach((tag, index) => {
      const box = tag.getBoundingClientRect();
      const block = blocks[index]!;
      // 10px in from the band's right edge, its middle on the band's top edge or just under it.
      expect(bandRight(block) - box.right).toBeCloseTo(10, 0);
      const top = block.getBoundingClientRect().top;
      expect(box.top).toBeLessThan(top);
      expect(box.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
    });
  },
};
export const InEachKindOfListDark: Story = { ...InEachKindOfList, ...dark };
export const InEachKindOfListPhone: Story = { ...InEachKindOfList, ...phone };
export const InEachKindOfListPhoneDark: Story = {
  ...InEachKindOfList,
  globals: { ...phone.globals, ...dark.globals },
};
