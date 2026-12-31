import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { fakeKeyboard } from "../../../.storybook/fake-keyboard";
import { SettingsContext } from "@/settings/settings-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { InPanel } from "./in-panel";
import { QuickSearchSlots } from "./QuickSearch";
import { SourceViewer } from "./SourceViewer";

const longLine = `export const names = [${Array.from({ length: 60 }, (_, index) => `"name-${index}"`).join(", ")}];\n`;

const meta = {
  title: "Nido/SourceViewer",
  component: SourceViewer,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Read-only code with line numbers and syntax highlighting. Turn off wrapping to scroll sideways. Ctrl/Cmd+F searches the file.",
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
  args: {
    language: "markdown",
    source: "# Roadmap\n\n- [ ] Build the desktop workspace\n- [x] Establish Storybook\n",
  },
} satisfies Meta<typeof SourceViewer>;

export default meta;
type Story = StoryObj<typeof meta>;

const textOf = (canvasElement: HTMLElement) =>
  waitFor(() => {
    const text = canvasElement.querySelector<HTMLElement>(".cm-content");
    if (!text) throw new Error("No text yet.");
    return text;
  });
const scroller = (canvasElement: HTMLElement) =>
  canvasElement.querySelector<HTMLElement>(".cm-scroller")!;

/** Tapping read-only text keeps the phone keyboard closed. Tab and Select all still work. */
export const Markdown: Story = {
  play: async ({ canvasElement }) => {
    const text = await textOf(canvasElement);
    await expect(text).toHaveAttribute("contenteditable", "false");
    await expect(text).toHaveAttribute("aria-readonly", "true");
    await expect(text).toHaveAccessibleName("Source viewer");
    await userEvent.tab();
    await expect(text).toHaveFocus();
    await userEvent.keyboard("x{Backspace}{Enter}");
    await expect(text).toHaveTextContent("# Roadmap");
    await userEvent.keyboard("{Control>}a{/Control}");
    await waitFor(() =>
      expect(canvasElement.querySelector(".cm-selectionBackground")).not.toBeNull(),
    );
  },
};

export const TypeScript: Story = {
  args: {
    language: "typescript",
    source: "export function greet(name: string): string {\n  return `Hello, ${name}!`;\n}\n",
  },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(canvasElement.querySelector(".nido-syntax-keyword")).toHaveTextContent("export"),
    );
  },
};

export const LongLines: Story = {
  args: { language: "typescript", source: longLine },
  play: async ({ canvasElement }) => {
    const text = await textOf(canvasElement);
    const { scrollWidth, clientWidth } = scroller(canvasElement);
    await expect(scrollWidth).toBe(clientWidth);
    await expect(text.querySelector(".cm-line")!.clientHeight).toBeGreaterThan(21);
  },
};

/** Turn off wrapping to scroll sideways through long lines. */
export const LongLinesUnwrapped: Story = {
  args: { language: "typescript", source: longLine },
  decorators: [
    (Story) => (
      <SettingsContext
        value={{
          connection: "live",
          ready: true,
          snapshot: {
            status: "ok",
            client: null,
            revision: "r",
            values: { ...DEFAULT_SETTING_VALUES, "source.wrapLongLines": false },
            sources: DEFAULT_SETTING_SOURCES,
            issues: [],
          },
        }}
      >
        <Story />
      </SettingsContext>
    ),
  ],
  play: async ({ canvasElement }) => {
    const text = await textOf(canvasElement);
    const { scrollWidth, clientWidth } = scroller(canvasElement);
    await expect(scrollWidth).toBeGreaterThan(clientWidth);
    await expect(text.querySelector(".cm-line")!.clientHeight).toBe(21);
  },
};

const pressSearch = () =>
  userEvent.keyboard(
    /^mac/i.test(navigator.platform) ? "{Meta>}[KeyF]{/Meta}" : "{Control>}[KeyF]{/Control}",
  );

