import type { Meta, StoryObj } from "@storybook/react-vite";
import { Toaster, toast } from "@nido/ui";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { useEffect } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { watchPairToasts } from "./kept-pair-toasts";
import { keptPairs, keptPairsKey, markPairs } from "./kept-pairs";
import { NotSavedTags } from "./NotSavedTags";
import { highlight, outsideChanges, outsideChangesKey } from "./outside-changes";
import { pageExtensions } from "./page-schema";
import {
  BOTH_VERSIONS_SAVED,
  EDITED_ELSEWHERE,
  KEEP_MY_EDIT,
  KEEP_OTHER_EDIT,
  MY_EDIT,
  OTHER_EDIT,
} from "./save-sentences";

const paragraph = (text: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

const items = (...texts: string[]): JSONContent => ({
  type: "bulletList",
  content: texts.map((text) => ({ type: "listItem", content: [paragraph(text)] })),
});

const LAND = "We land in Lisbon at 15:40 and take the metro to the flat.";
const THEIRS = "Dinner is at nine, ten minutes away by tram.";
const MINE = "Dinner is at eight, a short walk from the flat.";
const SATURDAY = "Saturday is for the old town.";
const TICKETS_THEIRS = "Buy the tram tickets at the kiosk by the station.";
const TICKETS_MINE = "Book the tram tickets the day before.";

const trip: JSONContent = {
  type: "doc",
  content: [paragraph(LAND), paragraph(THEIRS), paragraph(MINE), paragraph(SATURDAY)],
};

const twoPairs: JSONContent = {
  type: "doc",
  content: [
    paragraph(THEIRS),
    paragraph(MINE),
    paragraph(SATURDAY),
    paragraph(TICKETS_THEIRS),
    paragraph(TICKETS_MINE),
  ],
};

const PASSES_THEIRS = "Save the boarding passes on the phone.";
const PASSES_MINE = "Print the boarding passes and the door code.";
const inList: JSONContent = {
  type: "doc",
  content: [
    paragraph("Before we leave:"),
    items("Book the tram tickets.", PASSES_THEIRS, PASSES_MINE, "Charge the camera."),
  ],
};

/**
 * A Page where Core kept both versions of each pair, with a toast for each. The blocks reading
 * `highlighted` show as changed elsewhere.
 */
function KeptPage({
  content,
  pairs,
  highlighted = [],
}: {
  content: JSONContent;
  pairs: { theirs: string; mine: string }[];
  highlighted?: string[];
}) {
  const editor = useEditor({ extensions: pageExtensions(), content, editable: false });
  useEffect(() => {
    if (!editor) return;
    if (!keptPairsKey.getState(editor.state)) editor.registerPlugin(keptPairs());
    if (!outsideChangesKey.getState(editor.state)) editor.registerPlugin(outsideChanges());
    const stop = watchPairToasts(editor, toast);
    /** The place of the first block reading `words`: a list item before the paragraph in it. */
    const at = (words: string) => {
      let found: number | null = null;
      editor.state.doc.descendants((node, position) => {
        if (found !== null) return false;
        const markable = ["listItem", "taskItem"].includes(node.type.name) || node.isTextblock;
        if (markable && node.textContent === words) {
          found = position;
          return false;
        }
        return true;
      });
      return found === null ? [] : [found];
    };
    const { tr } = editor.state;
    highlight(tr, highlighted.flatMap(at));
    markPairs(
      tr,
      pairs.map(({ theirs, mine }) => ({ theirs: at(theirs), mine: at(mine) })),
    );
    editor.view.dispatch(tr.setMeta("addToHistory", false));
    return stop;
  }, [editor, pairs, highlighted]);
  return (
    <div className="nido-markdown mx-auto max-w-xl p-8">
      <EditorContent editor={editor} className="nido-page-content" />
      {editor && <NotSavedTags editor={editor} />}
      <Toaster />
    </div>
  );
}

const meta = {
  title: "Nido/Page/KeptPairs",
  tags: ["autodocs"],
  component: KeptPage,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          'Both versions saved: where the same words changed here and elsewhere at once, the other version stays where it was and mine right below it. Each gets the tinted band of a refused block, with its tag at the top right: "Other edit" in amber and "My edit" in blue. A toast for each pair says "Both versions saved" and offers "Keep my edit" and "Keep other edit", both outlined; each removes the other block as a normal edit. The marks go when a button is pressed, the toast is closed, or either block is edited. With two pairs or more, the toasts stack like cards, the pair with the cursor in front, then the rest from the top down, and the pair the front toast asks about gets a border on its two bands. In a list, an item\'s band starts where a paragraph\'s does, with its bullet inside.',
      },
    },
  },
  args: { content: trip, pairs: [{ theirs: THEIRS, mine: MINE }] },
} satisfies Meta<typeof KeptPage>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };
const phoneDark = { globals: { ...phone.globals, ...dark.globals } };

