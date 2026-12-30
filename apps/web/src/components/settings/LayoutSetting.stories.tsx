import type { PanelViewId } from "@nido/core/setting-choices";
import type { SettingsSnapshot } from "@nido/core/settings-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { HOLD_MS } from "@nido/ui";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { LayoutSetting } from "./LayoutSetting";
import { withFetch, withSettings } from "../../../.storybook/settings-state";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

/** Settings snapshot with the given views in each panel. */
function live(left: PanelViewId[], right: PanelViewId[] = ["details"]): SettingsStreamState {
  const snapshot: SettingsSnapshot = {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, "layout.views": { left, right } },
    sources: { ...DEFAULT_SETTING_SOURCES, "layout.views": "file" },
    issues: [],
  };
  return { connection: "live", snapshot, ready: true };
}

const saved = new Response("{}", { status: 200 });
const sentOrder = (left: PanelViewId[], right: PanelViewId[] = ["details"]) => ({
  method: "PATCH",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ set: { "layout.views": { left, right } }, client: "web" }),
});

type PanelName = "Left panel" | "Right panel";

/** View names in display order. */
const shownOrder = (canvasElement: HTMLElement, panel: PanelName = "Left panel") =>
  within(within(canvasElement).getByRole("list", { name: panel }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);

/** The row that shows `name`. */
const row = (canvasElement: HTMLElement, name: string) => {
  const item = within(canvasElement)
    .getAllByRole("listitem")
    .find((each) => each.textContent === name);
  if (!item) throw new Error(`No row for ${name}`);
  return item;
};

/**
 * Presses `from` at `on` (the row itself by default), holds still past the hold time, then drags to
 * the middle of `to` and lets go.
 */
async function holdAndDrag(
  from: HTMLElement,
  to: HTMLElement,
  pointerType: "mouse" | "touch",
  on: HTMLElement = from,
) {
  const start = on.getBoundingClientRect();
  const end = to.getBoundingClientRect();
  const x = start.left + start.width / 2;
  const fromY = start.top + start.height / 2;
  const toY = end.top + end.height / 2;
  const send = (type: string, target: EventTarget, y: number) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 11,
        pointerType,
        isPrimary: true,
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: x,
        clientY: y,
      }),
    );
  send("pointerdown", on, fromY);
  await waitFor(() => expect(from).toHaveAttribute("data-held"), { timeout: HOLD_MS * 3 });
  for (const step of [0.5, 1]) {
    send("pointermove", document.body, fromY + (toY - fromY) * step);
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  send("pointerup", document.body, toY);
  on.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

const meta = {
  title: "Settings/LayoutSetting",
  tags: ["autodocs"],
  component: LayoutSetting,
  render: () => (
    <div className="max-w-2xl">
      <LayoutSetting />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        component:
          "Under Appearance → Layout, View order lists each panel’s views from top to bottom. Use Move up, Move down, Alt+Up, Alt+Down, or hold a row for 500ms and drag it. Escape cancels a drag. Details stays last. Each move saves both lists, keeps focus on the row, and announces the new position. Restore defaults puts Explorer, Pages, Projects, and Chats on the left and Details on the right.",
      },
    },
  },
} satisfies Meta<typeof LayoutSetting>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [withSettings(live(["explorer", "pages", "projects", "chats"]))],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("group", { name: "View order" })).toBeVisible();
    await expect(shownOrder(canvasElement)).toEqual(["Explorer", "Pages", "Projects", "Chats"]);
    await expect(canvas.getByRole("button", { name: "Move Explorer up" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Move Chats down" })).toBeDisabled();
    await expect(shownOrder(canvasElement, "Right panel")).toEqual(["Details"]);
    await expect(canvas.getByRole("button", { name: "Move Details up" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Move Details down" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Restore defaults" })).toBeDisabled();
    // Move up and Move down show only their arrow; Restore defaults its icon and its name.
    for (const name of ["Move Pages up", "Move Pages down"]) {
      const button = canvas.getByRole("button", { name });
      await expect(button.querySelector("svg[aria-hidden='true']")).not.toBeNull();
      await expect(button).toHaveTextContent("");
      await expect(button).toHaveAttribute("aria-keyshortcuts");
      await expect(button).toHaveAccessibleDescription(
        "Press and hold a row to move it, or press Alt+Up or Alt+Down.",
      );
    }
    const restore = canvas.getByRole("button", { name: "Restore defaults" });
    await expect(restore.querySelector("svg[aria-hidden='true']")).not.toBeNull();
    await expect(restore).toHaveTextContent("Restore defaults");
  },
};

/** Keyboard focus on an icon button shows its name and its keys in a tooltip. */
export const MoveButtonTooltip: Story = {
  decorators: [withSettings(live(["explorer", "pages", "projects", "chats"]))],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "Move Explorer down" })).toHaveFocus();
    await expect(
      await within(document.body).findByRole("tooltip", { name: /^Move down/ }),
    ).toBeInTheDocument();
  },
};

