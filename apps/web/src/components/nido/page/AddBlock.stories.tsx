import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { expect, fireEvent, screen, userEvent, waitFor, within } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import { isMacPlatform } from "../use-show-hidden";
import { PickedBlocks } from "./block-handle";
import { BlockHandle } from "./BlockHandle";
import { PageKeys } from "./page-keys";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";
import { SlashMenu } from "./slash-menu";
import { SlashMenuPopup } from "./SlashMenuPopup";

const paragraph = (text: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
const item = (text: string): JSONContent => ({ type: "listItem", content: [paragraph(text)] });

const callout: JSONContent = {
  type: "callout",
  attrs: { kind: "note" },
  content: [{ type: "calloutTitle" }, paragraph("Two sets of keys.")],
};

/** A page with text, a list and an empty last line, and a callout first with `withCallout`. `narrow` leaves the margin a phone's width has. */
function AddingPage({
  narrow = false,
  withCallout = false,
}: {
  narrow?: boolean;
  withCallout?: boolean;
}) {
  const editor = useEditor({
    extensions: [...pageExtensions(), PageTyping, PageKeys, SlashMenu, PickedBlocks],
    content: {
      type: "doc",
      content: [
        ...(withCallout ? [callout] : []),
        paragraph("The van is booked for January 30."),
        { type: "bulletList", content: [item("Bring the papers"), item("Check the tires")] },
        paragraph("Fill the tank on the way back."),
        { type: "paragraph" },
      ],
    },
    enableInputRules: false,
  });
  return (
    <div className={`nido-markdown pt-8 pb-96 ${narrow ? "px-6" : "mx-auto max-w-xl px-10"}`}>
      <EditorContent editor={editor} className="nido-page-content" />
      <BlockHandle editor={editor} />
      <SlashMenuPopup editor={editor} />
    </div>
  );
}

const meta = {
  title: "Nido/Page/AddBlock",
  tags: ["autodocs"],
  component: AddingPage,
  decorators: [withWorkspace],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          'The "+" left of a block\'s handle, on a computer. A click adds an empty block below, and Alt+click adds it above. The block menu opens on the new block, without a "/". Beside a list item it adds an item. On an empty block the menu opens on that same block.',
      },
      story: { inline: false, height: "32rem" },
    },
  },
} satisfies Meta<typeof AddingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const add = () => screen.getByRole("button", { name: "Add block" });
const handle = () => screen.getByRole("button", { name: "Block actions" });
const page = (canvas: HTMLElement) => canvas.querySelector<HTMLElement>(".ProseMirror")!;
const lines = (canvas: HTMLElement) =>
  [...page(canvas).querySelectorAll("p")].map((line) => line.textContent);
const line = (canvas: HTMLElement, text: string) =>
  [...page(canvas).querySelectorAll("p")].find((shown) => shown.textContent === text)!;

const VAN = "The van is booked for January 30.";
const PAPERS = "Bring the papers";
const TIRES = "Check the tires";
const TANK = "Fill the tank on the way back.";

/** Moves the mouse over the line `text`, and waits for the handle beside it. */
async function point(canvas: HTMLElement, text: string) {
  const { left, top, height } = line(canvas, text).getBoundingClientRect();
  fireEvent.pointerMove(line(canvas, text), {
    pointerType: "mouse",
    clientX: left + 5,
    clientY: top + height / 2,
  });
  await waitFor(() => {
    const box = handle().getBoundingClientRect();
    expect(Math.abs(box.top + box.height / 2 - top - height / 2)).toBeLessThan(2);
  });
}

const menuOpens = async () => {
  const menu = await waitFor(() => screen.getByRole("listbox", { name: "Block menu" }));
  await waitFor(() => expect(menu).toBeVisible());
  return menu;
};

/** It's right beside the handle, on every block, also the empty last one. */
export const Beside: Story = {
  play: async ({ canvasElement }) => {
    for (const text of ["", TANK, TIRES, VAN]) {
      await point(canvasElement, text);
      const [plus, grip] = [add().getBoundingClientRect(), handle().getBoundingClientRect()];
      await expect(plus.right).toBe(grip.left);
      await expect(plus.top).toBe(grip.top);
      await expect(grip.right).toBe(page(canvasElement).getBoundingClientRect().left - 3);
    }
  },
};
export const BesideDark: Story = { ...Beside, ...dark };

export const Hint: Story = {
  play: async ({ canvasElement }) => {
    await point(canvasElement, VAN);
    await userEvent.hover(add());
    const above = `${isMacPlatform() ? "Option" : "Alt"}-click to add above`;
    await waitFor(() => expect(screen.getByText(above)).toBeVisible());
    const below = screen.getByText("Click to add below").getBoundingClientRect();
    await expect(below.bottom).toBeLessThanOrEqual(
      screen.getByText(above).getBoundingClientRect().top,
    );
  },
};
export const HintDark: Story = { ...Hint, ...dark };

export const AddsBelow: Story = {
  play: async ({ canvasElement }) => {
    await point(canvasElement, VAN);
    await userEvent.click(add());
    await menuOpens();
    await expect(lines(canvasElement)).toEqual([VAN, "", PAPERS, TIRES, TANK, ""]);
    await waitFor(() => expect(page(canvasElement)).toHaveFocus());
  },
};
export const AddsBelowDark: Story = { ...AddsBelow, ...dark };