/** Theirs and mine, marked, with their toast; "Keep my edit" removes theirs. */
export const OnePair: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(THEIRS)).toHaveClass("nido-kept-theirs");
    await expect(canvas.getByText(MINE)).toHaveClass("nido-kept-mine");
    await expect(canvas.getByText(OTHER_EDIT)).toBeVisible();
    await expect(canvas.getByText(MY_EDIT)).toBeVisible();
    const shown = await screen.findByText(BOTH_VERSIONS_SAVED);
    const card = shown.closest<HTMLElement>("[data-slot=toast]");
    if (card === null) throw new Error("The toast isn't shown");
    await expect(card).toHaveTextContent(EDITED_ELSEWHERE);
    await expect(within(card).getByRole("button", { name: KEEP_OTHER_EDIT })).toBeVisible();
    await userEvent.click(within(card).getByRole("button", { name: KEEP_MY_EDIT }));
    await waitFor(() => expect(canvas.queryByText(THEIRS)).toBeNull());
    await expect(canvasElement.querySelector(".nido-kept")).toBeNull();
  },
};
export const OnePairDark: Story = { ...OnePair, ...dark };
export const OnePairPhone: Story = { ...OnePair, ...phone };
export const OnePairPhoneDark: Story = { ...OnePair, ...phoneDark };

/** The left edge of `element`'s band, on the screen. */
const bandLeft = (element: Element) =>
  element.getBoundingClientRect().left + parseFloat(getComputedStyle(element, "::before").left);

/** A pair of list items: each band starts where a paragraph's would, its bullet inside. */
export const InAList: Story = {
  args: { content: inList, pairs: [{ theirs: PASSES_THEIRS, mine: PASSES_MINE }] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const theirs = (await canvas.findByText(PASSES_THEIRS)).closest("li");
    const mine = canvas.getByText(PASSES_MINE).closest("li");
    if (theirs === null || mine === null) throw new Error("The items aren't shown");
    await expect(theirs).toHaveClass("nido-kept-theirs");
    await expect(mine).toHaveClass("nido-kept-mine");
    const paragraphLeft = canvas.getByText("Before we leave:").getBoundingClientRect().left - 14;
    expect(bandLeft(theirs)).toBeCloseTo(paragraphLeft, 0);
    expect(bandLeft(mine)).toBeCloseTo(paragraphLeft, 0);
  },
};
export const InAListDark: Story = { ...InAList, ...dark };
export const InAListPhone: Story = { ...InAList, ...phone };
export const InAListPhoneDark: Story = { ...InAList, ...phoneDark };

/** Two pairs: a toast each, stacked; the front one's pair has a border on both bands. */
export const TwoPairs: Story = {
  args: {
    content: twoPairs,
    pairs: [
      { theirs: THEIRS, mine: MINE },
      { theirs: TICKETS_THEIRS, mine: TICKETS_MINE },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(THEIRS)).toHaveClass("nido-kept-asked");
    await expect(canvas.getByText(MINE)).toHaveClass("nido-kept-asked");
    await expect(canvas.getByText(TICKETS_MINE)).not.toHaveClass("nido-kept-asked");
    await waitFor(() => expect(screen.getAllByText(BOTH_VERSIONS_SAVED)).toHaveLength(2));
  },
};
export const TwoPairsDark: Story = { ...TwoPairs, ...dark };
export const TwoPairsPhone: Story = { ...TwoPairs, ...phone };
export const TwoPairsPhoneDark: Story = { ...TwoPairs, ...phoneDark };

/**
 * A change made elsewhere is highlighted right above and right below a kept pair. Each tag stays
 * readable, in front of the highlight.
 */
export const BesideTheHighlight: Story = {
  args: { highlighted: [LAND, SATURDAY] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(LAND)).toHaveClass("nido-outside-change");
    await expect(canvas.getByText(SATURDAY)).toHaveClass("nido-outside-change");
    for (const label of [OTHER_EDIT, MY_EDIT]) {
      const tag = canvas.getByText(label);
      const box = tag.getBoundingClientRect();
      // Nothing covers the tag's middle.
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      expect(top).toBe(tag);
    }
  },
};
export const BesideTheHighlightDark: Story = { ...BesideTheHighlight, ...dark };
export const BesideTheHighlightPhone: Story = { ...BesideTheHighlight, ...phone };
export const BesideTheHighlightPhoneDark: Story = { ...BesideTheHighlight, ...phoneDark };