/** Ctrl/Cmd+F opens file search. Escape closes it. */
export const Search: Story = {
  args: {
    language: "typescript",
    source: Array.from({ length: 100 }, (_, index) => `const value${index} = ${index};`).join("\n"),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const text = await textOf(canvasElement);
    await pressSearch();
    const field = await canvas.findByRole("textbox", { name: "Search text" });
    await waitFor(() => expect(field).toHaveFocus());

    await userEvent.type(field, "VALUE9");
    const row = within(canvas.getByRole("search"));
    await expect(row.getByText("1/11")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect(row.getByText("2/11")).toBeVisible();
    await waitFor(() => expect(text).toHaveTextContent("const value90 = 90;"));
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}{Shift>}{Enter}{/Shift}");
    await expect(row.getByText("11/11")).toBeVisible();

    const marked = () => canvasElement.querySelectorAll(".cm-selectionBackground, .cm-searchMatch");
    await waitFor(() => expect(marked()).not.toHaveLength(0));
    // When the query no longer matches, both the selection and the highlights should disappear.
    await userEvent.type(field, "z");
    await expect(row.getByText("0/0")).toBeVisible();
    await waitFor(() => expect(marked()).toHaveLength(0));
    // Backspace should return to the same match.
    await userEvent.type(field, "{Backspace}");
    await expect(row.getByText("11/11")).toBeVisible();

    await userEvent.clear(field);
    await userEvent.type(field, "nothing like it");
    await expect(row.getByText("0/0")).toBeVisible();
    await expect(row.getByRole("button", { name: "Find next" })).toBeDisabled();

    await userEvent.keyboard("{Escape}");
    await expect(canvas.queryByRole("search")).toBeNull();
    await expect(text).toHaveFocus();
  },
};

/** Both the current match and the other match use the normal text color for `export`. */
export const MatchedKeywords: Story = {
  args: { language: "typescript", source: "export const first = 1;\nexport const second = 2;\n" },
  play: async ({ canvasElement }) => {
    const text = await textOf(canvasElement);
    const keyword = () => canvasElement.querySelector(".nido-syntax-keyword");
    await waitFor(() => expect(keyword()).not.toBeNull());
    const { color } = getComputedStyle(text);
    await expect(keyword()).not.toHaveStyle({ color });
    await pressSearch();
    const field = await within(canvasElement).findByRole("textbox", { name: "Search text" });
    await userEvent.type(field, "export");
    await waitFor(async () => {
      const matches = [...canvasElement.querySelectorAll(".cm-searchMatch")];
      await expect(matches).toHaveLength(2);
      for (const match of matches) {
        await expect(match.querySelector("span") ?? match).toHaveStyle({ color });
      }
    });
  },
};

const keyboard = fakeKeyboard();

/** Provide the same search slot as WorkspacePage on phones. */
function PhonePage({ children }: { children: ReactNode }) {
  const [top, setTop] = useState<HTMLElement | null>(null);
  return (
    <div className="bg-background fixed inset-0 flex flex-col">
      <div ref={setTop} className="contents" />
      <div className="min-h-0 flex-1">
        <QuickSearchSlots value={{ top, over: null }}>{children}</QuickSearchSlots>
      </div>
    </div>
  );
}

/** The current match stays between the search bar and the keyboard. */
export const SearchOnPhone: Story = {
  args: Search.args,
  globals: { viewport: { value: "phone" } },
  parameters: { docs: { story: { inline: false, height: "700px" } } },
  decorators: [
    (Story) => (
      <PhonePage>
        <Story />
      </PhonePage>
    ),
  ],
  beforeEach: keyboard.fake,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const text = await textOf(canvasElement);
    await pressSearch();
    const field = await canvas.findByRole("textbox", { name: "Search text" });
    await waitFor(() => expect(field).toHaveFocus());
    await userEvent.type(field, "value2");
    const bar = canvas.getByRole("search");
    await waitFor(() => expect(bar).toHaveTextContent("1/11"));
    let bottom = window.innerHeight;
    const inView = () => {
      const match = canvasElement.querySelector(".cm-searchMatch-selected")!;
      const place = match.getBoundingClientRect();
      expect(place.top).toBeGreaterThanOrEqual(bar.getBoundingClientRect().bottom);
      expect(place.bottom).toBeLessThanOrEqual(bottom);
    };
    // Without scrolling, the keyboard would cover the match on line 26.
    for (let step = 0; step < 6; step += 1) {
      await userEvent.click(canvas.getByRole("button", { name: "Find next" }));
    }
    await waitFor(() => expect(bar).toHaveTextContent("7/11"));
    await waitFor(inView);
    await userEvent.click(field);
    keyboard.open();
    bottom = keyboard.top();
    await waitFor(inView);
    keyboard.close();
    await userEvent.click(canvas.getByRole("button", { name: "Close search" }));
    await expect(canvas.queryByRole("search")).toBeNull();
    await expect(text).toHaveFocus();
  },
};

