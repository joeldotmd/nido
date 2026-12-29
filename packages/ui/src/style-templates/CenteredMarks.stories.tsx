import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { Checkbox } from "../components/checkbox";
import { RadioGroup, RadioGroupItem } from "../components/radio-group";
import { Switch } from "../components/switch";
import { styleTemplates } from "./templates";

const meta = {
  title: "UI/Control alignment",
  parameters: {
    docs: {
      description: {
        component:
          "This story measures the space around radio dots, check marks, and switch thumbs in every style and size.",
      },
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const sizes = ["small", "default", "large"] as const;

/**
 * Returns the gaps between `box` and `mark` on all four sides, rounded to the nearest tenth of a
 * pixel.
 */
function spaceAround(box: Element, mark: Element | null) {
  if (!mark) throw new Error("Unable to find the mark inside the control.");
  const outer = box.getBoundingClientRect();
  const inner = mark.getBoundingClientRect();
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    top: round(inner.top - outer.top),
    right: round(outer.right - inner.right),
    bottom: round(outer.bottom - inner.bottom),
    left: round(inner.left - outer.left),
  };
}

export const EveryStyle: Story = {
  name: "Every style and size",
  render: () => (
    <div className="grid gap-3">
      {styleTemplates.flatMap((style) =>
        sizes.map((size) => (
          <div
            key={`${style} ${size}`}
            data-control-row={`${style} ${size}`}
            data-style-template={style}
          >
            <div data-size={size} className="flex items-center gap-3">
              <RadioGroup defaultValue="on" aria-label={`Radio, ${style}, ${size}`}>
                <RadioGroupItem value="on" aria-label="On" />
              </RadioGroup>
              <Checkbox defaultChecked aria-label={`Checkbox, ${style}, ${size}`} />
              <Switch aria-label={`Switch off, ${style}, ${size}`} />
              <Switch defaultChecked aria-label={`Switch on, ${style}, ${size}`} />
            </div>
          </div>
        )),
      )}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const rows = [...canvasElement.querySelectorAll("[data-control-row]")];
    await expect(rows).toHaveLength(styleTemplates.length * sizes.length);
    const uneven = rows.flatMap((row) => {
      const space = (control: string, mark: string) =>
        [...row.querySelectorAll(`[data-slot="${control}"]`)].map((box) =>
          spaceAround(box, box.querySelector(mark)),
        );
      const [radio] = space("radio-group-item", '[data-slot="radio-group-indicator"] span');
      const [checkbox] = space("checkbox", "svg");
      const [off, on] = space("switch", '[data-slot="switch-thumb"]');
      if (!radio || !checkbox || !off || !on)
        throw new Error("Unable to find all four controls in the row.");
      const name = row.getAttribute("data-control-row");
      return Object.entries({
        radio: Object.values(radio),
        checkbox: Object.values(checkbox),
        // The gap on the left when the switch is off should match the gap on the right when it’s on.
        "switch height": [off.top, off.bottom, on.top, on.bottom],
        "switch width": [off.left, on.right],
      }).flatMap(([part, sides]) =>
        new Set(sides).size === 1 ? [] : [`${name} ${part}: ${sides.join(", ")}`],
      );
    });
    await expect(uneven).toEqual([]);
  },
};
