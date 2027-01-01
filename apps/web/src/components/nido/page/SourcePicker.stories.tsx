import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, userEvent, waitFor } from "storybook/test";
import { withWorkspace } from "../../../../.storybook/story-router";
import { SourcePicker } from "./SourcePicker";
import { choiceOf, loadLanguages, type SourceBlockKind } from "./source-kinds";

/** A Page's block with the picker open under its label. */
function PickerOnBlock({
  kind,
  label,
  body,
  onPick,
  onClose,
}: {
  kind: SourceBlockKind;
  label: string;
  body: string;
  onPick: () => void;
  onClose: () => void;
}) {
  const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
  return (
    <div className="nido-markdown max-w-xl p-10 pb-96">
      <p>The plan so far.</p>
      <div className="nido-opaque" data-picking="">
        <span ref={setAnchor} className="nido-source-kind" data-pick="">
          {label}
        </span>
        <pre className="nido-code-block">
          <code>{body}</code>
        </pre>
      </div>
      <p>Check in is after four.</p>
      {anchor ? (
        <SourcePicker anchor={anchor} current={choiceOf(kind)} onPick={onPick} onClose={onClose} />
      ) : null}
    </div>
  );
}

const meta = {
  title: "Nido/Page/SourcePicker",
  tags: ["autodocs"],
  component: PickerOnBlock,
  decorators: [withWorkspace],
  // The picker opens once its languages have loaded.
  beforeEach: async () => {
    await loadLanguages();
  },
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The kind and language picker, opened from the label at a code block's or a closed fence's top left. A search field at the top has the focus; under it the list scrolls: Math and Diagram, a line, then Plain text and the languages A to Z. It opens scrolled to the current kind or language, checked. Typing narrows the list to the names holding the letters, shown in bold, the first highlighted; Enter picks the highlighted one, the arrow keys move it, Escape closes. With nothing found it says “No matches”.",
      },
      story: { inline: false, height: "30rem" },
    },
  },
  args: {
    kind: { type: "code", language: "typescript" },
    label: "TypeScript",
    body: "const total = 4;",
    onPick: fn(),
    onClose: fn(),
  },
} satisfies Meta<typeof PickerOnBlock>;

export default meta;
type Story = StoryObj<typeof meta>;

const field = () => screen.findByRole("combobox", { name: "Search" });
const option = (name: string) => screen.getByRole("option", { name });
const highlighted = () => {
  const input = screen.getByRole("combobox", { name: "Search" });
  const id = input.getAttribute("aria-activedescendant");
  return id === null ? null : document.getElementById(id)?.textContent;
};

/** Opened on a code block: the search has the focus, and the current language is checked. */
export const OnACodeBlock: Story = {
  play: async () => {
    const search = await field();
    await waitFor(() => expect(search).toHaveFocus());
    // The page must never show through the field.
    expect(getComputedStyle(search).backgroundColor).not.toMatch(/rgba|\//);
    expect(option("TypeScript")).toHaveAttribute("aria-checked", "true");
    expect(option("Python")).toHaveAttribute("aria-checked", "false");
    // The check is drawn at its size, once the opening animation is over.
    await waitFor(() =>
      expect(option("TypeScript").querySelector("svg")?.getBoundingClientRect().width).toBe(16),
    );
    expect(highlighted()).toBe("TypeScript");
    // Opened scrolled so the current one shows.
    const list = screen.getByRole("listbox");
    const row = option("TypeScript").getBoundingClientRect();
    const box = list.getBoundingClientRect();
    expect(row.top).toBeGreaterThanOrEqual(box.top);
    expect(row.bottom).toBeLessThanOrEqual(box.bottom + 1);
  },
};

/** Typing narrows the list, the first match highlighted; Enter picks it. */
export const TypingNarrows: Story = {
  play: async ({ args }) => {
    await userEvent.type(await field(), "py");
    expect(screen.getAllByRole("option")[0]?.textContent).toBe("Python");
    expect(screen.queryByRole("option", { name: "TypeScript" })).toBeNull();
    expect(highlighted()).toBe("Python");
    await userEvent.keyboard("{Enter}");
    expect(args.onPick).toHaveBeenCalledWith(expect.objectContaining({ label: "Python" }));
  },
};

/** The arrow keys move the highlight; a click picks too. */
export const ArrowKeys: Story = {
  args: { kind: { type: "fence", name: "math" }, label: "Math", body: "e^{i\\pi} + 1 = 0" },
  play: async ({ args }) => {
    await field();
    expect(highlighted()).toBe("Math");
    expect(option("Math")).toHaveAttribute("aria-checked", "true");
    await userEvent.keyboard("{ArrowDown}");
    expect(highlighted()).toBe("Diagram");
    await userEvent.keyboard("{ArrowDown}");
    expect(highlighted()).toBe("Plain text");
    await userEvent.keyboard("{ArrowUp}{ArrowUp}{ArrowUp}");
    expect(highlighted()).toBe("Math");
    await userEvent.click(option("SQL"));
    expect(args.onPick).toHaveBeenCalledWith(expect.objectContaining({ label: "SQL" }));
  },
};

/** Nothing found: the list says so, and Enter picks nothing. */
export const NoMatches: Story = {
  play: async ({ args }) => {
    await userEvent.type(await field(), "zzz");
    await waitFor(() => expect(screen.getByText("No matches")).toBeVisible());
    expect(screen.queryAllByRole("option")).toEqual([]);
    await userEvent.keyboard("{Enter}");
    expect(args.onPick).not.toHaveBeenCalled();
  },
};

/** Escape closes it. */
export const EscapeCloses: Story = {
  play: async ({ args }) => {
    await field();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(args.onClose).toHaveBeenCalled());
  },
};