/** Move up puts Pages above Explorer, and the new order is saved. */
export const MovePagesAboveExplorer: Story = {
  decorators: [withSettings(live(["explorer", "pages", "projects", "chats"]))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Move Pages up" }));
    await expect(globalThis.fetch).toHaveBeenCalledWith(
      "/v1/settings",
      sentOrder(["pages", "explorer", "projects", "chats"]),
    );
    await expect(shownOrder(canvasElement)).toEqual(["Pages", "Explorer", "Projects", "Chats"]);
    // Pages is first now, so its Move up is off and focus goes to its Move down.
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Move Pages down" })).toHaveFocus(),
    );
    await expect(canvas.getByRole("status")).toHaveTextContent("Pages moved to position 1 of 4");
  },
};

/** With the keyboard: the moved context's button keeps focus, so Enter moves it again. */
export const MoveWithKeys: Story = {
  decorators: [withSettings(live(["explorer", "pages", "projects", "chats"]))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    canvas.getByRole("button", { name: "Move Explorer down" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(shownOrder(canvasElement)).toEqual(["Pages", "Explorer", "Projects", "Chats"]);
    await expect(canvas.getByRole("button", { name: "Move Explorer down" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(shownOrder(canvasElement)).toEqual(["Pages", "Projects", "Explorer", "Chats"]);
    await expect(canvas.getByRole("button", { name: "Move Explorer down" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(shownOrder(canvasElement)).toEqual(["Pages", "Projects", "Chats", "Explorer"]);
    await expect(globalThis.fetch).toHaveBeenLastCalledWith(
      "/v1/settings",
      sentOrder(["pages", "projects", "chats", "explorer"]),
    );
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Move Explorer up" })).toHaveFocus(),
    );
  },
};

/**
 * With a mouse: hold the Pages row, drag it above Explorer and let go. The order is saved and
 * screen readers hear it.
 */
export const MoveByHolding: Story = {
  decorators: [withSettings(live(["explorer", "pages", "projects", "chats"]))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await holdAndDrag(row(canvasElement, "Pages"), row(canvasElement, "Explorer"), "mouse");
    await expect(globalThis.fetch).toHaveBeenCalledWith(
      "/v1/settings",
      sentOrder(["pages", "explorer", "projects", "chats"]),
    );
    await expect(shownOrder(canvasElement)).toEqual(["Pages", "Explorer", "Projects", "Chats"]);
    await expect(row(canvasElement, "Pages")).not.toHaveAttribute("data-held");
    await expect(canvas.getByRole("status")).toHaveTextContent("Pages moved to position 1 of 4");
  },
};

/** A tap and hold on a touch screen moves a row the same way, here down past the others. */
export const MoveByTouch: Story = {
  globals: { viewport: { value: "phone" } },
  decorators: [withSettings(live(["explorer", "pages", "projects", "chats"]))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    await holdAndDrag(row(canvasElement, "Explorer"), row(canvasElement, "Projects"), "touch");
    await expect(globalThis.fetch).toHaveBeenCalledWith(
      "/v1/settings",
      sentOrder(["pages", "projects", "explorer", "chats"]),
    );
    await expect(shownOrder(canvasElement)).toEqual(["Pages", "Projects", "Explorer", "Chats"]);
  },
};

/**
 * In a list too narrow for a name and its buttons, as in the Settings window on a phone, the
 * buttons go below the name, which stays whole. A held row still lands where it's dropped.
 */
export const NarrowList: Story = {
  decorators: [
    (Story) => (
      <div style={{ width: 120 }}>
        <Story />
      </div>
    ),
    withSettings(live(["explorer", "pages", "projects", "chats"])),
  ],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const name of ["Explorer", "Pages", "Projects", "Chats"]) {
      const label = within(row(canvasElement, name)).getByText(name);
      await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
      const button = canvas.getByRole("button", { name: `Move ${name} down` });
      await expect(button.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        label.getBoundingClientRect().bottom,
      );
    }
    await holdAndDrag(row(canvasElement, "Explorer"), row(canvasElement, "Projects"), "touch");
    await expect(globalThis.fetch).toHaveBeenCalledWith(
      "/v1/settings",
      sentOrder(["pages", "projects", "explorer", "chats"]),
    );
    await expect(shownOrder(canvasElement)).toEqual(["Pages", "Projects", "Explorer", "Chats"]);
  },
};

/**
 * When only some names fit beside their buttons, the rows differ in height. A held row stays under
 * the pointer as it passes a taller one.
 */
export const HeldRowStaysUnderPointer: Story = {
  decorators: [
    (Story) => (
      <div style={{ width: 170 }}>
        <Story />
      </div>
    ),
    withSettings(live(["explorer", "pages", "projects", "chats"])),
  ],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const pages = row(canvasElement, "Pages");
    const projects = row(canvasElement, "Projects");
    const start = pages.getBoundingClientRect();
    const end = projects.getBoundingClientRect();
    await expect(start.height).toBeLessThan(end.height);
    const x = start.left + start.width / 2;
    const fromY = start.top + start.height / 2;
    const send = (type: string, target: EventTarget, y: number) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 12,
          pointerType: "touch",
          isPrimary: true,
          button: type === "pointermove" ? -1 : 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: x,
          clientY: y,
        }),
      );
    send("pointerdown", pages, fromY);
    await waitFor(() => expect(pages).toHaveAttribute("data-held"), { timeout: HOLD_MS * 3 });
    // Past the middle of Projects, so Pages is drawn last, under the pointer.
    const toY = end.top + end.height / 2 + 4;
    send("pointermove", document.body, toY);
    await waitFor(() =>
      expect(shownOrder(canvasElement)).toEqual(["Explorer", "Projects", "Pages", "Chats"]),
    );
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const drawn = row(canvasElement, "Pages").getBoundingClientRect().top;
    await expect(Math.abs(drawn - (start.top + (toY - fromY)))).toBeLessThanOrEqual(1);
    send("pointerup", document.body, toY);
    await expect(globalThis.fetch).toHaveBeenCalledWith(
      "/v1/settings",
      sentOrder(["explorer", "projects", "pages", "chats"]),
    );
  },
};

/** A hold that starts on a Move button moves the row by the drag only; its click does nothing. */
export const HoldOnMoveButton: Story = {
  decorators: [withSettings(live(["explorer", "pages", "projects", "chats"]))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const pages = row(canvasElement, "Pages");
    await holdAndDrag(
      pages,
      pages,
      "mouse",
      canvas.getByRole("button", { name: "Move Pages down" }),
    );
    await expect(globalThis.fetch).not.toHaveBeenCalled();
    await expect(shownOrder(canvasElement)).toEqual(["Explorer", "Pages", "Projects", "Chats"]);
  },
};

/**
 * Escape while holding puts the row back, and goes no further: in the Settings window, it would
 * close the window.
 */
export const EscapePutsBack: Story = {
  decorators: [withSettings(live(["explorer", "pages", "projects", "chats"]))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const pages = row(canvasElement, "Pages");
    const start = pages.getBoundingClientRect();
    const send = (type: string, y: number) =>
      pages.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 12,
          pointerType: "mouse",
          button: type === "pointermove" ? -1 : 0,
          buttons: 1,
          clientX: start.left + 8,
          clientY: y,
        }),
      );
    const reached: string[] = [];
    const listen = (event: KeyboardEvent) => reached.push(event.key);
    // Radix closes a dialog from the document, before the event reaches anything inside it.
    document.addEventListener("keydown", listen, true);
    try {
      send("pointerdown", start.top + 8);
      await waitFor(() => expect(pages).toHaveAttribute("data-held"), { timeout: HOLD_MS * 3 });
      send("pointermove", start.top - 60);
      await userEvent.keyboard("{Escape}");
      await expect(pages).not.toHaveAttribute("data-held");
      await expect(reached).not.toContain("Escape");
    } finally {
      document.removeEventListener("keydown", listen, true);
    }
    await expect(globalThis.fetch).not.toHaveBeenCalled();
    await expect(shownOrder(canvasElement)).toEqual(["Explorer", "Pages", "Projects", "Chats"]);
  },
};

