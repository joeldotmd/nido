import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { NidoLogo } from "./NidoLogo";

const meta = {
  title: "Nido/NidoLogo",
  tags: ["autodocs"],
  component: NidoLogo,
  args: { variant: "symbol", size: 64 },
  parameters: {
    docs: {
      description: {
        component:
          'The Nido logo from the app-ready artwork in `assets/brand/`: the filled symbol, the same on every theme, with the word "nido" in Nido Ink on light themes and white on dark, switching with the theme. Variants: `symbol`, `textmark`, and the `horizontal` and `stacked` lockups. `size` is the image\'s height in pixels; each file already holds the brand\'s clear space (`docs/brand/README.md`), and no variant goes below its minimum size. Its `alt` is "Nido", or empty with `decorative` when the word "Nido" is shown as text right next to it.',
      },
    },
  },
} satisfies Meta<typeof NidoLogo>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The symbol at the size the not-connected page uses. */
export const Symbol: Story = {
  play: async ({ canvasElement }) => {
    const logo = within(canvasElement).getByRole("img", { name: "Nido" });
    await expect(logo).toHaveAttribute("src", expect.stringMatching(/\/logo[-.]/));
    await expect(logo.getBoundingClientRect().height).toBe(64);
  },
};

/** On a dark theme the symbol stays the same filled artwork. */
export const SymbolDark: Story = {
  globals: { theme: "dark" },
  // The theme class lives on the shared <html>, so an inline Docs story would darken the whole page.
  parameters: { docs: { story: { inline: false, height: "120px" } } },
  play: async ({ canvasElement }) => {
    const logos = within(canvasElement).getAllByRole("img", { name: "Nido" });
    await expect(logos).toHaveLength(1);
    await expect(logos[0]).toHaveAttribute("src", expect.stringMatching(/\/logo[-.]/));
  },
};

export const AllVariants: Story = {
  render: () => (
    <div className="flex flex-wrap items-end gap-6">
      <NidoLogo variant="symbol" size={48} />
      <NidoLogo variant="textmark" size={48} />
      <NidoLogo variant="horizontal" size={56} />
      <NidoLogo variant="stacked" size={96} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const logos = within(canvasElement).getAllByRole("img", { name: "Nido" });
    await expect(logos).toHaveLength(4);
    // The lockup keeps its own proportions.
    const lockup = logos[2]!.getBoundingClientRect();
    await expect(Math.round(lockup.width)).toBe(Math.round((56 * 4556) / 1668));
  },
};

/** On a dark theme the lockup with the word "nido" in white shows instead. */
export const Dark: Story = {
  args: { variant: "horizontal", size: 56 },
  globals: { theme: "dark" },
  // The theme class lives on the shared <html>, so an inline Docs story would darken the whole page.
  parameters: { docs: { story: { inline: false, height: "120px" } } },
  play: async ({ canvasElement }) => {
    const logo = within(canvasElement).getByRole("img", { name: "Nido" });
    await expect(logo).toHaveAttribute("src", expect.stringContaining("lockup-dark"));
  },
};

/** Next to the word "Nido" the logo is decorative, so the name isn't read twice. */
export const Decorative: Story = {
  render: () => (
    <div className="flex items-center gap-3">
      <NidoLogo size={32} decorative />
      <span className="font-semibold">Nido</span>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("img")).toBeNull();
  },
};

/** Sizes below a variant's minimum are raised to it. */
export const MinimumSize: Story = {
  args: { variant: "symbol", size: 8 },
  play: async ({ canvasElement }) => {
    const logo = within(canvasElement).getByRole("img", { name: "Nido" });
    await expect(logo.getBoundingClientRect().height).toBe(16);
  },
};
