import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import {
  ActivityBar,
  type ActivityBarAction,
  type ActivityBarContext,
  type ActivityBarTab,
} from "./ActivityBar";
import { cn } from "../cn";
import { UiIcon } from "../icons/UiIcon";
import { HOLD_MS } from "./use-hold-to-move";

type Context = "projects" | "explorer" | "pages";

const CONTEXTS: ActivityBarContext<Context>[] = [
  { id: "projects", label: "Projects", icon: "ui.navigation.projects" },
  { id: "explorer", label: "Explorer", icon: "ui.projection.explorer" },
  { id: "pages", label: "Pages", icon: "ui.projection.pages" },
];

/** The bar with the list it switches, as the left panel draws them. */
function ActivityBarExample({
  position = "left",
  contexts = CONTEXTS,
  onChoose,
  onReorder,
  actions,
  tabs,
  height = 320,
}: {
  position?: "left" | "right";
  contexts?: ActivityBarContext<string>[];
  onChoose?(id: string): void;
  /** Lets the contexts move, keeping the new order as the Web app keeps the setting. */
  onReorder?(order: string[]): void;
  actions?: ActivityBarAction[];
  /** Tabs the panel holds, under the contexts. */
  tabs?: ActivityBarTab[];
  height?: number;
}) {
  const [current, setCurrent] = useState(contexts[1]?.id ?? contexts[0]?.id ?? "");
  const [currentTab, setCurrentTab] = useState<string | null>(null);
  const [order, setOrder] = useState(contexts.map((context) => context.id));
  const shown = order.flatMap((id) => contexts.find((context) => context.id === id) ?? []);
  const label =
    tabs?.find((tab) => tab.id === currentTab)?.label ??
    contexts.find((context) => context.id === current)?.label;
  return (
    <div
      className={cn(
        "bg-sidebar text-sidebar-foreground flex w-[296px] border",
        position === "right" && "flex-row-reverse",
      )}
      style={{ height }}
    >
      <ActivityBar
        position={position}
        contexts={shown}
        current={current}
        controls="activity-bar-list"
        actions={actions}
        tabs={tabs}
        currentTab={currentTab}
        onChooseTab={setCurrentTab}
        onReorder={
          onReorder &&
          ((next) => {
            setOrder(next);
            onReorder(next);
          })
        }
        onChoose={(id) => {
          setCurrent(id);
          setCurrentTab(null);
          onChoose?.(id);
        }}
      />
      <div id="activity-bar-list" role="tabpanel" aria-label={label} className="text-ui-sm p-3">
        {label} list
      </div>
    </div>
  );
}

const meta = {
  title: "UI/ActivityBar",
  tags: ["autodocs"],
  component: ActivityBarExample,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "The bar on a side panel's outer edge (`position`): one icon button per context, top to bottom. On the right, its border faces left and its tooltips open to the left, toward the panel's content. Choosing a context shows its list beside the bar; the Web app also opens the context's home view in the main panel. It's a vertical tab list: Tab reaches the current context, the arrow keys, Home and End move focus, and Enter or Space chooses. Each button's tooltip and spoken name is the context's name. It's 48px wide with 36px buttons; on a phone, 52px wide with 44px tap targets. When the contexts don't fit, they scroll and fade at their bottom edge. Actions, such as Settings in the Web app, are plain buttons kept at the bottom of the bar, out of the scroll and outside the tab list; each is its own Tab stop and shows its name the same way. With `onReorder`, a context moves: press and hold it for half a second, with a click or a tap, and it lifts and follows the pointer up and down while the others make room; letting go keeps the new order, and Escape puts it back. A touch that moves before the hold is up scrolls the bar as usual. Alt+Up and Alt+Down move the focused context, which keeps focus. Screen readers hear the keys in each context's description, and where a moved context went.",
      },
    },
  },
  args: { onChoose: fn() },
} satisfies Meta<typeof ActivityBarExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("tab", { name: "Explorer" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(canvas.getByRole("tabpanel", { name: "Explorer" })).toBeVisible();
  },
};

