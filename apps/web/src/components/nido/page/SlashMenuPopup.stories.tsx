import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { useEffect, useLayoutEffect, useState } from "react";
import { expect, screen, waitFor, within } from "storybook/test";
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
    { type: "paragraph", content: [{ type: "text", text: "Saturday is for the old town." }] },
    { type: "paragraph" },
  ],
};

/**
 * Makes the visible part of the window shorter by a keyboard's height while the Page takes
 * typing, as a phone's on-screen keyboard does; the story's browser has no keyboard of its own.
 * The window's own `visualViewport` comes back when the story goes.
 */
function useFakeKeyboard(on: boolean) {
  const [ready, setReady] = useState(!on);
  useLayoutEffect(() => {
    if (!on) return;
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
  }, [on]);
  return ready;
}

/**
 * A Page with "/" and `typed` written in its empty second block, which opens the menu, and the
 * keys in `keys` pressed after.
 */
function TypedSlash({
  typed = "",
  keys = [],
  keyboard = false,
}: {
  typed?: string;
  keys?: string[];
  keyboard?: boolean;
}) {
  const ready = useFakeKeyboard(keyboard);
  const editor = useEditor({
    extensions: [...pageExtensions(), PageTyping, PageKeys, SlashMenu],
    content,
    enableInputRules: false,
  });
  const pressed = keys.join(" ");
  useEffect(() => {
    if (!editor || !ready) return;
    editor.chain().focus("end").insertContent(`/${typed}`).run();
    // Each key once the menu has drawn what the one before it changed.
    let gone = false;
    void (async () => {
      for (const key of pressed === "" ? [] : pressed.split(" ")) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (gone) return;
        editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      }
    })();
    return () => {
      gone = true;
    };
  }, [editor, ready, typed, pressed]);
  return (
    <div className="nido-markdown mx-auto max-w-xl p-8 pb-96">
      <EditorContent editor={editor} className="nido-page-content" />
      {editor && <SlashMenuPopup editor={editor} />}
      {editor && <PhoneBar editor={editor} hidden={false} />}
    </div>
  );
}

const meta = {
  title: "Nido/Page/SlashMenuPopup",
  tags: ["autodocs"],
  component: TypedSlash,
  decorators: [withWorkspace],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          'The block menu opens when you type "/" in an empty block of a page, other than code, while the "/" and the letters after it have the link\'s tint. Its rows are Text, Headings, the three lists, Quote, Code block and Divider, then after a line Table and Callout, each with its icon, its name drawn the way its block looks, and a desktop shortcut where available. Divider, Table, and Callout have no shortcut. "Headings" opens the six at its right, or in place under it where there\'s no room. Letters typed after the "/" filter the rows by the start of a word, each heading directly, and a callout\'s kind, such as "warning", finds the one Callout row, with the kind after its name in lighter text. With an on-screen keyboard the menu lies full width above the bar over the keyboard, in two columns, and "Headings" opens the six in place on a light gray patch.',
      },
      story: { inline: false, height: "30rem" },
    },
  },
} satisfies Meta<typeof TypedSlash>;

export default meta;
type Story = StoryObj<typeof meta>;

const dark = { globals: { theme: "dark" } };
const phone = { globals: { viewport: { value: "phone" } } };
/** The menu as it is drawn now: it's hidden until placed, and redrawn above a keyboard. */
const blocks = () => screen.getByRole("listbox", { name: "Block menu" });
const names = (menu: HTMLElement) =>
  within(menu)
    .queryAllByRole("option")
    .map((row) => row.getAttribute("aria-label"));
const sixHeadings = ["Heading 1", "Heading 2", "Heading 3", "Heading 4", "Heading 5", "Heading 6"];

