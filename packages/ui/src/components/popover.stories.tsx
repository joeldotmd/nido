import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef } from "react";
import { expect, waitFor, within } from "storybook/test";
import { Button } from "./button";
import { Input } from "./input";
import { FIELD_ON_GLASS } from "./menu-surface";
import { Popover } from "./popover";

function PopoverExample() {
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button ref={anchor} variant="outline">
        Link
      </Button>
      <Popover anchor={anchor} onClose={() => {}} aria-label="Link" className="w-64 p-3">
        <Input className={FIELD_ON_GLASS} aria-label="Address" placeholder="Paste a link" />
      </Popover>
    </>
  );
}

const meta = {
  title: "UI/Popover",
  component: PopoverExample,
  parameters: { layout: "centered" },
} satisfies Meta<typeof PopoverExample>;

export default meta;
type Story = StoryObj<typeof meta>;

const popover = () => within(document.body).findByRole("dialog", { name: "Link" });

/** The page can show through the popover, but it shouldn’t show through the field. */
export const Glass: Story = {
  play: async () => {
    const shown = await popover();
    const field = within(shown).getByRole("textbox", { name: "Address" });
    await expect(getComputedStyle(shown).backdropFilter).toBe("blur(12px)");
    // An opaque color has no alpha part.
    await expect(getComputedStyle(field).backgroundColor).not.toMatch(/rgba|\//);
  },
};

/** On Inverted glass in the light theme, the field should look the same as it does on a dark page. */
export const InvertedGlass: Story = {
  globals: { surface: "inverted-glass" },
  play: async () => {
    const shown = await popover();
    await waitFor(() => expect(shown).toHaveClass("dark"));
    const field = within(shown).getByRole("textbox", { name: "Address" });
    // Read the colors once their transition has ended.
    await waitFor(() => expect(field.getAnimations()).toHaveLength(0));
    const inside = getComputedStyle(field);
    const { backgroundColor, backgroundImage, borderColor, color } = inside;
    // Use the page’s dark theme as the reference for all the field colors.
    const page = document.documentElement;
    page.classList.add("dark");
    page.dataset.surface = "glass";
    try {
      await waitFor(() => expect(shown).not.toHaveClass("dark"));
      await waitFor(() => expect(inside.backgroundColor).toBe(backgroundColor));
      await waitFor(() => expect(inside.backgroundImage).toBe(backgroundImage));
      await waitFor(() => expect(inside.borderColor).toBe(borderColor));
      await waitFor(() => expect(inside.color).toBe(color));
    } finally {
      page.classList.remove("dark");
      page.dataset.surface = "inverted-glass";
    }
  },
};

/** In the dark theme, the field should look the same as it does on a light page. */
export const InvertedGlassDark: Story = {
  globals: { surface: "inverted-glass", theme: "dark" },
  play: async () => {
    const shown = await popover();
    await waitFor(() => expect(shown).toHaveClass("light"));
    const field = within(shown).getByRole("textbox", { name: "Address" });
    await waitFor(() => expect(field.getAnimations()).toHaveLength(0));
    const inside = getComputedStyle(field);
    const { backgroundColor, backgroundImage, borderColor, color } = inside;
    const page = document.documentElement;
    page.classList.remove("dark");
    page.dataset.surface = "glass";
    try {
      await waitFor(() => expect(shown).not.toHaveClass("light"));
      await waitFor(() => expect(inside.backgroundColor).toBe(backgroundColor));
      await waitFor(() => expect(inside.backgroundImage).toBe(backgroundImage));
      await waitFor(() => expect(inside.borderColor).toBe(borderColor));
      await waitFor(() => expect(inside.color).toBe(color));
    } finally {
      page.classList.add("dark");
      page.dataset.surface = "inverted-glass";
    }
  },
};