export const ChooseWithPointer: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Pages" }));
    await expect(canvas.getByRole("tab", { name: "Pages" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(canvas.getByRole("tabpanel", { name: "Pages" })).toBeVisible();
    await expect(args.onChoose).toHaveBeenCalledWith("pages");
  },
};

/** Tab reaches the current context; arrows, Home and End move focus; Enter or Space chooses. */
export const Keys: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const tab = (name: string) => canvas.getByRole("tab", { name });
    await userEvent.tab();
    await expect(tab("Explorer")).toHaveFocus();
    // Keyboard focus shows the context's name.
    await expect(
      await within(document.body).findByRole("tooltip", { name: "Explorer" }),
    ).toBeInTheDocument();

    await userEvent.keyboard("{ArrowDown}");
    await expect(tab("Pages")).toHaveFocus();
    // Moving focus doesn't choose.
    await expect(tab("Explorer")).toHaveAttribute("aria-selected", "true");
    await expect(args.onChoose).not.toHaveBeenCalled();

    await userEvent.keyboard("{ArrowDown}");
    await expect(tab("Projects")).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    await expect(tab("Pages")).toHaveFocus();
    await userEvent.keyboard("{Home}");
    await expect(tab("Projects")).toHaveFocus();
    await userEvent.keyboard("{End}");
    await expect(tab("Pages")).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    await expect(tab("Pages")).toHaveAttribute("aria-selected", "true");
    await expect(args.onChoose).toHaveBeenLastCalledWith("pages");
    await userEvent.keyboard("{Home}[Space]");
    await expect(tab("Projects")).toHaveAttribute("aria-selected", "true");

    // Only one context is in the tab order.
    await expect(canvas.getAllByRole("tab").filter((button) => button.tabIndex === 0)).toHaveLength(
      1,
    );
  },
};

/** More contexts than fit: the bar scrolls, with a fade at its bottom edge. */
export const MoreThanFit: Story = {
  args: {
    height: 180,
    contexts: [
      ...CONTEXTS,
      { id: "search", label: "Sample one", icon: "ui.search" },
      { id: "settings", label: "Sample two", icon: "ui.settings" },
    ],
  },
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole("tablist", { name: "Contexts" });
    await expect(bar.scrollHeight).toBeGreaterThan(bar.clientHeight);
    await expect(bar.style.maskImage).not.toBe("none");
  },
};

export const Phone: Story = {
  globals: { viewport: { value: "phone" } },
  args: { height: 560 },
};

const onSettings = fn();

