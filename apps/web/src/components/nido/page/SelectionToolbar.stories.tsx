import type { Meta, StoryObj } from "@storybook/react-vite";
import { TextSelection } from "@tiptap/pm/state";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { useEffect } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import { PageKeys } from "./page-keys";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { SelectionToolbar } from "./SelectionToolbar";

const BEFORE = "Saturday is for the ";
const WORDS = "old town";

type Marks = "bold" | "italic" | "link";

const MARKS: Record<Marks, { type: string; attrs?: Record<string, string> }> = {
  bold: { type: "bold" },
  italic: { type: "italic" },
  link: { type: "nidoLink", attrs: { kind: "external", href: "https://example.com/old-town" } },
};

/** A Page whose words "old town", with `marks` on them, are selected. */
function SelectedWords({ marks = [], editable = true }: { marks?: Marks[]; editable?: boolean }) {
  const content: JSONContent = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "We land in Lisbon at 15:40 and take the metro to the flat." },
        ],
      },
      {
        type: "paragraph",
        content: [
          { type: "text", text: BEFORE },
          marks.length > 0
            ? { type: "text", text: WORDS, marks: marks.map((mark) => MARKS[mark]) }
            : { type: "text", text: WORDS },
          { type: "text", text: ". The day before, book the tram tickets." },
        ],
      },
    ],
  };
  const editor = useEditor({
    extensions: [...pageExtensions(), PageTyping, PageKeys],
    content,
    editable,
  });
  useEffect(() => {
    if (!editor) return;
    const start = (editor.state.doc.firstChild?.nodeSize ?? 0) + 1 + BEFORE.length;
    editor.view.focus();
    editor.view.dispatch(
      editor.state.tr.setSelection(
        TextSelection.create(editor.state.doc, start, start + WORDS.length),
      ),
    );
  }, [editor]);
  return (
    <div className="nido-markdown mx-auto max-w-xl p-8 pt-24">
      <EditorContent editor={editor} className="nido-page-content" />
      {editor && <SelectionToolbar editor={editor} hidden={false} />}
    </div>
  );
}

const meta = {
  title: "Nido/Page/SelectionToolbar",
  tags: ["autodocs"],
  component: SelectedWords,
  decorators: [withWorkspace],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The toolbar over text selected in a page, on desktop: Bold, Italic, Underline, Strikethrough and Code, a divider, then \"Link\". A style all of the selected text has is on, with a gray circle. Each tooltip shows the name and the key. It sits centered over the selection's first line, or under the text where there's no room above, and shows only where a style can go, on a page that can be typed in, not on a touch screen.",
      },
      story: { inline: false, height: "16rem" },
    },
  },
} satisfies Meta<typeof SelectedWords>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
/** The toolbar as it is drawn now: it's hidden until placed. */
const toolbar = () => screen.getByRole("toolbar", { name: "Text styles" });
const pressed = (name: string) =>
  within(toolbar()).getByRole("button", { name }).getAttribute("aria-pressed");

/** Five buttons, none on, and a divider before "Link". */
export const Selected: Story = {
  play: async () => {
    // Each check finds the toolbar again, as it's hidden until placed whenever it's drawn anew.
    await waitFor(() =>
      expect(
        within(toolbar())
          .getAllByRole("button")
          .map((button) => button.getAttribute("aria-label")),
      ).toEqual(["Bold", "Italic", "Underline", "Strikethrough", "Code", "Link"]),
    );
    await waitFor(() => expect(within(toolbar()).getAllByRole("separator")).toHaveLength(1));
    await waitFor(() => expect(pressed("Bold")).toBe("false"));
    await expect(getComputedStyle(toolbar()).backdropFilter).toBe("blur(12px)");
  },
};
export const SelectedDark: Story = { ...Selected, ...dark };

/** With Surface style set to Solid, nothing shows through the toolbar. */
export const Solid: Story = {
  globals: { surface: "solid" },
  play: async () => {
    await waitFor(() => expect(toolbar()).toBeVisible());
    // An opaque color has no alpha part.
    await waitFor(() => expect(getComputedStyle(toolbar()).backgroundColor).not.toMatch(/rgba|\//));
  },
};

const look = () => {
  const { colorScheme, color } = getComputedStyle(toolbar());
  return { colorScheme, color };
};

/** With Inverted glass, the toolbar is dark in the Light theme, with light text. */
export const InvertedGlass: Story = {
  globals: { surface: "inverted-glass" },
  play: async () => {
    await waitFor(() => expect(toolbar()).toBeVisible());
    await waitFor(() =>
      expect(look()).toEqual({ colorScheme: "dark", color: "oklch(0.95514 0 0)" }),
    );
  },
};

/** In the Dark theme, it's light, with dark text. */
export const InvertedGlassDark: Story = {
  globals: { surface: "inverted-glass", theme: "dark" },
  play: async () => {
    await waitFor(() => expect(toolbar()).toBeVisible());
    await waitFor(() =>
      expect(look()).toEqual({ colorScheme: "light", color: "oklch(0.28908 0 0)" }),
    );
  },
};

/** Bold text: Bold has its gray circle. */
export const BoldOn: Story = {
  args: { marks: ["bold"] },
  play: async () => {
    await waitFor(() => expect(pressed("Bold")).toBe("true"));
    await waitFor(() => expect(pressed("Italic")).toBe("false"));
  },
};
export const BoldOnDark: Story = { ...BoldOn, ...dark };

/** Bold, italic and a link: three on at once. */
export const BoldItalicAndLink: Story = {
  args: { marks: ["bold", "italic", "link"] },
  play: async () => {
    await waitFor(() => expect(pressed("Bold")).toBe("true"));
    await waitFor(() => expect(pressed("Italic")).toBe("true"));
    await waitFor(() =>
      expect(within(toolbar()).getByRole("button", { name: "Link" })).toHaveAttribute(
        "data-on",
        "true",
      ),
    );
  },
};
export const BoldItalicAndLinkDark: Story = { ...BoldItalicAndLink, ...dark };

/** The pointer on "Bold": its name and its key. */
export const Tooltip: Story = {
  play: async () => {
    await waitFor(() => expect(toolbar()).toBeVisible());
    await userEvent.hover(within(toolbar()).getByRole("button", { name: "Bold" }));
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent(/Bold.*(B)/));
  },
};
export const TooltipDark: Story = { ...Tooltip, ...dark };

/** A Page that can't be typed in: no toolbar. */
export const ReadOnly: Story = {
  args: { editable: false },
  play: async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    await expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
  },
};