/** Alt+Up and Alt+Down on a row's button move the row, and that button keeps focus. */
export const MoveWithAltArrows: Story = {
  decorators: [withSettings(live(["explorer", "pages", "projects", "chats"]))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Move Chats down" })).toBeDisabled();
    canvas.getByRole("button", { name: "Move Projects up" }).focus();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await expect(shownOrder(canvasElement)).toEqual(["Explorer", "Projects", "Pages", "Chats"]);
    await expect(canvas.getByRole("button", { name: "Move Projects up" })).toHaveFocus();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await expect(shownOrder(canvasElement)).toEqual(["Projects", "Explorer", "Pages", "Chats"]);
    // Its Move up is off at the top, so focus goes to its Move down.
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Move Projects down" })).toHaveFocus(),
    );
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await expect(shownOrder(canvasElement)).toEqual(["Explorer", "Projects", "Pages", "Chats"]);
    await expect(canvas.getByRole("button", { name: "Move Projects down" })).toHaveFocus();
    await expect(globalThis.fetch).toHaveBeenLastCalledWith(
      "/v1/settings",
      sentOrder(["explorer", "projects", "pages", "chats"]),
    );
    await expect(canvas.getByRole("status")).toHaveTextContent("Projects moved to position 2 of 4");
  },
};