/** Settings at the bottom: a plain button outside the contexts' tab list, its own Tab stop. */
export const WithAction: Story = {
  args: {
    actions: [{ id: "settings", label: "Settings", icon: "ui.settings", onClick: onSettings }],
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const settings = canvas.getByRole("button", { name: "Settings" });
    const contexts = canvas.getByRole("tablist", { name: "Contexts" });
    await expect(contexts).not.toContainElement(settings);
    // Below the contexts, at the bar's bottom.
    const last = canvas.getByRole("tab", { name: "Pages" }).getBoundingClientRect();
    const bar = contexts.parentElement!.getBoundingClientRect();
    await expect(settings.getBoundingClientRect().top).toBeGreaterThan(last.bottom);
    await expect(Math.round(bar.bottom - settings.getBoundingClientRect().bottom)).toBeLessThan(12);

    // Tab goes from the current context to Settings; the arrow keys stay among the contexts.
    await userEvent.tab();
    await expect(canvas.getByRole("tab", { name: "Explorer" })).toHaveFocus();
    await userEvent.tab();
    await expect(settings).toHaveFocus();
    await expect(
      await within(document.body).findByRole("tooltip", { name: "Settings" }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await expect(onSettings).toHaveBeenCalledTimes(1);
    await expect(args.onChoose).not.toHaveBeenCalled();
  },
};

/** With an action and more contexts than fit: the contexts scroll, Settings stays in view. */
export const WithActionMoreThanFit: Story = {
  args: {
    height: 180,
    contexts: MoreThanFit.args!.contexts!,
    actions: [{ id: "settings", label: "Settings", icon: "ui.settings", onClick: fn() }],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const contexts = canvas.getByRole("tablist", { name: "Contexts" });
    await expect(contexts.scrollHeight).toBeGreaterThan(contexts.clientHeight);
    const settings = canvas.getByRole("button", { name: "Settings" }).getBoundingClientRect();
    const bar = contexts.parentElement!.getBoundingClientRect();
    await expect(settings.bottom).toBeLessThanOrEqual(bar.bottom);
    await expect(settings.top).toBeGreaterThanOrEqual(contexts.getBoundingClientRect().bottom);
  },
};

export const PhoneWithAction: Story = {
  globals: { viewport: { value: "phone" } },
  args: {
    height: 560,
    actions: [{ id: "settings", label: "Settings", icon: "ui.settings", onClick: fn() }],
  },
  play: async ({ canvasElement }) => {
    const settings = within(canvasElement).getByRole("button", { name: "Settings" });
    // A full tap target, the same as the contexts'.
    await expect(settings.getBoundingClientRect().height).toBe(44);
  },
};

/** The bar's contexts, top to bottom, by name. */
const shownOrder = (canvasElement: HTMLElement) =>
  within(canvasElement)
    .getAllByRole("tab")
    .map((tab) => tab.getAttribute("aria-label"));

/** Presses `from`, holds it still past the hold time, drags it to `to`'s middle and lets go. */
async function holdAndDrag(from: HTMLElement, to: HTMLElement, pointerType: "mouse" | "touch") {
  const start = from.getBoundingClientRect();
  const end = to.getBoundingClientRect();
  const x = start.left + start.width / 2;
  const send = (type: string, target: HTMLElement, y: number) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 7,
        pointerType,
        isPrimary: true,
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: x,
        clientY: y,
      }),
    );
  send("pointerdown", from, start.top + start.height / 2);
  await new Promise((resolve) => setTimeout(resolve, HOLD_MS + 100));
  await waitFor(() => expect(from).toHaveAttribute("data-held"));
  const toY = end.top + end.height / 2;
  for (const step of [0.5, 1]) {
    send(
      "pointermove",
      from,
      start.top + start.height / 2 + (toY - start.top - start.height / 2) * step,
    );
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  send("pointerup", from, toY);
  from.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

/**
 * Holding Pages with a mouse and dragging it above Explorer moves it there. The new order is kept
 * and screen readers hear it, and the hold chooses nothing.
 */
export const MoveByHolding: Story = {
  args: { onReorder: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const tab = (name: string) => canvas.getByRole("tab", { name });
    await holdAndDrag(tab("Pages"), tab("Explorer"), "mouse");
    await expect(args.onReorder).toHaveBeenCalledWith(["projects", "pages", "explorer"]);
    await expect(shownOrder(canvasElement)).toEqual(["Projects", "Pages", "Explorer"]);
    await expect(tab("Pages")).not.toHaveAttribute("data-held");
    await expect(canvas.getByRole("status")).toHaveTextContent("Pages moved to position 2 of 3");
    await expect(args.onChoose).not.toHaveBeenCalled();
    await expect(tab("Explorer")).toHaveAttribute("aria-selected", "true");
  },
};

/** A tap and hold on a touch screen moves a context the same way. */
export const MoveByTouch: Story = {
  globals: { viewport: { value: "phone" } },
  args: { onReorder: fn(), height: 560 },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const tab = (name: string) => canvas.getByRole("tab", { name });
    await holdAndDrag(tab("Projects"), tab("Pages"), "touch");
    await expect(args.onReorder).toHaveBeenCalledWith(["explorer", "pages", "projects"]);
    await expect(shownOrder(canvasElement)).toEqual(["Explorer", "Pages", "Projects"]);
    await expect(args.onChoose).not.toHaveBeenCalled();
  },
};

/** A quick click still chooses, and moves nothing. */
export const ClickChoosesWithoutMoving: Story = {
  args: { onReorder: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Pages" }));
    await expect(args.onChoose).toHaveBeenCalledWith("pages");
    await expect(args.onReorder).not.toHaveBeenCalled();
    await expect(shownOrder(canvasElement)).toEqual(["Projects", "Explorer", "Pages"]);
  },
};

