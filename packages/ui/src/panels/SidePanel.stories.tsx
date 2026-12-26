import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { Button } from "../components/button";
import { UiIcon } from "../icons/UiIcon";
import { cn } from "../cn";
import { PANEL_MIN_WIDTH, SIDE_PANEL_WIDTH, SidePanel, type SidePanelPosition } from "./SidePanel";

/**
 * A side panel beside a main panel, with a button that opens it again once it's closed: its top
 * row has its toggle and a view's name, and its bar holds one icon.
 */
function SidePanelExample({
  position,
  beside,
  initialWidth,
  maximized = false,
}: {
  position: SidePanelPosition;
  beside: boolean;
  initialWidth?: number;
  maximized?: boolean;
}) {
  const [open, setOpen] = useState(true);
  const [width, setWidth] = useState(initialWidth ?? SIDE_PANEL_WIDTH[position].initial);
  const panel = (
    <SidePanel
      position={position}
      open={open}
      onClose={() => setOpen(false)}
      beside={beside}
      width={width}
      onWidthChange={setWidth}
      maximized={maximized}
      header={<h2 className="text-ui-base truncate px-2 font-semibold">notes.md</h2>}
      toggle={(close) => (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Close ${position} panel`}
          onClick={close}
        >
          <UiIcon icon="ui.action.close" />
        </Button>
      )}
      bar={
        <div
          className={cn(
            "border-divider flex w-(--activity-bar-width) shrink-0 justify-center py-(--activity-bar-padding-y)",
            position === "left" ? "border-r" : "border-l",
          )}
        >
          <UiIcon icon="ui.action.details" />
        </div>
      }
    >
      <p className="text-muted-foreground text-ui-sm p-6">Markdown file in inbox</p>
    </SidePanel>
  );
  return (
    <div className="bg-chrome text-foreground flex h-svh">
      {position === "left" ? panel : null}
      <main hidden={maximized} className="bg-canvas min-w-0 flex-1 p-6">
        <Button variant="outline" onClick={() => setOpen(true)}>
          Open panel
        </Button>
      </main>
      {position === "right" ? panel : null}
    </div>
  );
}

const meta = {
  title: "UI/SidePanel",
  tags: ["autodocs"],
  component: SidePanelExample,
  args: { position: "right", beside: true },
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, height: "28rem" },
      description: {
        component:
          "A panel at the left or right edge of the window (`position`), beside the main panel, such as the Explorer on the left and an item's details on the right. Its top row holds its toggle at the panel's outer end and the shown view's header; below it, its activity bar sits at its outer edge beside the view. Maximized, it fills the window, with no resize edge and no toggle. Beside the main panel it keeps the width it's given; dragging its inner edge resizes it, as do the arrow keys, Home and End once the edge has focus. Side-by-side panels each keep at least 240 px. A side panel can expand until the main panel reaches that minimum. On narrow screens (`beside` off) it slides in from its own edge over a dimmed page, as a dialog, and on a phone it fills the screen: Escape, its toggle or a tap on the dimmed page closes it. Screen readers call it \"Left panel\" or \"Right panel\" either way.",
      },
    },
  },
} satisfies Meta<typeof SidePanelExample>;

export default meta;
type Story = StoryObj<typeof meta>;

const NAMES = { left: "Left panel", right: "Right panel" } as const;

const panelOf = (canvasElement: HTMLElement, position: SidePanelPosition) =>
  within(canvasElement).getByRole("complementary", { name: NAMES[position] });

export const Right: Story = {};

export const Left: Story = { args: { position: "left" } };

/** Close takes it away, and it opens again at the same width. */
export const CloseAndOpen: Story = {
  args: { initialWidth: 480 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Close right panel" }));
    await expect(canvas.queryByRole("complementary")).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Open panel" }));
    await expect(panelOf(canvasElement, "right").getBoundingClientRect().width).toBe(480);
  },
};

/**
 * The arrow keys move the inner edge, widening the panel toward the main panel. Home gives the
 * smallest width, and End the largest the room allows: all of it but one panel's smallest width.
 */
function resizeWithKeys(position: SidePanelPosition): Story["play"] {
  const { min, initial } = SIDE_PANEL_WIDTH[position];
  const [wider, narrower] =
    position === "right" ? ["{ArrowLeft}", "{ArrowRight}"] : ["{ArrowRight}", "{ArrowLeft}"];
  return async ({ canvasElement }) => {
    const panel = panelOf(canvasElement, position);
    const edge = within(panel).getByRole("separator", { name: `${NAMES[position]} width` });
    edge.focus();
    await userEvent.keyboard(wider);
    await expect(edge).toHaveAttribute("aria-valuenow", String(initial + 16));
    await userEvent.keyboard(narrower + narrower);
    await expect(edge).toHaveAttribute("aria-valuenow", String(initial - 16));
    await userEvent.keyboard("{Home}");
    await expect(edge).toHaveAttribute("aria-valuenow", String(min));
    // With reduced motion every change still takes 1ms, so the width settles a moment later.
    await waitFor(() => expect(panel.getBoundingClientRect().width).toBe(min));
    await userEvent.keyboard("{End}");
    const room = panel.parentElement!.clientWidth;
    await expect(edge).toHaveAttribute("aria-valuenow", String(room - PANEL_MIN_WIDTH));
    await expect(edge).toHaveAttribute("aria-valuemax", String(room - PANEL_MIN_WIDTH));
    await waitFor(() => expect(panel.getBoundingClientRect().width).toBe(room - PANEL_MIN_WIDTH));
  };
}

export const ResizeWithKeys: Story = { play: resizeWithKeys("right") };

export const LeftResizeWithKeys: Story = {
  args: { position: "left" },
  play: resizeWithKeys("left"),
};

/** Dragging the inner edge toward the main panel widens the panel, and away from it narrows it. */
function resizeByDragging(position: SidePanelPosition): Story["play"] {
  const { min, initial } = SIDE_PANEL_WIDTH[position];
  // Toward the main panel: to the left for the right panel, to the right for the left one.
  const toward = position === "right" ? -1 : 1;
  return async ({ canvasElement }) => {
    const panel = panelOf(canvasElement, position);
    const edge = within(panel).getByRole("separator", { name: `${NAMES[position]} width` });
    const drag = (from: number, to: number) => {
      fireEvent.pointerDown(edge, { button: 0, clientX: from });
      fireEvent.pointerMove(edge, { clientX: (from + to) / 2 });
      fireEvent.pointerMove(edge, { clientX: to });
      fireEvent.pointerUp(edge, { button: 0, clientX: to });
    };
    // Moves reach the window, so the page draws each width a moment later.
    drag(500, 500 + toward * 100);
    await waitFor(() => expect(panel.getBoundingClientRect().width).toBe(initial + 100));
    await expect(edge).toHaveAttribute("aria-valuenow", String(initial + 100));
    // Once let go, the edge stays put, even after the page draws again.
    fireEvent.pointerMove(edge, { clientX: 0 });
    await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
    await expect(edge).toHaveAttribute("aria-valuenow", String(initial + 100));
    // A drag past the smallest width stops there.
    drag(500, 500 - toward * 1000);
    await waitFor(() => expect(edge).toHaveAttribute("aria-valuenow", String(min)));
  };
}

export const ResizeByDragging: Story = { play: resizeByDragging("right") };

export const LeftResizeByDragging: Story = {
  args: { position: "left" },
  play: resizeByDragging("left"),
};

/**
 * Over the page it slides in from its own edge, with no resize edge; on a phone it fills the
 * screen. Escape closes it, and so does a tap on the dimmed page.
 */
function overThePage(position: SidePanelPosition, phone: boolean): Story["play"] {
  return async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const panel = await body.findByRole("dialog", { name: NAMES[position] });
    await expect(within(panel).queryByRole("separator")).toBeNull();
    await expect(panel).toHaveClass(`data-open:slide-in-from-${position}`);
    await waitFor(() => {
      const box = panel.getBoundingClientRect();
      if (position === "right") expect(Math.round(box.right)).toBe(window.innerWidth);
      else expect(Math.round(box.left)).toBe(0);
      if (phone) expect(Math.round(box.width)).toBe(window.innerWidth);
      else expect(box.width).toBeLessThan(window.innerWidth);
    });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull());

    const opener = within(canvasElement).getByRole("button", { name: "Open panel" });
    if (!phone) {
      // A tap on the dimmed page, which shows beside the panel.
      await userEvent.click(opener);
      await body.findByRole("dialog", { name: NAMES[position] });
      const dimmed = canvasElement.ownerDocument.querySelector<HTMLElement>(
        '[data-slot="sheet-overlay"]',
      );
      await userEvent.click(dimmed!);
      await waitFor(() => expect(body.queryByRole("dialog")).toBeNull());
    }

    // Opened again, to show it.
    await userEvent.click(opener);
    await expect(await body.findByRole("dialog", { name: NAMES[position] })).toBeVisible();
  };
}

export const OverThePage: Story = {
  args: { beside: false },
  globals: { viewport: { value: "phone" } },
  play: overThePage("right", true),
};

export const LeftOverThePage: Story = {
  args: { position: "left", beside: false },
  globals: { viewport: { value: "phone" } },
  play: overThePage("left", true),
};

/** On a tablet it covers part of the page, which stays in sight, dimmed. */
export const OverThePageOnTablet: Story = {
  args: { beside: false },
  globals: { viewport: { value: "tablet" } },
  play: overThePage("right", false),
};

export const LeftOverThePageOnTablet: Story = {
  args: { position: "left", beside: false },
  globals: { viewport: { value: "tablet" } },
  play: overThePage("left", false),
};

/** Maximized, it fills the window: no resize edge, and no toggle, as Restore brings the rest back. */
export const Maximized: Story = {
  args: { maximized: true },
  play: async ({ canvasElement }) => {
    const panel = panelOf(canvasElement, "right");
    await expect(panel.getBoundingClientRect().width).toBe(
      canvasElement.ownerDocument.body.clientWidth,
    );
    await expect(within(panel).queryByRole("separator")).toBeNull();
    await expect(within(panel).queryByRole("button", { name: "Close right panel" })).toBeNull();
  },
};

/** The left panel's toggle comes first in its top row, and its bar sits at its left edge. */
export const LeftTopRow: Story = {
  args: { position: "left" },
  play: async ({ canvasElement }) => {
    const panel = panelOf(canvasElement, "left");
    const toggle = within(panel).getByRole("button", { name: "Close left panel" });
    const name = within(panel).getByRole("heading", { name: "notes.md" });
    await expect(toggle.getBoundingClientRect().right).toBeLessThanOrEqual(
      name.getBoundingClientRect().left,
    );
    // One row: the toggle and the name share it.
    await expect(
      Math.abs(toggle.getBoundingClientRect().top - panel.getBoundingClientRect().top),
    ).toBeLessThan(10);
  },
};

/** The right panel's toggle is last in its top row, at the window's right edge. */
export const RightTopRow: Story = {
  play: async ({ canvasElement }) => {
    const panel = panelOf(canvasElement, "right");
    const toggle = within(panel).getByRole("button", { name: "Close right panel" });
    const name = within(panel).getByRole("heading", { name: "notes.md" });
    await expect(name.getBoundingClientRect().right).toBeLessThanOrEqual(
      toggle.getBoundingClientRect().left,
    );
    await expect(
      panel.getBoundingClientRect().right - toggle.getBoundingClientRect().right,
    ).toBeLessThan(12);
  },
};
