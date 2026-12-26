import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { useEffect, useLayoutEffect, useState } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import { PageKeys } from "./page-keys";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { PhoneBar } from "./PhoneBar";
import { SlashMenu } from "./slash-menu";
import { SlashMenuPopup } from "./SlashMenuPopup";

const content: JSONContent = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Saturday" }] },
    {
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "Saturday is for the old town. The day before, book the tram tickets.",
        },
      ],
    },
  ],
};

/**
 * Makes the visible part of the window shorter by a keyboard's height while the Page takes
 * typing, as a phone's on-screen keyboard does; the story's browser has no keyboard of its own.
 * The window's own `visualViewport` comes back when the story goes.
 */
function useFakeKeyboard() {
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const own = Object.getOwnPropertyDescriptor(window, "visualViewport");
    const viewport = Object.assign(new EventTarget(), { height: 0, scale: 1, offsetTop: 0 });
    const measure = () => {
      const typing =
        document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable;
      viewport.height = window.innerHeight - (typing ? 300 : 0);
      viewport.dispatchEvent(new Event("resize"));
    };
    measure();
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    document.addEventListener("focusin", measure, true);
    setReady(true);
    return () => {
      document.removeEventListener("focusin", measure, true);
      if (own) Object.defineProperty(window, "visualViewport", own);
      else Reflect.deleteProperty(window, "visualViewport");
    };
  }, []);
  return ready;
}

/**
 * A Page typed in on a phone, the cursor at the end of the paragraph, or in the heading with Bold
 * waiting to be typed.
 */
function TypingOnAPhone({ inHeading = false }: { inHeading?: boolean }) {
  const ready = useFakeKeyboard();
  const editor = useEditor({
    extensions: [...pageExtensions(), PageTyping, PageKeys, SlashMenu],
    content,
    enableInputRules: false,
  });
  useEffect(() => {
    if (!editor || !ready) return;
    if (inHeading) editor.chain().focus(6).toggleBold().run();
    else editor.commands.focus("end");
  }, [editor, ready, inHeading]);
  return (
    <div className="nido-markdown mx-auto max-w-xl p-6 pb-96">
      <EditorContent editor={editor} className="nido-page-content" />
      {editor && <SlashMenuPopup editor={editor} />}
      {editor && <PhoneBar editor={editor} hidden={false} />}
    </div>
  );
}

const meta = {
  title: "Nido/Page/PhoneBar",
  tags: ["autodocs"],
  component: TypingOnAPhone,
  decorators: [withWorkspace],
  globals: { viewport: { value: "phone" } },
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The bar fixed above a phone's on-screen keyboard while a page is typed in: the block type, Bold, Italic, Underline, Strikethrough and Code, \"Link\", then Undo and Redo, in four groups with dividers. The block-type button shows the type's icon and opens the block menu's rows above the bar, with the block's type marked. A style that's on has the gray circle; Undo and Redo are dimmed with nothing to undo or redo. On a phone too narrow for it, the bar scrolls sideways with a button cut at the edge.",
      },
      story: { inline: false, height: "52rem" },
    },
  },
} satisfies Meta<typeof TypingOnAPhone>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { viewport: { value: "phone" }, theme: "dark" } };
/** The bar as drawn now. */
const bar = () => screen.getByRole("toolbar", { name: "Page editing" });
const barButton = (name: string) => within(bar()).getByRole("button", { name });

/** Typing in a paragraph: Text's icon, no style on, nothing to undo. */
export const InAParagraph: Story = {
  play: async () => {
    await waitFor(() =>
      expect(
        within(bar())
          .getAllByRole("button")
          .map((each) => each.getAttribute("aria-label")),
      ).toEqual([
        "Block type",
        "Bold",
        "Italic",
        "Underline",
        "Strikethrough",
        "Code",
        "Link",
        "Undo",
        "Redo",
      ]),
    );
    await expect(within(bar()).getAllByRole("separator")).toHaveLength(3);
    await expect(barButton("Bold")).toHaveAttribute("aria-pressed", "false");
    await expect(barButton("Undo")).toBeDisabled();
    await expect(barButton("Redo")).toBeDisabled();
  },
};
export const InAParagraphDark: Story = { ...InAParagraph, ...dark };

/** In a Heading 2, Bold on, nothing to undo. */
export const InAHeadingBoldOn: Story = {
  args: { inHeading: true },
  play: async () => {
    await waitFor(() => expect(barButton("Bold")).toHaveAttribute("aria-pressed", "true"));
    await expect(barButton("Italic")).toHaveAttribute("aria-pressed", "false");
    await expect(barButton("Undo")).toBeDisabled();
  },
};
export const InAHeadingBoldOnDark: Story = { ...InAHeadingBoldOn, ...dark };

/**
 * The block-type button tapped in a Heading 2: the list above the bar, "Headings" closed and
 * marked, "Callout" last.
 */
export const BlockTypes: Story = {
  args: { inHeading: true },
  play: async () => {
    await waitFor(() => expect(barButton("Block type")).toBeEnabled());
    await userEvent.click(barButton("Block type"));
    const list = await screen.findByRole("listbox", { name: "Block menu" });
    const headings = within(list).getByRole("option", { name: "Headings" });
    await waitFor(() => expect(headings).toHaveAttribute("data-active", "true"));
    await expect(headings).toHaveAttribute("aria-expanded", "false");
    await expect(within(list).getAllByRole("option").at(-1)).toHaveAccessibleName("Callout");
    // Table changes no block's type: it's the block menu's only.
    await expect(within(list).queryByRole("option", { name: "Table" })).toBeNull();
    await expect(barButton("Block type")).toHaveAttribute("aria-expanded", "true");
    await waitFor(() =>
      expect(Math.round(list.getBoundingClientRect().bottom)).toBe(
        Math.round(bar().getBoundingClientRect().top),
      ),
    );
  },
};
export const BlockTypesDark: Story = { ...BlockTypes, ...dark };

/** The block-type list in a paragraph: "Callout" last, in a group of its own under a line. */
export const BlockTypesInAParagraph: Story = {
  play: async () => {
    await waitFor(() => expect(barButton("Block type")).toBeEnabled());
    await userEvent.click(barButton("Block type"));
    const list = await screen.findByRole("listbox", { name: "Block menu" });
    const options = within(list).getAllByRole("option");
    await expect(options.at(-1)).toHaveAccessibleName("Callout");
    await expect(within(list).queryByRole("option", { name: "Table" })).toBeNull();
    // The line is right before Callout, as in the block menu.
    const line = within(list).getByRole("separator");
    await expect(line.nextElementSibling).toBe(options.at(-1));
  },
};
export const BlockTypesInAParagraphDark: Story = { ...BlockTypesInAParagraph, ...dark };
