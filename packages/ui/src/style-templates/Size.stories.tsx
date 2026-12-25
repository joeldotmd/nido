import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { Button } from "../components/button";
import { UiIcon } from "../icons/UiIcon";
import { applySize, defaultSize, isSize, type Size } from "./templates";

const meta = {
  title: "UI/Size",
  parameters: {
    docs: {
      description: {
        component:
          "Appearance → Size on the page (`data-size` on `<html>`, from `templates.ts`): Small and Large scale the size unit in `tokens.css` by 0.9 and 1.1, so buttons, fields, menus and rows take less or more room. Text, icons and page layout, such as a panel's padding, keep their size. Storybook's Size switch picks one.",
      },
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** What the test measures at one size: a button's height, its icon's, and a panel's gutter. */
function measure(size: Size, canvasElement: HTMLElement) {
  applySize(size);
  const button = canvasElement.querySelector("button");
  const icon = button?.querySelector("svg");
  const gutter = canvasElement.querySelector("[data-gutter]");
  if (!button || !icon || !gutter) throw new Error("The story has no button, icon or gutter.");
  return {
    height: button.getBoundingClientRect().height,
    icon: icon.getBoundingClientRect().width,
    gutter: getComputedStyle(gutter).paddingLeft,
  };
}

/**
 * A button inside a panel's padding. Its height follows Size, while its icon and the panel's gutter
 * stay as they are at Normal.
 */
export const FollowsSize: Story = {
  render: () => (
    <div data-gutter className="px-(--panel-padding-x)">
      <Button variant="outline">
        <UiIcon icon="ui.search" />
        Search
      </Button>
    </div>
  ),
  play: async ({ canvasElement, globals }) => {
    const shown = isSize(globals.size) ? globals.size : defaultSize;
    try {
      const normal = measure("normal", canvasElement);
      const small = measure("small", canvasElement);
      const large = measure("large", canvasElement);
      await expect(small.height).toBeCloseTo(normal.height * 0.9, 1);
      await expect(large.height).toBeCloseTo(normal.height * 1.1, 1);
      for (const other of [small, large]) {
        await expect(other.icon).toBe(normal.icon);
        await expect(other.gutter).toBe(normal.gutter);
      }
    } finally {
      applySize(shown);
    }
  },
};
