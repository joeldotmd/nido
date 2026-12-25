import type { Meta, StoryObj } from "@storybook/react-vite";
import { applySize, defaultSize, isSize } from "@nido/ui/style-templates";
import { expect, waitFor, within } from "storybook/test";
import { useContentsGridRowHeight } from "./ContentsGrid";
import { useContentsTableRowHeight } from "./ContentsTable";
import { useNavRowHeight } from "./use-nav-row-height";

/** The three row heights the virtual lists space their rows by, as numbers. */
function RowHeights() {
  const heights = {
    "Sidebar row": useNavRowHeight(),
    "Contents table row": useContentsTableRowHeight(),
    "Contents grid row": useContentsGridRowHeight(),
  };
  return (
    <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1">
      {Object.entries(heights).map(([name, pixels]) => (
        <div key={name} className="contents">
          <dt>{name}</dt>
          <dd aria-label={name}>{pixels}</dd>
        </div>
      ))}
    </dl>
  );
}

const meta = {
  title: "Nido/RowHeights",
  component: RowHeights,
  parameters: {
    docs: {
      description: {
        component:
          "The row heights the sidebar tree, the folder picker and a folder's Contents table and grid space their virtual rows by. They're read from tokens.css as numbers, and read again when the style template or Appearance → Size changes.",
      },
    },
  },
} satisfies Meta<typeof RowHeights>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The test changes Size after the rows were measured, as the settings do, and each height follows
 * it. In Luma at Normal, a sidebar row is 36px, a table row 48px and a grid row 96px (an 80px card
 * and its 16px gap, which keeps its size).
 */
export const FollowSize: Story = {
  play: async ({ canvasElement, globals }) => {
    const canvas = within(canvasElement);
    const shown = isSize(globals.size) ? globals.size : defaultSize;
    const heights = () =>
      ["Sidebar row", "Contents table row", "Contents grid row"].map((name) =>
        Number(canvas.getByLabelText(name).textContent),
      );
    try {
      applySize("normal");
      await waitFor(() => expect(heights()).toEqual([36, 48, 96]));
      applySize("large");
      await waitFor(() => {
        const [nav, table, grid] = heights();
        expect(nav).toBeCloseTo(39.6, 1);
        expect(table).toBeCloseTo(52.8, 1);
        expect(grid).toBeCloseTo(104, 1);
      });
      applySize("small");
      await waitFor(() => {
        const [nav, table, grid] = heights();
        expect(nav).toBeCloseTo(32.4, 1);
        expect(table).toBeCloseTo(43.2, 1);
        expect(grid).toBeCloseTo(88, 1);
      });
    } finally {
      applySize(shown);
    }
  },
};