/** A saved order: Restore defaults sends Explorer, Pages, Projects, then Chats. */
export const RestoreDefaults: Story = {
  decorators: [withSettings(live(["projects", "pages", "explorer", "chats"]))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(shownOrder(canvasElement)).toEqual(["Projects", "Pages", "Explorer", "Chats"]);
    await userEvent.click(canvas.getByRole("button", { name: "Restore defaults" }));
    await expect(globalThis.fetch).toHaveBeenCalledWith(
      "/v1/settings",
      sentOrder(["explorer", "pages", "projects", "chats"]),
    );
    await expect(shownOrder(canvasElement)).toEqual(["Explorer", "Pages", "Projects", "Chats"]);
  },
};

/** Reorder the right panel without moving Details or changing the left panel. */
export const MoveInRightPanel: Story = {
  decorators: [withSettings(live(["projects", "chats"], ["explorer", "pages", "details"]))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Move Pages down" })).toBeDisabled();
    await userEvent.click(canvas.getByRole("button", { name: "Move Explorer down" }));
    await expect(globalThis.fetch).toHaveBeenCalledWith(
      "/v1/settings",
      sentOrder(["projects", "chats"], ["pages", "explorer", "details"]),
    );
    await expect(shownOrder(canvasElement, "Right panel")).toEqual([
      "Pages",
      "Explorer",
      "Details",
    ]);
    await expect(shownOrder(canvasElement)).toEqual(["Projects", "Chats"]);
    await expect(canvas.getByRole("status")).toHaveTextContent("Explorer moved to position 2 of 2");
  },
};

/** Restore defaults returns Details to the empty right panel. */
export const EmptyRightPanel: Story = {
  decorators: [withSettings(live(["explorer", "pages", "projects", "chats", "details"], []))],
  beforeEach: withFetch(async () => saved.clone()),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("This panel is empty")).toBeVisible();
    await expect(canvas.queryByRole("list", { name: "Right panel" })).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Restore defaults" }));
    await expect(shownOrder(canvasElement, "Right panel")).toEqual(["Details"]);
  },
};

/** Views missing from the saved layout appear after the saved list views. */
export const LeftOutViewsShowLast: Story = {
  decorators: [withSettings(live(["pages"]))],
  play: async ({ canvasElement }) => {
    await expect(shownOrder(canvasElement)).toEqual(["Pages", "Explorer", "Projects", "Chats"]);
  },
};

/** Still connecting: the list's shape waits for the first snapshot. */
export const Connecting: Story = {
  decorators: [withSettings({ connection: "connecting", snapshot: null, ready: false })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("list")).not.toBeInTheDocument();
    await expect(canvas.getByText("Left panel")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Restore defaults" })).toBeDisabled();
  },
};

/** The API went away: the last order shows, with every button off and the reason described. */
export const Offline: Story = {
  decorators: [
    withSettings({ ...live(["pages", "explorer", "projects", "chats"]), connection: "offline" }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(shownOrder(canvasElement)).toEqual(["Pages", "Explorer", "Projects", "Chats"]);
    await expect(canvas.getByRole("button", { name: "Move Explorer up" })).toBeDisabled();
    await expect(canvas.getByRole("group", { name: "View order" })).toHaveAccessibleDescription(
      expect.stringContaining("Unable to connect to the server."),
    );
  },
};

/** The save request fails: the reason shows under the row, and the saved order comes back. */
export const SaveFails: Story = {
  decorators: [withSettings(live(["explorer", "pages", "projects", "chats"]))],
  beforeEach: withFetch(async () => {
    throw new TypeError("Failed to fetch");
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Move Pages up" }));
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(
        "Unable to connect to the server. Your change may not have been saved.",
      ),
    );
    await expect(shownOrder(canvasElement)).toEqual(["Explorer", "Pages", "Projects", "Chats"]);
    await expect(canvas.getByRole("group", { name: "View order" })).toHaveAccessibleDescription(
      expect.stringContaining("Unable to connect to the server."),
    );
  },
};
