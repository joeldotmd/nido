import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { useEffect, useLayoutEffect, useState } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import { PickedBlocks } from "./block-handle";
import { PageKeys } from "./page-keys";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { PhoneBar } from "./PhoneBar";
import { SlashMenu } from "./slash-menu";
import { SlashMenuPopup } from "./SlashMenuPopup";

const paragraph = (text: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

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

const inCallout: JSONContent = {
  type: "doc",
  content: [
    {
      type: "callout",
      attrs: { kind: "tip" },
      content: [{ type: "calloutTitle" }, paragraph("Pack the books in small boxes.")],
    },
  ],
};

const withDivider: JSONContent = {
  type: "doc",
  content: [
    paragraph("The deposit comes back within a week."),
    { type: "horizontalRule" },
    paragraph("Fill the tank on the way back."),
  ],
};

/**
 * Makes the visible part of the window shorter by a keyboard's height while the Page takes
 * typing, as a phone's on-screen keyboard does; the story's browser has no keyboard of its own.
 * Hide the simulated keyboard when the editor sets `inputmode="none"`.
 * The window's own `visualViewport` comes back when the story goes.
 */
function useFakeKeyboard() {
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const own = Object.getOwnPropertyDescriptor(window, "visualViewport");
    const viewport = Object.assign(new EventTarget(), { height: 0, scale: 1, offsetTop: 0 });
    const measure = () => {
      const typing =
        document.activeElement instanceof HTMLElement &&
        document.activeElement.isContentEditable &&
        document.activeElement.inputMode !== "none";
      viewport.height = window.innerHeight - (typing ? 300 : 0);
      viewport.dispatchEvent(new Event("resize"));
    };
    measure();
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    document.addEventListener("focusin", measure, true);
    const mode = new MutationObserver(measure);
    mode.observe(document, { attributes: true, attributeFilter: ["inputmode"], subtree: true });
    setReady(true);
    return () => {
      mode.disconnect();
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
function TypingOnAPhone({
  inHeading = false,
  page = content,
}: {
  inHeading?: boolean;
  page?: JSONContent;
}) {
  const ready = useFakeKeyboard();
  const editor = useEditor({
    extensions: [...pageExtensions(), PageTyping, PageKeys, PickedBlocks, SlashMenu],
    content: page,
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
      {editor && <PhoneBar editor={editor} hidden={false} onMoveTo={() => {}} />}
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
          "The phone toolbar sits above the keyboard. Tap + to replace the keyboard with the block menu. Tap × to bring the keyboard back. The second button shows the current block's icon and opens its actions above the toolbar. A gray circle marks each active style. Undo and Redo dim when unavailable. On narrow screens, + stays fixed while the other controls scroll sideways.",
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
        "Add block",
        "Block actions",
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
    await expect(within(bar()).getAllByRole("separator")).toHaveLength(4);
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

/** Open the current block's actions with the second toolbar button. */
async function openMenu() {
  await waitFor(() => expect(barButton("Block actions")).toBeEnabled());
  await userEvent.click(barButton("Block actions"));
  return screen.findByRole("menu", { name: "Block actions" });
}
const rowNames = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitem")
    .map((row) => row.getAttribute("aria-label"));
const boxOf = (menu: HTMLElement, name: string) =>
  within(menu).getByRole("menuitem", { name }).getBoundingClientRect();

/**
 * Move up and Move down appear on the left, Copy and Duplicate on the right. Move to… has its own
 * row above Delete.
 */
export const BlockMenu: Story = {
  play: async ({ canvasElement }) => {
    const menu = await openMenu();
    await expect(rowNames(menu)).toEqual([
      "Turn into, Text",
      "Move up",
      "Move down",
      "Copy",
      "Duplicate",
      "Move to…",
      "Delete",
    ]);
    const [up, down] = [boxOf(menu, "Move up"), boxOf(menu, "Move down")];
    const [copy, duplicate] = [boxOf(menu, "Copy"), boxOf(menu, "Duplicate")];
    await expect(down.left).toBe(up.left);
    await expect(down.top).toBeGreaterThan(up.top);
    await expect(copy.top).toBe(up.top);
    await expect(duplicate.top).toBe(down.top);
    await expect(copy.left).toBeGreaterThan(up.right);
    const [moveTo, remove] = [boxOf(menu, "Move to…"), boxOf(menu, "Delete")];
    await expect(moveTo.left).toBe(up.left);
    await expect(moveTo.top).toBeGreaterThan(down.bottom);
    await expect(remove.top).toBeGreaterThan(moveTo.bottom);
    // The last block can't move down.
    await expect(within(menu).getByRole("menuitem", { name: "Move down" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    const picked = () => canvasElement.querySelector("p.nido-picked-block");
    await waitFor(() => expect(picked()).toBeInTheDocument());
    await expect(barButton("Block actions")).toHaveAttribute("aria-expanded", "true");
    await waitFor(() =>
      expect(Math.round(menu.getBoundingClientRect().bottom)).toBe(
        Math.round(bar().getBoundingClientRect().top),
      ),
    );
  },
};
export const BlockMenuDark: Story = { ...BlockMenu, ...dark };

/** "Turn into" in a Heading 2, in the menu's place, with "Headings" open. */
export const TurnInto: Story = {
  args: { inHeading: true },
  play: async () => {
    const menu = await openMenu();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Turn into, Heading 2" }));
    const types = await screen.findByRole("menu", { name: "Turn into" });
    await expect(within(types).getAllByRole("menuitemradio").at(-1)).toHaveAccessibleName(
      "Callout",
    );
    const headings = within(types).getByRole("menuitem", { name: "Headings" });
    await expect(headings).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(headings);
    await expect(within(types).getByRole("menuitemradio", { name: "Heading 2" })).toBeChecked();
    await userEvent.click(within(types).getByRole("menuitem", { name: "Back from Turn into" }));
    await expect(await screen.findByRole("menu", { name: "Block actions" })).toBeVisible();
    await userEvent.click(screen.getByRole("menuitem", { name: "Turn into, Heading 2" }));
    await expect(await screen.findByRole("menu", { name: "Turn into" })).toBeVisible();
  },
};
export const TurnIntoDark: Story = { ...TurnInto, ...dark };

/** In a callout's text the menu is that paragraph's, and "Callout" opens the whole callout's. */
export const InACallout: Story = {
  args: { page: inCallout },
  play: async ({ canvasElement }) => {
    const menu = await openMenu();
    await expect(rowNames(menu).slice(-2)).toEqual(["Delete", "Callout"]);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Callout" }));
    await waitFor(() =>
      expect(canvasElement.querySelector(".nido-callout")).toHaveClass("nido-picked-block"),
    );
    const whole = screen.getByRole("menu", { name: "Block actions" });
    await expect(rowNames(whole)).toEqual([
      "Back from Callout",
      "Turn into, Callout",
      "Move up",
      "Move down",
      "Copy",
      "Duplicate",
      "Move to…",
      "Delete",
    ]);
    // Its types are the callout's too, not those of the paragraph with the cursor.
    await userEvent.click(within(whole).getByRole("menuitem", { name: "Turn into, Callout" }));
    const types = await screen.findByRole("menu", { name: "Turn into" });
    await expect(within(types).getByRole("menuitemradio", { checked: true })).toHaveTextContent(
      "Callout",
    );
    await expect(canvasElement.querySelector(".nido-callout")).toHaveClass("nido-picked-block");
    await userEvent.click(within(types).getByRole("menuitem", { name: "Back from Turn into" }));
    await expect(await screen.findByRole("menuitem", { name: "Back from Callout" })).toBeVisible();
  },
};
export const InACalloutDark: Story = { ...InACallout, ...dark };

/** A selected divider: its menu has no "Turn into". */
export const OnADivider: Story = {
  args: { page: withDivider },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(barButton("Block actions")).toBeEnabled());
    // The page can still move while it's drawn, so a click may miss the divider.
    await waitFor(async () => {
      await userEvent.click(canvasElement.querySelector("hr")!);
      await expect(barButton("Bold")).toBeDisabled();
    });
    const menu = await openMenu();
    await expect(rowNames(menu)).toEqual([
      "Move up",
      "Move down",
      "Copy",
      "Duplicate",
      "Move to…",
      "Delete",
    ]);
  },
};
export const OnADividerDark: Story = { ...OnADivider, ...dark };

/** Tap + to open the block menu. */
async function openPanel() {
  await waitFor(() => expect(barButton("Add block")).toBeEnabled());
  await userEvent.click(barButton("Add block"));
  return screen.findByRole("listbox", { name: "Block menu" });
}
const optionNames = (panel: HTMLElement) =>
  within(panel)
    .getAllByRole("option")
    .map((row) => row.getAttribute("aria-label"));

/**
 * The panel replaces the keyboard without moving the toolbar. Tap × to return to typing without
 * adding a block.
 */
export const AddBlock: Story = {
  name: "Add block",
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(barButton("Add block")).toBeEnabled());
    const before = bar().getBoundingClientRect().top;
    const text = canvasElement.querySelector(".nido-page-content")!.textContent;
    let panel = await openPanel();
    const meetsBar = () =>
      waitFor(async () => {
        await expect(bar().getBoundingClientRect().top).toBe(before);
        await expect(Math.round(panel.getBoundingClientRect().top)).toBe(
          Math.round(bar().getBoundingClientRect().bottom),
        );
      });
    await meetsBar();
    await expect(panel.getBoundingClientRect().height).toBe(300);
    await expect(optionNames(panel)).toEqual([
      "Text",
      "Headings",
      "Bulleted list",
      "Numbered list",
      "To-do",
      "Quote",
      "Code block",
      "Divider",
      "Table",
      "Callout",
    ]);
    await userEvent.click(barButton("Close block menu"));
    await waitFor(() => expect(panel).not.toBeInTheDocument());
    await expect(bar().getBoundingClientRect().top).toBe(before);
    await expect(canvasElement.querySelector(".nido-page-content")).toHaveTextContent(text!);
    panel = await openPanel();
    await meetsBar();
  },
};
/**
 * The panel replaces the keyboard without moving the toolbar. Tap × to return to typing without
 * adding a block.
 */
export const AddBlockDark: Story = { ...AddBlock, ...dark, name: "Add block (dark)" };

/** Expand Headings to see all six levels. Pick one to add a heading below the current block. */
export const AddBlockHeadings: Story = {
  name: "Add a heading",
  play: async ({ canvasElement }) => {
    let panel = await openPanel();
    await userEvent.click(within(panel).getByRole("option", { name: "Headings" }));
    await userEvent.click(await within(panel).findByRole("option", { name: "Heading 3" }));
    await waitFor(() => expect(panel).not.toBeInTheDocument());
    await expect(canvasElement.querySelector("p + h3")).toBeInTheDocument();
    panel = await openPanel();
    await userEvent.click(within(panel).getByRole("option", { name: "Headings" }));
    await expect(within(panel).getAllByRole("option", { name: /^Heading \d$/ })).toHaveLength(6);
  },
};
/** Expand Headings to see all six levels. Pick one to add a heading below the current block. */
export const AddBlockHeadingsDark: Story = {
  ...AddBlockHeadings,
  ...dark,
  name: "Add a heading (dark)",
};

/** The new block stays in the callout body, so the menu omits Callout. */
export const AddBlockInACallout: Story = {
  name: "Add a block inside a callout",
  args: { page: inCallout },
  play: async () => {
    const panel = await openPanel();
    await expect(within(panel).queryByRole("option", { name: "Callout" })).toBeNull();
    await expect(within(panel).getByRole("option", { name: "Divider" })).toBeVisible();
  },
};

/** Arrow keys leave the panel open, so its rows change as the cursor enters or leaves a callout. */
export const AddBlockAfterMovingTheCursor: Story = {
  name: "Update the block menu when the cursor moves",
  args: { page: { ...inCallout, content: [paragraph("Order"), ...(inCallout.content ?? [])] } },
  play: async ({ canvasElement }) => {
    const panel = await openPanel();
    const callout = () => within(panel).queryByRole("option", { name: "Callout" });
    await expect(callout()).toBeNull();
    const moveTo = (words: string) =>
      getSelection()?.collapse(within(canvasElement).getByText(words).firstChild, 1);
    moveTo("Order");
    await waitFor(() => expect(callout()).toBeVisible());
    moveTo("Pack the books in small boxes.");
    await waitFor(() => expect(callout()).toBeNull());
    await expect(panel).toBeVisible();
  },
};

/** Opening either menu closes the other. */
export const AddBlockOrBlockMenu: Story = {
  name: "Switch between adding a block and editing the current block",
  play: async () => {
    const menu = await openMenu();
    const panel = await openPanel();
    await expect(menu).not.toBeInTheDocument();
    await openMenu();
    await expect(panel).not.toBeInTheDocument();
  },
};
