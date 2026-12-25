import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { SaveStatusIndicator } from "./SaveStatusIndicator";

const meta = {
  title: "Nido/SaveStatusIndicator",
  tags: ["autodocs"],
  component: SaveStatusIndicator,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          'A file\'s save status from its save queue (`save-queue.ts`). Saving covers the 1s wait before a save and the save itself; Not saved shows only after a save fails, until one goes through, in the error color (icon and word, no pill); Saved otherwise. Each state has its own icon role (`ui.save.saved`, `ui.save.saving`, `ui.save.not-saved`), still, never moving. Where the bar holding it is under 512px wide, only the icon shows; the word stays for screen readers. Screen readers announce only "Not saved" and the "Saved" that ends it, not every change while typing. The Page bar shows it before the mode dropdown.',
      },
    },
  },
  args: { status: "saved" },
} satisfies Meta<typeof SaveStatusIndicator>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The bar's word for each status; screen readers get it from here too. */
const word = (canvas: HTMLElement, text: string) =>
  within(canvas).getByText(text, { selector: ":not([role=status])" });

export const Saved: Story = {
  play: async ({ canvasElement }) => {
    const shown = word(canvasElement, "Saved");
    await expect(shown).toBeVisible();
    await expect(shown.parentElement).not.toHaveClass("text-destructive-text");
    // Nothing is announced when a file opens.
    await expect(within(canvasElement).getByRole("status")).toBeEmptyDOMElement();
  },
};

export const Saving: Story = {
  args: { status: "saving" },
  play: async ({ canvasElement }) => {
    await expect(word(canvasElement, "Saving")).toBeVisible();
  },
};

/** In the error color, icon and word; the others aren't. */
export const NotSaved: Story = {
  args: { status: "not-saved" },
  play: async ({ canvasElement }) => {
    const status = word(canvasElement, "Not saved").parentElement!;
    await expect(status).toHaveClass("text-destructive-text");
    // The icon draws in the word's color.
    await expect(getComputedStyle(status.querySelector("svg")!).color).toBe(
      getComputedStyle(status).color,
    );
  },
};

const allStatuses = () => (
  <div className="flex items-center gap-6">
    <SaveStatusIndicator status="saved" />
    <SaveStatusIndicator status="saving" />
    <SaveStatusIndicator status="not-saved" />
  </div>
);

/** Every status side by side. */
export const AllStatuses: Story = { render: allStatuses };

/** In a bar under 512px wide, as on a phone, only the icon shows; screen readers still read the word. */
export const NarrowBar: Story = {
  render: () => <div className="@container/bar w-[511px]">{allStatuses()}</div>,
  play: async ({ canvasElement }) => {
    for (const text of ["Saved", "Saving", "Not saved"]) {
      const shown = word(canvasElement, text);
      await expect(shown.parentElement!.querySelector("svg")).toBeVisible();
      await expect(shown.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    }
  },
};