export const AddsAbove: Story = {
  play: async ({ canvasElement }) => {
    await point(canvasElement, VAN);
    await fireEvent.click(add(), { altKey: true });
    await menuOpens();
    await expect(lines(canvasElement)).toEqual(["", VAN, PAPERS, TIRES, TANK, ""]);
  },
};

/** Beside a list item, it adds an item. */
export const InAList: Story = {
  play: async ({ canvasElement }) => {
    await point(canvasElement, PAPERS);
    await userEvent.click(add());
    await menuOpens();
    const items = [...page(canvasElement).querySelectorAll("li")];
    await expect(items.map((shown) => shown.textContent)).toEqual([PAPERS, "", TIRES]);
  },
};

/** The menu opens on an empty block itself, so no second empty one is added. */
export const OnAnEmptyBlock: Story = {
  play: async ({ canvasElement }) => {
    const before = lines(canvasElement);
    await point(canvasElement, "");
    await userEvent.click(add());
    await menuOpens();
    await expect(lines(canvasElement)).toEqual(before);
  },
};

/** With the menu open, the "+" of another block opens it anew, with that block's rows. */
export const OnToAnotherBlock: Story = {
  args: { withCallout: true },
  play: async ({ canvasElement }) => {
    const callouts = () =>
      within(screen.getByRole("listbox", { name: "Block menu" })).queryAllByRole("option", {
        name: "Callout",
      }).length;
    const marked = () =>
      screen
        .getAllByRole("option", { selected: true })
        .map((row) => row.getAttribute("aria-label"));
    await point(canvasElement, "Two sets of keys.");
    await userEvent.click(add());
    await menuOpens();
    await expect(callouts()).toBe(0);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(screen.getByRole("option", { name: "Heading 1" })).toBeVisible();

    await point(canvasElement, VAN);
    await userEvent.click(add());
    await menuOpens();
    await waitFor(() => expect(callouts()).toBe(1));
    await expect(marked()).toEqual(["Text"]);
    await expect(screen.queryByRole("option", { name: "Heading 1" })).toBeNull();

    await point(canvasElement, "Two sets of keys.");
    await userEvent.click(add());
    await waitFor(() => expect(callouts()).toBe(0));

    // From a menu a typed "/" opened, too.
    await userEvent.keyboard("{Escape}/");
    await waitFor(() => expect(document.querySelector(".nido-slash-typed")).not.toBeNull());
    await point(canvasElement, TANK);
    await userEvent.click(add());
    await waitFor(() => expect(callouts()).toBe(1));
    await expect(marked()).toEqual(["Text"]);
  },
};

/** The menu a second "+" opens takes the arrow keys and Enter, as the first does. */
export const KeysOnAnotherBlock: Story = {
  play: async ({ canvasElement }) => {
    await point(canvasElement, VAN);
    await userEvent.click(add());
    await menuOpens();
    await point(canvasElement, TANK);
    await userEvent.click(add());
    await menuOpens();
    const row = (name: string) => screen.getByRole("option", { name });
    await waitFor(() => expect(row("Text")).toHaveAttribute("aria-selected", "true"));
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await waitFor(() => expect(row("Bulleted list")).toHaveAttribute("aria-selected", "true"));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Block menu" })).toBeNull());
    await userEvent.keyboard("Coins");
    await expect(line(canvasElement, "Coins").closest("li")).not.toBeNull();
    await expect(lines(canvasElement)).toEqual([VAN, "", PAPERS, TIRES, TANK, "Coins", ""]);
  },
};

/** The arrow keys and Enter work in the menu. */
export const PicksWithKeys: Story = {
  play: async (context) => {
    await AddsBelow.play?.(context);
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    const { canvasElement } = context;
    await expect(page(canvasElement).children[1]!.tagName).toBe("OL");
    await expect(lines(canvasElement)).toEqual([VAN, "", PAPERS, TIRES, TANK, ""]);
  },
};

/** Enter held on the "+" opens the menu and picks nothing until it's pressed again. */
export const HeldEnter: Story = {
  play: async ({ canvasElement }) => {
    await point(canvasElement, VAN);
    add().focus();
    await userEvent.keyboard("{Enter>}");
    const menu = await menuOpens();
    await waitFor(() => expect(page(canvasElement)).toHaveFocus());
    for (let repeats = 0; repeats < 6; repeats += 1) {
      await fireEvent.keyDown(page(canvasElement), { key: "Enter", code: "Enter", repeat: true });
    }
    await expect(menu).toBeVisible();
    await expect(lines(canvasElement)).toHaveLength(6);
    await userEvent.keyboard("{/Enter}{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    await expect(lines(canvasElement)).toHaveLength(6);
  },
};

/** Where the margin has room for the handle only, as in a narrow window, there's no "+". */
export const NarrowMargin: Story = {
  args: { narrow: true },
  play: async ({ canvasElement }) => {
    await point(canvasElement, VAN);
    await expect(within(document.body).queryByRole("button", { name: "Add block" })).toBeNull();
    const { left } = page(canvasElement).getBoundingClientRect();
    await expect(handle().getBoundingClientRect().right).toBe(left - 3);
  },
};