/** A match on the first line stays visible below the search row. */
export const SearchOnFirstLine: Story = {
  args: {
    language: "",
    source: `first ${"word ".repeat(400)}`.concat("\nlast line".repeat(60)),
  },
  decorators: [
    (Story) => (
      <div className="h-96 w-80">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await textOf(canvasElement);
    await pressSearch();
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search text" }), "first");
    const row = canvas.getByRole("search");
    await expect(within(row).getByText("1/1")).toBeVisible();
    await waitFor(() => {
      const match = canvasElement.querySelector(".cm-searchMatch")!.getBoundingClientRect();
      return expect(match.top).toBeGreaterThanOrEqual(row.getBoundingClientRect().bottom);
    });

    // After scrolling down, closing search should keep the text in place.
    const view = scroller(canvasElement);
    view.scrollTop = 500;
    const firstLine = () => canvasElement.querySelector(".cm-line")!.getBoundingClientRect().top;
    const before = firstLine();
    // Checking only the final position would miss a one-frame jump with reduced motion.
    const frames: { scrolled: number; moved: number }[] = [];
    view.addEventListener("scroll", () =>
      frames.push({ scrolled: view.scrollTop, moved: Math.abs(firstLine() - before) }),
    );
    await userEvent.keyboard("{Escape}");
    await expect(canvas.queryByRole("search")).toBeNull();
    await waitFor(() => expect(frames.at(-1)?.scrolled).toBeLessThan(500));
    await expect(Math.max(...frames.map(({ moved }) => moved))).toBeLessThan(2);
  },
};

/** Press Shift+Right five times to select "alpha" without the space after it. */
async function selectFirstWord(canvasElement: HTMLElement) {
  const text = await textOf(canvasElement);
  text.focus();
  await userEvent.keyboard("{Control>}{Home}{/Control}{Shift>}{ArrowRight>5/}{/Shift}");
  await waitFor(() =>
    expect(canvasElement.querySelector(".cm-selectionBackground")).not.toBeNull(),
  );
}

/** Ctrl/Cmd+F copies the selection into the search field. Typing replaces that copy. */
export const SearchForSelection: Story = {
  args: { language: "", source: "alpha beta alpha gamma alpha" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await selectFirstWord(canvasElement);
    await pressSearch();
    const field = await canvas.findByRole("textbox", { name: "Search text" });
    await expect(field).toHaveValue("alpha");
    await userEvent.keyboard("gamma");
    await expect(field).toHaveValue("gamma");
    await expect(canvas.getByText("1/1")).toBeVisible();

    // With search still open, Ctrl/Cmd+F should select the new query too.
    await selectFirstWord(canvasElement);
    await pressSearch();
    await expect(field).toHaveValue("alpha");
    await userEvent.keyboard("beta");
    await expect(field).toHaveValue("beta");
  },
};

/** F3 searches for the selected text. Press it again to find the next match. */
export const SearchWithF3: Story = {
  args: { language: "", source: "alpha beta alpha gamma alpha" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const text = await textOf(canvasElement);
    await selectFirstWord(canvasElement);
    await userEvent.keyboard("{F3}");
    await expect(await canvas.findByRole("textbox", { name: "Search text" })).toHaveValue("alpha");
    const row = canvas.getByRole("search");
    await expect(within(row).getByText("1/3")).toBeVisible();
    text.focus();
    await userEvent.keyboard("{F3}");
    await expect(within(row).getByText("2/3")).toBeVisible();
  },
};

/** When F3 opens search, typing replaces the text in the search field. */
export const TypeAfterF3: Story = {
  args: SearchWithF3.args,
  play: async ({ canvasElement }) => {
    await selectFirstWord(canvasElement);
    await userEvent.keyboard("{F3}");
    const field = await within(canvasElement).findByRole("textbox", { name: "Search text" });
    await expect(field).toHaveValue("alpha");
    await userEvent.keyboard("gamma");
    await expect(field).toHaveValue("gamma");
  },
};

/** Ctrl/Cmd+F searches the file only when the right panel has focus. */
export const SearchInSidePanel: Story = {
  decorators: [
    (Story) => (
      <div className="flex">
        <section data-panel="main">
          <button type="button">In the page</button>
        </section>
        <aside data-panel="right" aria-label="Right panel" className="flex-1">
          <div data-held-page>
            <button type="button">In the panel</button>
            <InPanel value>
              <Story />
            </InPanel>
          </div>
        </aside>
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await textOf(canvasElement);
    const cancelled: boolean[] = [];
    const record = (event: KeyboardEvent) => {
      if (event.code !== "KeyF") return;
      cancelled.push(event.defaultPrevented);
      // Keep the browser's find closed in this story.
      event.preventDefault();
    };
    window.addEventListener("keydown", record);
    try {
      canvas.getByRole("button", { name: "In the page" }).focus();
      await pressSearch();
      await expect(canvas.queryByRole("search")).toBeNull();
      canvas.getByRole("button", { name: "In the panel" }).focus();
      await pressSearch();
      await expect(await canvas.findByRole("search")).toBeVisible();
      await expect(cancelled).toEqual([false, true]);
    } finally {
      window.removeEventListener("keydown", record);
    }
  },
};
