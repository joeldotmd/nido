import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { PreviewControls } from "./PreviewControls";

/** A frame the size of a small Preview area, with `backdrop` behind the controls. */
function Backdrop({ backdrop, children }: { backdrop: string; children: ReactNode }) {
  return (
    <div className={`relative h-72 w-[40rem] max-w-full overflow-hidden ${backdrop}`}>
      {children}
    </div>
  );
}

const meta = {
  title: "Nido/PreviewControls",
  component: PreviewControls,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Preview controls for an image or SVG: Zoom out, the zoom field (type a percent, or pick Fit, Fit width, 50%, 100%, 200% or 400%) and Zoom in, then the file's dimensions and size. Floating, they sit over the file on the surface Appearance → Surface style picks (switch it in the toolbar above), readable over any file; docked, they sit in a bar of their own. In a narrow area, only − % + stay, and the dimensions move to More controls. The buttons turn off at the ends of the zoom range, 10% and 2000%.",
      },
    },
  },
  render: (args) => (
    <Backdrop backdrop="bg-subtle">
      <PreviewControls {...args} />
    </Backdrop>
  ),
  args: {
    position: "bottom-center",
    layout: "floating",
    shown: true,
    compact: false,
    scale: 1,
    atMin: false,
    atMax: false,
    readout: { text: "3000 × 2000 · 4.1 MB", spoken: "3000 by 2000 pixels, 4.1 MB" },
    showReadout: true,
    onStep: fn(),
    onZoom: fn(),
    onFit: fn(),
    hold: fn(),
  },
} satisfies Meta<typeof PreviewControls>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The defaults: at the bottom center, with the file's dimensions and size. */
export const Default: Story = {
  play: async ({ canvas, args }) => {
    const toolbar = canvas.getByRole("toolbar", { name: "Preview controls" });
    await expect(within(toolbar).getByRole("combobox", { name: "Zoom level" })).toHaveValue("100%");
    await expect(within(toolbar).getByText("3000 by 2000 pixels, 4.1 MB")).toHaveClass("sr-only");
    await userEvent.click(within(toolbar).getByRole("button", { name: "Zoom in" }));
    await expect(args.onStep).toHaveBeenCalledWith(1);
    await userEvent.click(within(toolbar).getByRole("button", { name: "Zoom out" }));
    await expect(args.onStep).toHaveBeenCalledWith(-1);
  },
};

/** The zoom field's presets open above it at the bottom; a typed percent applies on Enter, even past a highlighted preset. */
export const ZoomField: Story = {
  play: async ({ canvas, args }) => {
    const field = canvas.getByRole("combobox", { name: "Zoom level" });
    await userEvent.click(field);
    const presets = canvas.getByRole("listbox", { name: "Zoom presets" });
    await expect(field).toHaveAttribute("aria-expanded", "true");
    await expect(presets.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      field.getBoundingClientRect().top,
    );
    await userEvent.click(within(presets).getByRole("option", { name: "Fit width" }));
    await expect(args.onFit).toHaveBeenCalledWith("fit-width");
    await expect(field).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(field);
    // A typed percent wins over a preset the pointer passed over.
    await userEvent.hover(canvas.getByRole("option", { name: "Fit" }));
    await userEvent.keyboard("250{Enter}");
    await expect(args.onZoom).toHaveBeenCalledWith(2.5);
  },
};

/** At 2000%, Zoom in is off; at 10%, Zoom out is. */
export const AtTheLargestZoom: Story = {
  args: { scale: 20, atMax: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("button", { name: "Zoom in" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Zoom out" })).toBeEnabled();
    await expect(canvas.getByRole("combobox", { name: "Zoom level" })).toHaveValue("2000%");
  },
};

/** In a narrow area: − % +, and More controls with the file's dimensions and size. */
export const Compact: Story = {
  args: { compact: true },
  render: (args) => (
    <div className="bg-subtle relative h-72 w-[22rem] overflow-hidden">
      <PreviewControls {...args} />
    </div>
  ),
  play: async ({ canvas, args }) => {
    await expect(canvas.queryByText("3000 by 2000 pixels, 4.1 MB")).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "More controls" }));
    const menu = await within(document.body).findByRole("menu", { name: "More controls" });
    await expect(within(menu).getByText("3000 by 2000 pixels, 4.1 MB")).toBeInTheDocument();
    await expect(args.hold).toHaveBeenCalledWith("menu", true);
    // Escape closes it and gives focus back to the button.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
    await expect(canvas.getByRole("button", { name: "More controls" })).toHaveFocus();
  },
};

/** At the top right, with the presets opening below the field. */
export const TopRight: Story = {
  args: { position: "top-right" },
  play: async ({ canvas }) => {
    const toolbar = canvas.getByRole("toolbar", { name: "Preview controls" });
    const area = toolbar.parentElement!.getBoundingClientRect();
    const bar = toolbar.getBoundingClientRect();
    await expect([Math.round(area.right - bar.right), Math.round(bar.top - area.top)]).toEqual([
      16, 16,
    ]);
    const field = canvas.getByRole("combobox", { name: "Zoom level" });
    await userEvent.click(field);
    await expect(
      canvas.getByRole("listbox", { name: "Zoom presets" }).getBoundingClientRect().top,
    ).toBeGreaterThanOrEqual(field.getBoundingClientRect().bottom);
  },
};

