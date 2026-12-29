import type { Meta, StoryObj } from "@storybook/react-vite";
import { ICON_SIZE_VALUES } from "@nido/core/setting-choices";
import { ActivityBar } from "@nido/ui";
import { styleTemplates } from "@nido/ui/style-templates";
import { expect } from "storybook/test";
import { ItemIcon } from "./ItemIcon";
import { MaximizeButton } from "./MaximizeButton";
import { SidebarEntry } from "./SidebarEntry";

const nothing = () => undefined;

const meta = {
  title: "Nido/Icon sizes",
  parameters: {
    docs: {
      description: {
        component:
          "Compare Small, Medium, and Large in all seven styles. Look at the activity bar, the Maximize button, and the folder icon and arrow in Explorer. The icons change size while the buttons and rows stay the same size.",
      },
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Expected sizes are in pixels except for `file`, which scales with the row’s font size. */
const EXPECTED = {
  small: { activityBar: 18, topRow: 18, file: 1.4, arrow: 12 },
  medium: { activityBar: 21, topRow: 20, file: 1.55, arrow: 14 },
  large: { activityBar: 24, topRow: 22, file: 1.7, arrow: 16 },
} as const;

/**
 * Setting Size to Small shrinks the buttons. The icon settings stay the same, so check that the
 * icons still fit.
 */
const CONTROL_SIZES = ["normal", "small"] as const;

const cell = (style: string, controls: string, size: string) => `${style} ${controls} ${size}`;

const CELLS = styleTemplates.flatMap((style) =>
  CONTROL_SIZES.flatMap((controls) => ICON_SIZE_VALUES.map((size) => ({ style, controls, size }))),
);

function find(root: Element, selector: string) {
  const element = root.querySelector(selector);
  if (!element) throw new Error(`No element matches ${selector}.`);
  return element;
}

/**
 * Measure the icon and button widths and the larger of the horizontal and vertical distances between
 * their centers.
 */
function measure(button: Element, icon: Element) {
  const outer = button.getBoundingClientRect();
  const inner = icon.getBoundingClientRect();
  return {
    icon: inner.width,
    button: outer.width,
    offCenter: Math.max(
      Math.abs(inner.left + inner.right - outer.left - outer.right) / 2,
      Math.abs(inner.top + inner.bottom - outer.top - outer.bottom) / 2,
    ),
  };
}

export const EveryStyle: Story = {
  name: "All three icon sizes in every style",
  render: () => (
    <div className="grid grid-cols-3 gap-4 p-4">
      {CELLS.map(({ style, controls, size }) => (
        <div
          key={cell(style, controls, size)}
          data-cell={cell(style, controls, size)}
          data-style-template={style}
          data-size={controls}
          data-interface-icon-size={size}
          data-file-icon-size={size}
          className="bg-sidebar flex h-28"
        >
          <ActivityBar
            contexts={[
              { id: "explorer", label: "Explorer", icon: "ui.navigation.projects" },
              { id: "chats", label: "Chats", icon: "ui.projection.chats" },
            ]}
            current="explorer"
            onChoose={nothing}
          />
          <div className="min-w-0 flex-1 p-1">
            <MaximizeButton maximized={false} onToggle={nothing} />
            <SidebarEntry
              depth={0}
              label="wiki"
              icon={<ItemIcon kind="container" name="wiki" />}
              expand={{ open: false, onOpenChange: nothing, label: "wiki contents" }}
            />
          </div>
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    for (const [style, controls] of styleTemplates.flatMap((style) =>
      CONTROL_SIZES.map((controls) => [style, controls] as const),
    )) {
      const rowHeights: number[] = [];
      const buttonSizes: number[] = [];
      for (const size of ICON_SIZE_VALUES) {
        const root = find(canvasElement, `[data-cell="${cell(style, controls, size)}"]`);
        const expected = EXPECTED[size];
        const where = cell(style, controls, size);

        const tab = find(root, "[data-nido-part='activity-bar-button']");
        const bar = measure(tab, find(tab, "svg"));
        expect(bar.icon, where).toBeCloseTo(expected.activityBar, 1);
        const maximize = find(root, "[aria-label='Maximize']");
        const top = measure(maximize, find(maximize, "svg"));
        // In Dense with Size set to Small, the button is 21.6 px wide. That leaves 19.6 px for the
        // icon.
        expect(top.icon, where).toBeCloseTo(Math.min(expected.topRow, top.button - 2), 1);
        for (const { icon, button, offCenter } of [bar, top]) {
          expect(button - icon, where).toBeGreaterThanOrEqual(1);
          expect(offCenter, where).toBeLessThanOrEqual(0.5);
        }

        const row = find(root, "[data-nido-part='sidebar-row']");
        const file = find(row, "button:not([data-entry-arrow]) > :first-child");
        const text = Number.parseFloat(getComputedStyle(file).fontSize);
        expect(file.getBoundingClientRect().width, where).toBeCloseTo(text * expected.file, 1);
        const arrow = find(row, "[data-entry-arrow] svg");
        expect(arrow.getBoundingClientRect().width, where).toBeCloseTo(expected.arrow, 1);

        rowHeights.push(Math.round(row.getBoundingClientRect().height * 10));
        buttonSizes.push(Math.round((bar.button + top.button) * 10));
      }
      expect(new Set(rowHeights).size, `${style} ${controls}`).toBe(1);
      expect(new Set(buttonSizes).size, `${style} ${controls}`).toBe(1);
    }
  },
};
