import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { SettingsContext } from "@/settings/settings-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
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
          "A file's text, read-only, with line numbers and code colors, filling its parent. Long lines wrap, or scroll sideways when the setting is off. Ctrl/⌘+F opens the search row. SourceMode loads it lazily.",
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

/** Ctrl/Cmd+F opens search from anywhere. Escape closes it. */
export const Search: Story = {
  args: {
    language: "typescript",
    source: Array.from({ length: 100 }, (_, index) => `const value${index} = ${index};`).join("\n"),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const text = await textOf(canvasElement);
    const mac = /^mac/i.test(navigator.platform);
    await userEvent.keyboard(mac ? "{Meta>}[KeyF]{/Meta}" : "{Control>}[KeyF]{/Control}");
    const field = await canvas.findByRole("textbox", { name: "Search text" });
    await waitFor(() => expect(field).toHaveFocus());

    await userEvent.type(field, "VALUE9");
    const row = within(canvas.getByRole("search"));
    await expect(row.getByText("1 of 11")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect(row.getByText("2 of 11")).toBeVisible();
    await waitFor(() => expect(text).toHaveTextContent("const value90 = 90;"));
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}{Shift>}{Enter}{/Shift}");
    await expect(row.getByText("11 of 11")).toBeVisible();

    await userEvent.clear(field);
    await userEvent.type(field, "nothing like it");
    await expect(row.getByText("No matches")).toBeVisible();
    await expect(row.getByRole("button", { name: "Find next" })).toBeDisabled();

    await userEvent.keyboard("{Escape}");
    await expect(canvas.queryByRole("search")).toBeNull();
    await expect(text).toHaveFocus();
  },
};
