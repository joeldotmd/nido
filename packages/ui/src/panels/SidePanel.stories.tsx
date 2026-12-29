import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { Button } from "../components/button";
import { UiIcon } from "../icons/UiIcon";
import { cn } from "../cn";
import { PANEL_MIN_WIDTH, SIDE_PANEL_WIDTH, SidePanel, type SidePanelPosition } from "./SidePanel";

/**
 * A side panel beside a main panel, with a button that opens it again once it's closed: its top
 * row has a view's name, and its bar holds its toggle, then one icon.
 */
function SidePanelExample({
  position,
  beside,
  initialWidth,
  maximized = false,
  rowSlidesAway = false,
  newPage = false,
  keepsBar = false,
}: {
  position: SidePanelPosition;
  beside: boolean;
  initialWidth?: number;
  maximized?: boolean;
  rowSlidesAway?: boolean;
  /** A "New page" button in the panel that closes it and shows a title field on the page. */
  newPage?: boolean;
  /** Keep the activity bar visible when the panel closes. */
  keepsBar?: boolean;
}) {
  const [open, setOpen] = useState(true);
  const [titled, setTitled] = useState(false);
  const [width, setWidth] = useState(initialWidth ?? SIDE_PANEL_WIDTH[position].initial);
  const toggle = (action: "Open" | "Close", onClick: () => void) => (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={`${action} ${position} panel`}
      onClick={onClick}
    >
      <UiIcon icon="ui.action.close" />
    </Button>
  );
  const bar = (
    <div
      className={cn(
        "border-divider flex w-(--activity-bar-width) shrink-0 justify-center py-(--activity-bar-padding-y)",
        position === "left" ? "border-r" : "border-l",
      )}
    >
      <UiIcon icon="ui.action.details" />
    </div>
  );
  const panel = (
    <SidePanel
      position={position}
      open={open}
      onClose={() => setOpen(false)}
      beside={beside}
      width={width}
      onWidthChange={setWidth}
      maximized={maximized}
      topRow={
        rowSlidesAway
          ? { "data-maximize-row": true, className: "absolute inset-x-0 top-0 -translate-y-full" }
          : undefined
      }
      header={<h2 className="text-ui-base truncate px-2 font-semibold">notes.md</h2>}
      toggle={(close) => toggle("Close", close)}
      bar={bar}
      closed={keepsBar ? { toggle: toggle("Open", () => setOpen(true)), bar } : undefined}
    >
      <p className="text-muted-foreground text-ui-sm p-6">Markdown file in inbox</p>
      {newPage ? (
        <Button
          variant="outline"
          className="mx-6"
          onClick={() => {
            setOpen(false);
            setTitled(true);
          }}
        >
          New page
        </Button>
      ) : null}
    </SidePanel>
  );
  return (
    <div className="bg-chrome text-foreground flex h-svh">
      {position === "left" ? panel : null}
      <main hidden={maximized} className="bg-canvas min-w-0 flex-1 p-6">
        <Button variant="outline" onClick={() => setOpen(true)}>
          Open panel
        </Button>
        {titled ? <TitleField /> : null}
      </main>
      {position === "right" ? panel : null}
    </div>
  );
}