/**
 * When a context is dragged down past the last one and let go below it, off the buttons, the hold
 * still ends there. The moves and the release go to the page itself, as they do once the browser
 * drops the held button's pointer capture.
 */
export const LetGoOffTheButtons: Story = {
  args: { onReorder: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const projects = canvas.getByRole("tab", { name: "Projects" });
    const start = projects.getBoundingClientRect();
    const end = canvas.getByRole("tab", { name: "Pages" }).getBoundingClientRect();
    const send = (type: string, target: EventTarget, y: number) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 9,
          pointerType: "mouse",
          button: type === "pointermove" ? -1 : 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: start.left + 8,
          clientY: y,
        }),
      );
    send("pointerdown", projects, start.top + 8);
    await waitFor(() => expect(projects).toHaveAttribute("data-held"), { timeout: HOLD_MS * 3 });
    for (const y of [end.top, end.bottom + 60]) {
      send("pointermove", document.body, y);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    send("pointerup", document.body, end.bottom + 60);
    await waitFor(() => expect(projects).not.toHaveAttribute("data-held"));
    await expect(args.onReorder).toHaveBeenCalledWith(["explorer", "pages", "projects"]);
    await expect(shownOrder(canvasElement)).toEqual(["Explorer", "Pages", "Projects"]);
  },
};

/**
 * A press that leaves its context and is let go elsewhere before the hold is up is no hold: nothing
 * lifts later, and the next click moves nothing.
 */
export const PressLeftEarlyLiftsNothing: Story = {
  args: { onReorder: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const explorer = canvas.getByRole("tab", { name: "Explorer" });
    const start = explorer.getBoundingClientRect();
    const send = (type: string, target: EventTarget, x: number, y: number) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 10,
          pointerType: "mouse",
          button: type === "pointermove" ? -1 : 0,
          buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0,
          clientX: x,
          clientY: y,
        }),
      );
    const y = start.top + start.height / 2;
    send("pointerdown", explorer, start.right - 3, y);
    send("pointermove", document.body, start.right + 150, y);
    send("pointerup", document.body, start.right + 150, y);
    await new Promise((resolve) => setTimeout(resolve, HOLD_MS + 200));
    await expect(explorer).not.toHaveAttribute("data-held");
    send("pointermove", document.body, start.right + 150, y + 200);
    send("pointerdown", document.body, start.right + 150, y + 200);
    send("pointerup", document.body, start.right + 150, y + 200);
    await expect(args.onReorder).not.toHaveBeenCalled();
    await expect(shownOrder(canvasElement)).toEqual(["Projects", "Explorer", "Pages"]);
  },
};

/** Escape while holding puts the context back. */
export const EscapePutsBack: Story = {
  args: { onReorder: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const pages = canvas.getByRole("tab", { name: "Pages" });
    const start = pages.getBoundingClientRect();
    const send = (type: string, y: number) =>
      pages.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 8,
          pointerType: "mouse",
          button: type === "pointermove" ? -1 : 0,
          buttons: 1,
          clientX: start.left + 8,
          clientY: y,
        }),
      );
    pages.focus();
    send("pointerdown", start.top + 8);
    await waitFor(() => expect(pages).toHaveAttribute("data-held"), { timeout: HOLD_MS * 3 });
    send("pointermove", start.top - 60);
    await userEvent.keyboard("{Escape}");
    await expect(pages).not.toHaveAttribute("data-held");
    await expect(args.onReorder).not.toHaveBeenCalled();
    await expect(shownOrder(canvasElement)).toEqual(["Projects", "Explorer", "Pages"]);
  },
};