/** Hidden while idle: faded out and passing the pointer through, but still there for keys. */
export const HiddenWhileIdle: Story = {
  args: { shown: false },
  play: async ({ canvas }) => {
    const toolbar = canvas.getByRole("toolbar", { name: "Preview controls" });
    await waitFor(() => expect(getComputedStyle(toolbar).opacity).toBe("0"));
    await expect(getComputedStyle(toolbar).pointerEvents).toBe("none");
    await expect(canvas.getByRole("button", { name: "Zoom in" })).toBeEnabled();
  },
};

/** Docked: in a bar of their own, on the page's background. */
export const Docked: Story = {
  args: { layout: "docked" },
  render: (args) => (
    <div className="flex h-72 w-[40rem] max-w-full flex-col overflow-hidden border">
      <div className="bg-subtle flex-1" />
      <PreviewControls {...args} />
    </div>
  ),
  play: async ({ canvas }) => {
    const toolbar = canvas.getByRole("toolbar", { name: "Preview controls" });
    await expect(toolbar).not.toHaveClass("nido-floating-surface");
    await expect(getComputedStyle(toolbar).position).toBe("static");
  },
};

/** Over a white file, the surface's edge and text stay clear. */
export const OverWhite: Story = {
  render: (args) => (
    <Backdrop backdrop="bg-white">
      <PreviewControls {...args} />
    </Backdrop>
  ),
};

/** Over a black file too. */
export const OverBlack: Story = {
  render: (args) => (
    <Backdrop backdrop="bg-black">
      <PreviewControls {...args} />
    </Backdrop>
  ),
};

/** The Solid surface style: an opaque surface, the menus' color. */
export const Solid: Story = {
  globals: { surface: "solid" },
  render: OverBlack.render,
  play: async ({ canvas }) => {
    const toolbar = canvas.getByRole("toolbar", { name: "Preview controls" });
    // An opaque color has no alpha part.
    await expect(getComputedStyle(toolbar).backgroundColor).not.toMatch(/rgba|\//);
  },
};

/** The Inverted glass surface style makes the controls dark in the Light theme. */
export const InvertedGlass: Story = {
  globals: { surface: "inverted-glass" },
  render: OverWhite.render,
  play: async ({ canvas }) => {
    const toolbar = canvas.getByRole("toolbar", { name: "Preview controls" });
    await expect(getComputedStyle(toolbar).colorScheme).toBe("dark");
  },
};

/** And light in the Dark theme, with the Light theme's text on its buttons. */
export const InvertedGlassDark: Story = {
  globals: { surface: "inverted-glass", theme: "dark" },
  render: OverBlack.render,
  play: async ({ canvas }) => {
    const toolbar = canvas.getByRole("toolbar", { name: "Preview controls" });
    await expect(getComputedStyle(toolbar).colorScheme).toBe("light");
    await expect(getComputedStyle(toolbar).color).toBe("oklch(0.28908 0 0)");
  },
};

/** The zoom list blurs the file behind it, as the other menus do, and stays at the field. */
export const ZoomListSurface: Story = {
  render: OverBlack.render,
  play: async ({ canvas }) => {
    const field = canvas.getByRole("combobox", { name: "Zoom level" });
    await userEvent.click(field);
    const list = canvas.getByRole("listbox", { name: "Zoom presets" });
    const toolbar = canvas.getByRole("toolbar", { name: "Preview controls" });
    // Inside the bar's glass, the list couldn't blur the file.
    await expect(toolbar.contains(list)).toBe(false);
    const sample = document.createElement("li");
    sample.style.background = "var(--glass-fill, var(--popover))";
    sample.style.backdropFilter = "blur(var(--glass-blur))";
    list.append(sample);
    const { backgroundColor, backdropFilter } = getComputedStyle(sample);
    sample.remove();
    await expect(backdropFilter).not.toBe("blur(0px)");
    await expect(getComputedStyle(list).backgroundColor).toBe(backgroundColor);
    await expect(getComputedStyle(list).backdropFilter).toBe(backdropFilter);
    const center = (element: HTMLElement) => {
      const { left, width } = element.getBoundingClientRect();
      return left + width / 2;
    };
    // The list follows a bar that has just moved a frame later.
    await waitFor(() => expect(Math.abs(center(list) - center(field))).toBeLessThanOrEqual(1));
    const gap = field.getBoundingClientRect().top - list.getBoundingClientRect().bottom;
    await expect(gap).toBeGreaterThan(0);
    await expect(gap).toBeLessThan(20);
  },
};

/** In the Dark theme, glass follows it. */
export const DarkTheme: Story = {
  globals: { theme: "dark" },
  render: OverWhite.render,
};