/** A new page's title, which takes focus once it shows, as the panel is still closing. */
function TitleField() {
  return (
    <input
      aria-label="Title"
      defaultValue="Untitled"
      className="mt-4 block"
      ref={(element) => {
        if (!element) return;
        requestAnimationFrame(() => {
          element.focus();
          element.select();
        });
      }}
    />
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
          "A panel at the left or right edge of the window (`position`), beside the main panel, such as the Explorer on the left and an item's details on the right. Its top row holds the shown view's header; its activity bar runs down its outer edge beside the view, with its toggle at the top, in the panel's outer corner, level with the top row. Maximized, it fills the window, with no resize edge and no toggle. Beside the main panel it keeps the width it's given; dragging its inner edge resizes it, as do the arrow keys, Home and End once the edge has focus. Side-by-side panels each keep at least 240 px. A side panel can expand until the main panel reaches that minimum. On narrow screens (`beside` off) it slides in from its own edge over a dimmed page, as a dialog, and on a phone it fills the screen: Escape, its toggle or a tap on the dimmed page closes it. With `closed`, the activity bar and toggle stay at the window edge when you close the panel. Screen readers announce an open panel as “Left panel” or “Right panel”.",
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
 * When the panel closes, the bar stays at the window edge and the toggle keeps its position and
 * focus. The resize handle and panel landmark disappear.
 */
function closesToItsBar(position: SidePanelPosition): Story["play"] {
  return async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const close = canvas.getByRole("button", { name: `Close ${position} panel` });
    const at = close.getBoundingClientRect();
    await userEvent.click(close);
    await expect(canvas.queryByRole("complementary")).toBeNull();
    await expect(canvas.queryByRole("separator")).toBeNull();
    const open = canvas.getByRole("button", { name: `Open ${position} panel` });
    await expect(open).toHaveFocus();
    await expect(open.getBoundingClientRect()).toEqual(at);
    const bar = canvasElement.querySelector(`[data-panel-bar="${position}"]`)!;
    // With reduced motion every change still takes 1ms, so the panel's border goes a moment later.
    await waitFor(() => expect(bar.getBoundingClientRect().width).toBe(48));
    const box = bar.getBoundingClientRect();
    await expect(position === "left" ? box.left : box.right).toBe(
      position === "left" ? 0 : canvasElement.ownerDocument.body.clientWidth,
    );
    await userEvent.click(open);
    await expect(panelOf(canvasElement, position)).toBeVisible();
    await expect(canvas.getByRole("button", { name: `Close ${position} panel` })).toHaveFocus();
    // Left closed, to show it.
    await userEvent.click(canvas.getByRole("button", { name: `Close ${position} panel` }));
  };
}

export const ClosedKeepsItsBar: Story = {
  args: { keepsBar: true },
  play: closesToItsBar("right"),
};

export const LeftClosedKeepsItsBar: Story = {
  args: { position: "left", keepsBar: true },
  play: closesToItsBar("left"),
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

/** A new page's title keeps focus when the side panel finishes closing. */
export const TitleKeepsFocusAsItCloses: Story = {
  // Run with animations so the title takes focus before the panel tries to restore it.
  tags: ["motion"],
  args: { beside: false, newPage: true },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    // The panel would normally return focus to “Open panel”.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull());
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Open panel" }));
    const panel = await body.findByRole("dialog", { name: NAMES.right });
    await userEvent.click(within(panel).getByRole("button", { name: "New page" }));
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull());
    const title = within(canvasElement).getByRole<HTMLInputElement>("textbox", { name: "Title" });
    await waitFor(() => expect(title).toHaveFocus());
    await expect([title.selectionStart, title.selectionEnd]).toEqual([0, "Untitled".length]);
  },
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

/** Maximized with its top row slid away, its bar runs up to the panel's top. */
export const MaximizedRowSlidAway: Story = {
  args: { maximized: true, rowSlidesAway: true },
  play: async ({ canvasElement }) => {
    const panel = panelOf(canvasElement, "right");
    const bar = panel.querySelector("svg:not(button svg)")!.parentElement!;
    await expect(bar.getBoundingClientRect().top).toBe(panel.getBoundingClientRect().top);
  },
};

/**
 * Where `position`'s toggle sits: at the top of the bar, above its icon, in the panel's outer
 * corner, and level with the name in the top row.
 */
async function toggleAtTopOfBar(canvasElement: HTMLElement, position: SidePanelPosition) {
  const panel = panelOf(canvasElement, position);
  const toggle = within(panel)
    .getByRole("button", { name: `Close ${position} panel` })
    .getBoundingClientRect();
  const heading = within(panel).getByRole("heading", { name: "notes.md" });
  const name = heading.getBoundingClientRect();
  const row = heading
    .closest<HTMLElement>("[class*='panel-header-height']")!
    .getBoundingClientRect();
  const iconElement = panel.querySelector("svg:not(button svg)")!;
  const icon = iconElement.getBoundingClientRect();
  const bar = iconElement.parentElement!.getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  await expect(toggle.bottom).toBeLessThanOrEqual(icon.top);
  await expect(
    Math.abs(toggle.top + toggle.height / 2 - (name.top + name.height / 2)),
  ).toBeLessThan(1);
  if (position === "left") {
    await expect(toggle.left - box.left).toBeLessThan(12);
    // The bar runs up to the top, so the top row starts where it ends.
    await expect(row.left).toBeGreaterThanOrEqual(bar.right - 0.5);
  } else {
    await expect(box.right - toggle.right).toBeLessThan(12);
    // The bar runs up to the top, so the top row stops where it starts.
    await expect(row.right).toBeLessThanOrEqual(bar.left + 0.5);
  }
}

/** The left panel's toggle is at the top of its bar, in the top left corner. */
export const LeftTopRow: Story = {
  args: { position: "left" },
  play: ({ canvasElement }) => toggleAtTopOfBar(canvasElement, "left"),
};

/** The right panel's toggle is at the top of its bar, in the top right corner. */
export const RightTopRow: Story = {
  play: ({ canvasElement }) => toggleAtTopOfBar(canvasElement, "right"),
};