/** "/" in an empty block: the eight text blocks in three groups, then Table and Callout, Text marked. */
export const Open: Story = {
  play: async () => {
    await waitFor(() =>
      expect(names(blocks())).toEqual([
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
      ]),
    );
    await expect(within(blocks()).getAllByRole("separator")).toHaveLength(3);
    await expect(within(blocks()).getByRole("option", { name: "Text" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  },
};
export const OpenDark: Story = { ...Open, ...dark };

/** Down, then Right: the six headings at the side of "Headings", larger the higher. */
export const HeadingsOpen: Story = {
  args: { keys: ["ArrowDown", "ArrowRight"] },
  play: async () => {
    await waitFor(() =>
      expect(names(within(blocks()).getByRole("group", { name: "Headings" }))).toEqual(sixHeadings),
    );
    await waitFor(() =>
      expect(within(blocks()).getByRole("option", { name: "Heading 1" })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
  },
};
export const HeadingsOpenDark: Story = { ...HeadingsOpen, ...dark };

/** What the menus' shared tokens give inside `menu`, so a new glass value needs no change here. */
function menuGlass(menu: HTMLElement) {
  const sample = document.createElement("div");
  sample.style.background = "var(--glass-fill, var(--popover))";
  sample.style.backdropFilter = "blur(var(--glass-blur))";
  menu.append(sample);
  const { backgroundColor, backdropFilter } = getComputedStyle(sample);
  sample.remove();
  return { backgroundColor, backdropFilter };
}

/** The menu and the headings beside it look the same in each Surface style. */
export const HeadingsSurface: Story = {
  tags: ["!autodocs"],
  args: { keys: ["ArrowDown", "ArrowRight"] },
  play: async () => {
    const six = await waitFor(() => within(blocks()).getByRole("group", { name: "Headings" }));
    // With reduced motion, the row shows a moment after the menu does.
    const headings = await waitFor(() =>
      within(blocks()).getByRole("option", { name: "Headings" }),
    );
    const menu = headings.closest<HTMLElement>(".rounded-menu")!;
    // Inside the menu's glass, the headings couldn't blur the page.
    await expect(menu.contains(six)).toBe(false);
    const row = headings.getBoundingClientRect();
    const side = six.getBoundingClientRect();
    await expect(Math.round(side.top - row.top)).toBe(-5);
    await expect(Math.round(side.left - row.right)).toBe(6);
    const root = document.documentElement;
    const before = root.dataset.surface;
    const look = (element: HTMLElement) => {
      const { backgroundColor, backdropFilter, color } = getComputedStyle(element);
      return { backgroundColor, backdropFilter, color };
    };
    try {
      for (const surface of ["glass", "solid", "inverted-glass"]) {
        root.dataset.surface = surface;
        await waitFor(() =>
          expect(menu.classList.contains("dark")).toBe(surface === "inverted-glass"),
        );
        // Read it outside waitFor, which runs again on every change to the page.
        const glass = menuGlass(menu);
        await waitFor(() => expect(look(menu)).toMatchObject(glass));
        // An opaque color has no alpha part.
        const seeThrough = /rgba|\//.test(look(menu).backgroundColor);
        await expect(seeThrough).toBe(surface !== "solid");
        await waitFor(() => expect(look(six)).toEqual(look(menu)));
      }
    } finally {
      if (before === undefined) delete root.dataset.surface;
      else root.dataset.surface = before;
    }
  },
};

/** "/hea": each heading directly, without the "Headings" row. */
export const Filtered: Story = {
  args: { typed: "hea" },
  play: async () => {
    await waitFor(() => expect(names(blocks())).toEqual(sixHeadings));
    await expect(within(blocks()).queryByRole("separator")).toBeNull();
  },
};
export const FilteredDark: Story = { ...Filtered, ...dark };

/** "/tab": Table alone, with no line. */
export const FilteredTable: Story = {
  tags: ["!autodocs"],
  args: { typed: "tab" },
  play: async () => {
    await waitFor(() => expect(names(blocks())).toEqual(["Table"]));
    await expect(within(blocks()).queryByRole("separator")).toBeNull();
  },
};

/** "/warning": one Callout row, with the kind it adds after its name, lighter. */
export const FilteredKind: Story = {
  args: { typed: "warning" },
  play: async () => {
    await waitFor(() => expect(names(blocks())).toEqual(["Callout, Warning"]));
    const row = within(blocks()).getByRole("option", { name: "Callout, Warning" });
    await expect(row).toHaveTextContent(/^CalloutWarning$/);
    const kind = within(row).getByText("Warning");
    await expect(getComputedStyle(kind).color).not.toBe(
      getComputedStyle(within(row).getByText("Callout")).color,
    );
  },
};
export const FilteredKindDark: Story = { ...FilteredKind, ...dark };
export const FilteredKindOnAPhone: Story = {
  ...phone,
  args: { typed: "warning", keyboard: true },
  play: async () => {
    await waitFor(() => expect(blocks()).toHaveAttribute("data-shape", "phone"));
    await waitFor(() => expect(names(blocks())).toEqual(["Callout, Warning"]));
  },
};
export const FilteredKindOnAPhoneDark: Story = {
  ...FilteredKindOnAPhone,
  globals: { ...phone.globals, ...dark.globals },
};

/** Letters no row has. */
export const NoMatches: Story = {
  args: { typed: "xyz" },
  play: async () => {
    await waitFor(() => expect(blocks()).toHaveTextContent("No matches."));
    await expect(within(blocks()).queryAllByRole("option")).toHaveLength(0);
  },
};
export const NoMatchesDark: Story = { ...NoMatches, ...dark };

/** With an on-screen keyboard: full width above the bar over it, in two columns, no keys. */
export const OnAPhone: Story = {
  ...phone,
  args: { keyboard: true },
  play: async () => {
    await waitFor(() => expect(blocks()).toHaveAttribute("data-shape", "phone"));
    // Its bottom is the bar's top.
    await waitFor(() =>
      expect(Math.round(blocks().getBoundingClientRect().bottom)).toBe(
        Math.round(
          screen.getByRole("toolbar", { name: "Page editing" }).getBoundingClientRect().top,
        ),
      ),
    );
    await waitFor(() =>
      expect(within(blocks()).getByRole("option", { name: "Text" })).toHaveTextContent(/^Text$/),
    );
    // Table on its own line after the text blocks, under a line across both columns, and
    // Callout beside it.
    const option = (name: string) =>
      within(blocks()).getByRole("option", { name }).getBoundingClientRect();
    const line = within(blocks()).getByRole("separator").getBoundingClientRect();
    await expect(line.top).toBeGreaterThanOrEqual(option("Divider").bottom);
    await expect(option("Table").top).toBeGreaterThanOrEqual(line.bottom);
    await expect(Math.round(option("Table").left)).toBe(Math.round(option("Code block").left));
    await expect(Math.round(option("Callout").top)).toBe(Math.round(option("Table").top));
    await expect(Math.round(option("Callout").left)).toBe(Math.round(option("Divider").left));
    await expect(line.width).toBeGreaterThan(option("Text").width * 1.5);
  },
};
export const OnAPhoneDark: Story = {
  ...OnAPhone,
  globals: { ...phone.globals, ...dark.globals },
};

/** A press on "Headings" with the keyboard open: the six in place, two to a line. */
export const OnAPhoneHeadingsOpen: Story = {
  ...phone,
  args: { keyboard: true, keys: ["ArrowDown", "Enter"] },
  play: async () => {
    await waitFor(() => expect(blocks()).toHaveAttribute("data-shape", "phone"));
    // Its bottom is the bar's top.
    await waitFor(() =>
      expect(Math.round(blocks().getBoundingClientRect().bottom)).toBe(
        Math.round(
          screen.getByRole("toolbar", { name: "Page editing" }).getBoundingClientRect().top,
        ),
      ),
    );
    await waitFor(() =>
      expect(names(within(blocks()).getByRole("group", { name: "Headings" }))).toEqual(sixHeadings),
    );
  },
};
export const OnAPhoneHeadingsOpenDark: Story = {
  ...OnAPhoneHeadingsOpen,
  globals: { ...phone.globals, ...dark.globals },
};