/** Alt+Up and Alt+Down move the focused context, which keeps focus; plain arrows still move focus. */
export const MoveWithKeys: Story = {
  args: { onReorder: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const tab = (name: string) => canvas.getByRole("tab", { name });
    await expect(tab("Explorer")).toHaveAccessibleDescription(
      "Press and hold to move, or press Alt+Up or Alt+Down.",
    );
    await expect(tab("Explorer")).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
    await userEvent.tab();
    await userEvent.keyboard("{ArrowDown}");
    await expect(tab("Pages")).toHaveFocus();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await expect(shownOrder(canvasElement)).toEqual(["Projects", "Pages", "Explorer"]);
    await expect(tab("Pages")).toHaveFocus();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await expect(shownOrder(canvasElement)).toEqual(["Pages", "Projects", "Explorer"]);
    await expect(tab("Pages")).toHaveFocus();
    await expect(canvas.getByRole("status")).toHaveTextContent("Pages moved to position 1 of 3");
    // The top stays the top.
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await expect(args.onReorder).toHaveBeenCalledTimes(2);
    await expect(args.onReorder).toHaveBeenLastCalledWith(["pages", "projects", "explorer"]);
    // Moving doesn't choose.
    await expect(args.onChoose).not.toHaveBeenCalled();
    await userEvent.keyboard("{ArrowDown}");
    await expect(tab("Projects")).toHaveFocus();
  },
};

/** Without `onReorder`, a hold does nothing and Alt+arrows only move focus. */
export const FixedOrder: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("tab", { name: "Pages" })).not.toHaveAttribute(
      "aria-keyshortcuts",
    );
    await userEvent.tab();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await expect(shownOrder(canvasElement)).toEqual(["Projects", "Explorer", "Pages"]);
    await expect(canvas.queryByRole("status")).not.toBeInTheDocument();
  },
};

/** On the right panel's right edge: its border faces the panel, and its tooltips open to the left. */
export const Right: Story = {
  args: {
    position: "right",
    contexts: [{ id: "details", label: "Details", icon: "ui.action.details" }],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const details = canvas.getByRole("tab", { name: "Details" });
    const bar = details.closest("[role=tablist]")!.parentElement!;
    await expect(getComputedStyle(bar).borderLeftWidth).toBe("1px");
    await expect(getComputedStyle(bar).borderRightWidth).toBe("0px");
    // Keyboard focus shows its name.
    await userEvent.tab();
    await expect(details).toHaveFocus();
    const tooltip = await within(document.body).findByRole("tooltip", { name: "Details" });
    await waitFor(() =>
      expect(tooltip.getBoundingClientRect().right).toBeLessThanOrEqual(
        details.getBoundingClientRect().left,
      ),
    );
  },
};

/**
 * The tabs a panel holds show under its contexts after a short line, each with its item's own icon
 * and name. Choosing one shows it in place of the context's list, and the arrow keys go on from the
 * contexts to the tabs.
 */
export const RightWithTabs: Story = {
  args: {
    position: "right",
    contexts: [{ id: "details", label: "Details", icon: "ui.action.details" }],
    tabs: [
      { id: "tab-1", label: "Syntax tour", icon: <UiIcon icon="ui.projection.pages" /> },
      { id: "tab-2", label: "Inbox", icon: <UiIcon icon="ui.projection.explorer" /> },
    ],
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const tab = (name: string) => canvas.getByRole("tab", { name });
    await userEvent.click(tab("Syntax tour"));
    await expect(tab("Syntax tour")).toHaveAttribute("aria-selected", "true");
    await expect(tab("Details")).toHaveAttribute("aria-selected", "false");
    await expect(canvas.getByRole("tabpanel", { name: "Syntax tour" })).toBeVisible();
    // The line between the contexts and the tabs.
    await expect(tab("Syntax tour").previousElementSibling).toHaveAttribute("aria-hidden", "true");

    // Tab reaches the tab shown; the arrows go through contexts and tabs alike.
    await userEvent.click(document.body);
    await userEvent.tab();
    await expect(tab("Syntax tour")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(tab("Inbox")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(tab("Details")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(tab("Details")).toHaveAttribute("aria-selected", "true");
    await expect(tab("Syntax tour")).toHaveAttribute("aria-selected", "false");
    await expect(args.onChoose).toHaveBeenLastCalledWith("details");
  },
};
