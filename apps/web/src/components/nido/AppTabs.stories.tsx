import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { inAppWindow } from "../../../.storybook/app-window";
import { withWorkspace } from "../../../.storybook/story-router";
import { SettingsContext } from "@/settings/settings-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { AppTabs } from "./AppTabs";
import {
  canReopen,
  nextReopen,
  rememberClosed,
  restoreTabs,
  type ClosedEntry,
} from "./closed-tabs";
import { isMacPlatform } from "./use-show-hidden";
import { markUsed, tabAfterClose } from "./use-workspace-tabs";
import { FIXED_TAB_KEYS, type WorkspaceTab } from "./workspace-context";

// `usedAt` is when each tab was last current: samples is the one used last before Personal.
const workspaceTabs: WorkspaceTab[] = [
  { id: "t1", key: "top", label: "Personal", kind: "container", path: ".", href: "/", usedAt: 5 },
  {
    id: "t2",
    key: "general",
    label: "general-project",
    kind: "page",
    path: "projects/general-project",
    href: "/",
    usedAt: 2,
  },
  {
    id: "t3",
    key: FIXED_TAB_KEYS.projects,
    label: "Projects",
    kind: "project",
    path: null,
    href: "/",
    usedAt: 3,
  },
  {
    id: "t4",
    key: "samples",
    label: "samples",
    kind: "container",
    path: "resources/samples",
    href: "/",
    usedAt: 4,
  },
];

/**
 * The tabs as the shell keeps them: a tab shown is used now, and closing the shown tab shows the
 * menu's tab when it stays open, else the one used last. Each close is remembered, and a reopen
 * brings back the newest one's tabs at their old places, showing the one that was current.
 */
function StatefulTabs({
  long = false,
  narrow = false,
  showFromOutside = false,
}: {
  long?: boolean;
  narrow?: boolean;
  /** Buttons outside the row that show a tab, as opening an item from the Explorer does. */
  showFromOutside?: boolean;
}) {
  const [tabs, setTabs] = useState(() =>
    long
      ? [
          ...workspaceTabs,
          {
            id: "t5",
            key: "long",
            label: "A very long workspace tab label that should truncate",
            kind: "page" as const,
            path: "long",
            href: "/",
          },
        ]
      : workspaceTabs,
  );
  const [activeTab, setActiveTab] = useState(tabs[0]?.key ?? null);
  const [closed, setClosed] = useState<ClosedEntry[]>([]);
  const showTab = (tab: WorkspaceTab) => {
    setActiveTab(tab.key);
    setTabs((open) => markUsed(open, tab.key, Date.now()));
  };
  const closeTabs = (closing: WorkspaceTab[], then?: WorkspaceTab | null) => {
    const keys = new Set(closing.map((tab) => tab.key));
    const rest = tabs.filter((open) => !keys.has(open.key));
    setTabs(rest);
    const entry: ClosedEntry = {
      tabs: tabs.flatMap((tab, place) => (keys.has(tab.key) ? [{ ...tab, place }] : [])),
      current: activeTab !== null && keys.has(activeTab) ? activeTab : null,
      closedAt: Date.now(),
    };
    setClosed((remembered) => rememberClosed(remembered, entry));
    if (activeTab === null || !keys.has(activeTab)) return { next: null };
    const next = rest.find((open) => open.key === then?.key) ?? tabAfterClose(rest);
    if (next) showTab(next);
    else setActiveTab(null);
    return { next };
  };
  const reopenTabs = () => {
    const next = nextReopen(closed, tabs);
    if (!next) return null;
    const restored = restoreTabs(tabs, next.entry, Infinity, Date.now());
    setTabs(restored.tabs);
    setClosed(next.rest);
    setActiveTab(restored.show.key);
    return restored.show;
  };

  const row = (
    <div
      className={`border-divider bg-chrome flex h-10 border-b ${narrow ? "w-[320px]" : "w-[680px]"}`}
    >
      <AppTabs
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={showTab}
        onTabsClose={closeTabs}
        canReopen={canReopen(closed, tabs)}
        onTabsReopen={reopenTabs}
        panelId="storybook-tab-panel"
      />
    </div>
  );
  if (!showFromOutside) return row;
  return (
    <div className="flex flex-col gap-2">
      {row}
      <div className="flex gap-2">
        {tabs.map((tab) => (
          <button key={tab.key} type="button" onClick={() => showTab(tab)}>
            Show {tab.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const meta = {
  title: "Nido/AppTabs",
  tags: ["autodocs"],
  component: AppTabs,
  decorators: [
    (Story) => (
      <>
        <Story />
        <div id="storybook-tab-panel" role="tabpanel" aria-label="Tab content" />
      </>
    ),
    withWorkspace,
  ],
  parameters: {
    layout: "centered",
    // The close buttons sit beside the tabs inside the tab list, so axe must accept them there.
    a11y: { test: "error" },
    docs: {
      description: {
        component:
          "Opened-content tabs use the Hybrid Soft full-pill tab radius, with selected tabs floating within the chrome instead of joining the page seam. Each tab returns to the address it was opened at. The Nest's top folder shows the Nest's icon, as the Nest picker does, not a folder icon for its name, and keeps it an outline when selected. Uses roving tabindex and Left/Right/Home/End keyboard selection. Every tab has a close button, and closes on a middle-click or Delete while it has focus (also ⌫ on a Mac), the only tab too; the shell then shows the empty panel. A tab list may hold only tabs, so the close button is for pointers only: hidden from screen readers and out of the tab order. Closing the shown tab shows the tab used last (`usedAt`) and gives it focus; closing another changes nothing else. Each tab's menu, from a right-click, a long press on touch screens, or the Menu key, Shift+F10 or (on a Mac) Control+Return while the tab has focus, opens under it from the keyboard and closes that tab, the other tabs, the tabs to its right, or all tabs; the row has no button for it. When the shown tab closes, the menu's tab shows if it stays open, and the tab that's current then gets focus. With `onTabMove`, the menu then has Move to…, in a group of its own, listing Left panel, Main panel, and Right panel with a check on the tab's panel; phones leave it out. The menu ends with Reopen closed tab, disabled while nothing closed can come back. It brings back the tabs closed last at their old places, a group closed together all at once, and shows the one that was current, else the one used last, with focus on its tab. The shown tab's close button and Close tab, in the menu of the tab shown, name the shortcut that closes it, and Reopen closed tab names its own; screen readers get them from `aria-keyshortcuts`. In an app window they name its keys, Ctrl+W and Ctrl+Shift+T (⌘ on a Mac).",
      },
    },
  },
  args: {
    tabs: workspaceTabs,
    activeTab: "general",
    onTabChange: fn(),
    onTabsClose: fn(() => ({ next: null })),
    canReopen: false,
    onTabsReopen: fn(() => null),
    panelId: "storybook-tab-panel",
  },
} satisfies Meta<typeof AppTabs>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The tab's close button: the button after it, hidden from screen readers. */
const closeButtons = (canvasElement: HTMLElement) => [
  ...canvasElement.querySelectorAll<HTMLElement>('[role="tab"] + button'),
];
const closeButton = (canvasElement: HTMLElement, name: string) =>
  within(canvasElement).getByRole("tab", { name }).nextElementSibling as HTMLElement;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const selected = within(canvasElement).getByRole("tab", { name: "general-project" });
    // A button's corners: a pill at the tab's height.
    await expect(getComputedStyle(selected).borderRadius).toBe("26px");
    await expect(selected).toHaveAttribute("aria-selected", "true");
    // Every tab has a close button, big enough to hit with a mouse.
    const buttons = closeButtons(canvasElement);
    await expect(buttons).toHaveLength(workspaceTabs.length);
    await expect(buttons[0]).toHaveAttribute("aria-hidden", "true");
    const box = buttons[0]!.getBoundingClientRect();
    await expect(box.width).toBeGreaterThanOrEqual(24);
    await expect(box.height).toBeGreaterThanOrEqual(24);
    // A tab's menu comes from the tab itself: the row has no button for it.
    await expect(within(canvasElement).queryByRole("button", { name: "Tab actions" })).toBeNull();
  },
};

/** `editor.tabCloseButtons` at `current-and-hover`, as set in settings.json. */
const withCloseButtonsOnHover: NonNullable<Story["decorators"]> = (Story) => (
  <SettingsContext.Provider
    value={{
      connection: "live",
      ready: true,
      snapshot: {
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: { ...DEFAULT_SETTING_VALUES, "editor.tabCloseButtons": "current-and-hover" },
        sources: { ...DEFAULT_SETTING_SOURCES, "editor.tabCloseButtons": "file" },
        issues: [],
      },
    }}
  >
    <Story />
  </SettingsContext.Provider>
);

const visibility = (element: HTMLElement) => getComputedStyle(element).visibility;

/**
 * Close buttons on tabs set to Current tab and hover: only the tab shown keeps its close button in
 * view. Another tab shows it while the pointer is over the tab, or while the tab has keyboard
 * focus. Hidden buttons keep their place, so the row doesn't move. On a screen with no hover they
 * give their place to the label, and the tab's menu closes the tab.
 */
export const CloseButtonsOnHover: Story = {
  decorators: [withCloseButtonsOnHover],
  play: async ({ canvasElement }) => {
    await expect(visibility(closeButton(canvasElement, "general-project"))).toBe("visible");
    for (const name of ["Personal", "Projects", "samples"]) {
      await expect(visibility(closeButton(canvasElement, name))).toBe("hidden");
    }
    // Hidden, not removed: each still takes its place beside its tab.
    await expect(closeButton(canvasElement, "samples").getBoundingClientRect().width).toBe(
      closeButton(canvasElement, "general-project").getBoundingClientRect().width,
    );
  },
};

/** With no tab shown, the first tab takes keyboard focus, and shows its close button while it has it. */
export const CloseButtonOnKeyboardFocus: Story = {
  decorators: [withCloseButtonsOnHover],
  args: { activeTab: null },
  play: async ({ canvasElement }) => {
    await expect(visibility(closeButton(canvasElement, "Personal"))).toBe("hidden");
    await userEvent.tab();
    await expect(within(canvasElement).getByRole("tab", { name: "Personal" })).toHaveFocus();
    await waitFor(() => expect(visibility(closeButton(canvasElement, "Personal"))).toBe("visible"));
    for (const name of ["general-project", "Projects", "samples"]) {
      await expect(visibility(closeButton(canvasElement, name))).toBe("hidden");
    }
  },
};

export const SingleTab: Story = {
  args: { tabs: workspaceTabs.slice(0, 1), activeTab: "top" },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    // The only tab closes too.
    await expect(closeButtons(canvasElement)).toHaveLength(1);
    canvas.getByRole("tab", { name: "Personal" }).focus();
    await userEvent.keyboard("{Delete}");
    await expect(args.onTabsClose).toHaveBeenCalledWith([workspaceTabs[0]]);
  },
};

export const SelectedProject: Story = {
  args: { activeTab: FIXED_TAB_KEYS.projects },
  play: async ({ canvasElement }) => {
    const projects = within(canvasElement).getByRole("tab", { name: "Projects" });
    await expect(projects).toHaveAttribute("aria-selected", "true");
  },
};

export const SelectedNestTop: Story = {
  args: { activeTab: "top" },
  play: async ({ canvasElement }) => {
    const top = within(canvasElement).getByRole("tab", { name: "Personal" });
    await expect(top.querySelector("img")).toBeNull();
    await expect(top.querySelector("svg")).toBeVisible();
    // The Nest's icon stays an outline when its tab is selected.
    await expect(top.querySelector("svg")?.getAttribute("class")).toMatch(/-linear/);
  },
};

export const NarrowViewport: Story = {
  render: () => <StatefulTabs narrow />,
  parameters: {
    docs: {
      description: {
        story:
          "Use Storybook's Phone viewport to inspect overflow; the production shell's full responsive behavior is not finalized.",
      },
    },
  },
};

/** The tab shown, whose menu acts on the tab the keys close. */
const shownTab = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole("tab", { selected: true });

/** Whether `tab` shows whole inside the tab row. */
function shownWhole(canvasElement: HTMLElement, name: string) {
  const canvas = within(canvasElement);
  const list = canvas.getByRole("tablist", { name: "Open tabs" }).getBoundingClientRect();
  const tab = canvas.getByRole("tab", { name }).parentElement?.getBoundingClientRect();
  expect(tab).toBeDefined();
  expect(tab!.left).toBeGreaterThanOrEqual(list.left - 0.5);
  expect(tab!.right).toBeLessThanOrEqual(list.right + 0.5);
}

/**
 * Too many tabs for the row: it scrolls sideways, and the tab shown is always scrolled whole into
 * view, never cut at the row's edge or out of sight, also when the row gets narrower. A row
 * narrower than the tab, as in a narrow side panel, shows it from its start, so its name reads.
 */
export const NarrowKeepsShownTabInView: Story = {
  render: () => <StatefulTabs narrow showFromOutside />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Shown from outside the row, so focus doesn't scroll it there.
    await userEvent.click(canvas.getByRole("button", { name: "Show samples" }));
    await waitFor(() => shownWhole(canvasElement, "samples"));
    await userEvent.click(canvas.getByRole("button", { name: "Show Personal" }));
    await waitFor(() => shownWhole(canvasElement, "Personal"));
    await userEvent.click(canvas.getByRole("button", { name: "Show samples" }));
    await waitFor(() => shownWhole(canvasElement, "samples"));
    // The row gets narrower, as on a phone turned upright.
    const row = canvas.getByRole("tablist", { name: "Open tabs" }).parentElement;
    row?.style.setProperty("width", "240px");
    await waitFor(() => shownWhole(canvasElement, "samples"));
    row?.style.setProperty("width", "100px");
    // Reached from either side.
    for (const name of ["Personal", "samples", "Personal"]) {
      await userEvent.click(canvas.getByRole("button", { name: `Show ${name}` }));
      await waitFor(() => {
        const list = canvas.getByRole("tablist", { name: "Open tabs" }).getBoundingClientRect();
        const tab = canvas.getByRole("tab", { name }).parentElement!.getBoundingClientRect();
        expect(tab.width).toBeGreaterThan(list.width);
        // A tab wider than the row starts just after its left curve, which takes up to 7 px.
        expect(tab.left - list.left).toBeGreaterThanOrEqual(0);
        expect(tab.left - list.left).toBeLessThan(8);
      });
    }
  },
};

export const LongLabel: Story = {
  render: () => <StatefulTabs long />,
};

export const InteractiveKeyboardNavigation: Story = {
  render: () => <StatefulTabs />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const first = canvas.getByRole("tab", { name: "general-project" });
    first.focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(canvas.getByRole("tab", { name: "Projects" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  },
};

export const InteractiveClose: Story = {
  render: () => <StatefulTabs />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const tabNames = () => canvas.getAllByRole("tab").map((tab) => tab.textContent);

    // Closing the shown tab shows the tab used last, not its neighbor, and gives it focus.
    await userEvent.click(closeButton(canvasElement, "Personal"));
    await expect(tabNames()).toEqual(["general-project", "Projects", "samples"]);
    const samples = canvas.getByRole("tab", { name: "samples" });
    await expect(samples).toHaveAttribute("aria-selected", "true");
    await expect(samples).toHaveFocus();

    // A middle-click closes a tab that isn't shown, and nothing else changes.
    await userEvent.pointer({
      keys: "[MouseMiddle]",
      target: canvas.getByRole("tab", { name: "Projects" }),
    });
    await expect(tabNames()).toEqual(["general-project", "samples"]);
    await expect(samples).toHaveAttribute("aria-selected", "true");

    // Delete closes the focused tab, the last one too.
    samples.focus();
    await userEvent.keyboard("{Delete}");
    await expect(tabNames()).toEqual(["general-project"]);
    const general = canvas.getByRole("tab", { name: "general-project" });
    await waitFor(() => expect(general).toHaveFocus());
    await expect(closeButtons(canvasElement)).toHaveLength(1);
    await userEvent.keyboard("{Delete}");
    await expect(canvas.queryAllByRole("tab")).toHaveLength(0);
  },
};

/** The one open menu named `name`, leaving out one still closing after a pick. */
const openMenu = (name: string, timeout = 1000) =>
  waitFor(
    () => {
      const [menu, ...more] = within(document.body)
        .getAllByRole("menu", { name })
        .filter((element) => !element.hasAttribute("data-closed"));
      if (!menu || more.length > 0) throw new Error(`Expected one open menu named ${name}.`);
      return menu;
    },
    { timeout },
  );

/** The item `name` in the open menu, leaving out a menu still closing after a pick. */
const menuItem = (name: string) =>
  waitFor(() => {
    const [item, ...more] = within(document.body)
      .getAllByRole("menuitem", { name })
      .filter((element) => !element.closest("[data-closed]"));
    if (!item || more.length > 0) throw new Error(`Expected one open menu item named ${name}.`);
    return item;
  });

export const InteractiveMenus: Story = {
  render: () => <StatefulTabs />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(document.body);
    const tabNames = () => canvas.getAllByRole("tab").map((tab) => tab.textContent);
    const tab = (name: string) => canvas.getByRole("tab", { name });

    // A tab's right-click menu, named after it. Personal stays shown while the tab to the right of
    // Projects closes.
    const personal = tab("Personal");
    await userEvent.pointer({ keys: "[MouseRight]", target: tab("Projects") });
    const menu = await openMenu("Actions for Projects tab");
    await waitFor(() => expect(menu).toBeVisible());

    // With it open, the page still takes presses: a right-click where another tab is opens that
    // tab's menu instead, and Escape gives focus to that tab. (Base UI hides the page from screen
    // readers meanwhile, so the tab is the one found before.)
    const box = personal.getBoundingClientRect();
    const under = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    await expect(under !== null && personal.contains(under)).toBe(true);
    await userEvent.pointer({ keys: "[MouseRight]", target: under ?? personal });
    const other = await openMenu("Actions for Personal tab");
    await waitFor(() => expect(other).toBeVisible());
    await waitFor(() => expect(page.getAllByRole("menu")).toHaveLength(1));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(page.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(personal).toHaveFocus());

    await userEvent.pointer({ keys: "[MouseRight]", target: tab("Projects") });
    const again = await openMenu("Actions for Projects tab");
    await waitFor(() => expect(again).toBeVisible());
    await userEvent.click(await menuItem("Close tabs to the right"));
    await expect(tabNames()).toEqual(["Personal", "general-project", "Projects"]);
    await expect(tab("Personal")).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(tab("Personal")).toHaveFocus());

    // With no tab to its right, that item is disabled. Closing the others shows the menu's tab.
    await userEvent.pointer({ keys: "[MouseRight]", target: tab("Projects") });
    await expect(await menuItem("Close tabs to the right")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.click(await menuItem("Close other tabs"));
    await expect(tabNames()).toEqual(["Projects"]);
    await expect(tab("Projects")).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(tab("Projects")).toHaveFocus());

    // A long press opens the menu on touch screens.
    tab("Projects").dispatchEvent(
      new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }),
    );
    const pressed = await openMenu("Actions for Projects tab", 2000);
    await waitFor(() => expect(pressed).toBeVisible());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(page.queryByRole("menu")).toBeNull());

    // The last tab's menu closes it with the rest.
    await userEvent.pointer({ keys: "[MouseRight]", target: tab("Projects") });
    await expect(await menuItem("Close other tabs")).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(await menuItem("Close all tabs"));
    await expect(canvas.queryAllByRole("tab")).toHaveLength(0);
    await waitFor(() => expect(page.queryByRole("menu")).toBeNull());
  },
};

/**
 * With `onTabMove`, a tab's menu has "Move to…" after the close items, listing the panels in their
 * order on screen, with a check on the tab's own; without it, as on a phone, they don't.
 */
/** Answers as a Mac does, for the story; its cleanup puts the browser's own answers back. */
function onAMac() {
  const proto = Navigator.prototype;
  const platform = Object.getOwnPropertyDescriptor(proto, "platform");
  const data = Object.getOwnPropertyDescriptor(proto, "userAgentData");
  Object.defineProperty(proto, "platform", { configurable: true, get: () => "MacIntel" });
  if (data) Object.defineProperty(proto, "userAgentData", { configurable: true, get: () => null });
  return () => {
    if (platform) Object.defineProperty(proto, "platform", platform);
    if (data) Object.defineProperty(proto, "userAgentData", data);
  };
}

/** Presses `keys` on the shown tab, and checks its menu opens under it, then closes it. */
async function opensMenuUnderTab(canvasElement: HTMLElement, keys: string) {
  const tab = shownTab(canvasElement);
  // Taken first: an open context menu hides the rest of the page from screen readers.
  const tabBox = tab.parentElement!.getBoundingClientRect();
  tab.focus();
  await userEvent.keyboard(keys);
  const menu = await within(document.body).findByRole("menu");
  await waitFor(() =>
    expect(menu.getBoundingClientRect().top).toBeGreaterThanOrEqual(tabBox.bottom - 1),
  );
  expect(within(document.body).getAllByRole("menu")).toHaveLength(1);
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
  await waitFor(() => expect(tab).toHaveFocus());
}

/**
 * From the keyboard, the Menu key or Shift+F10 on a focused tab opens its menu under it, once.
 * Control+Return is a Mac's key only.
 */
export const KeyboardMenu: Story = {
  play: async ({ canvasElement }) => {
    await expect(shownTab(canvasElement)).toHaveAttribute("aria-keyshortcuts", "Delete Shift+F10");
    await opensMenuUnderTab(canvasElement, "{Shift>}[F10]{/Shift}");
    await opensMenuUnderTab(canvasElement, "[ContextMenu]");

    shownTab(canvasElement).focus();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(within(document.body).queryByRole("menu")).toBeNull();
  },
};

/**
 * On Windows, the browser opens its own menu on the Menu key's keyup, which lands on the menu's
 * row, unless the page handled it. The tab handles it, and a right-click the browser sends to a row
 * is handled too, so only Nido's menu opens.
 */
export const MenuKeyOpensNoBrowserMenu: Story = {
  play: async ({ canvasElement }) => {
    const keyUps: boolean[] = [];
    const seeKeyUp = (event: KeyboardEvent) => {
      if (event.code === "ContextMenu") keyUps.push(event.defaultPrevented);
    };
    window.addEventListener("keyup", seeKeyUp);
    try {
      shownTab(canvasElement).focus();
      await userEvent.keyboard("[ContextMenu]");
      const row = await menuItem("Close tab");
      const menu = within(document.body).getByRole("menu");
      await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
      await expect(keyUps).toEqual([true]);

      const browserMenu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      row.dispatchEvent(browserMenu);
      await expect(browserMenu.defaultPrevented).toBe(true);
    } finally {
      window.removeEventListener("keyup", seeKeyUp);
    }
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());

    // Only the press that opened the menu: a later Menu key keyup elsewhere is the browser's.
    await userEvent.keyboard("[ContextMenu]");
    await userEvent.keyboard("{Escape}");
    keyUps.length = 0;
    window.addEventListener("keyup", seeKeyUp);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    await userEvent.keyboard("[ContextMenu]");
    window.removeEventListener("keyup", seeKeyUp);
    await expect(keyUps).toEqual([false]);
  },
};

/**
 * On a Mac, which never turns Shift+F10 into a right-click and needs Fn for F10, Control+Return
 * opens a focused tab's menu too, and screen readers hear it.
 */
export const MacKeyboardMenu: Story = {
  beforeEach: onAMac,
  play: async ({ canvasElement }) => {
    await expect(shownTab(canvasElement)).toHaveAttribute(
      "aria-keyshortcuts",
      "Delete Control+Enter",
    );
    await opensMenuUnderTab(canvasElement, "{Control>}{Enter}{/Control}");
    await opensMenuUnderTab(canvasElement, "{Shift>}[F10]{/Shift}");
  },
};

export const MoveTo: Story = {
  args: { onTabMove: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const page = within(document.body);
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: canvas.getByRole("tab", { name: "Projects" }),
    });
    const moveTo = await menuItem("Move to…");
    // Its own group, between the close items and Reopen closed tab.
    await expect(moveTo.previousElementSibling).toHaveAttribute("role", "separator");
    await expect(moveTo.nextElementSibling).toHaveAttribute("role", "separator");
    await userEvent.click(moveTo);
    const main = await page.findByRole("menuitemcheckbox", { name: "Main panel" });
    await expect(main).toHaveAttribute("aria-checked", "true");
    await expect(page.getAllByRole("menuitemcheckbox").map((item) => item.textContent)).toEqual([
      "Left panel",
      "Main panel",
      "Right panel",
    ]);
    await expect(page.getByRole("menuitemcheckbox", { name: "Right panel" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await userEvent.click(page.getByRole("menuitemcheckbox", { name: "Right panel" }));
    await expect(args.onTabMove).toHaveBeenCalledWith(
      expect.objectContaining({ key: FIXED_TAB_KEYS.projects }),
      "right",
    );
    await waitFor(() => expect(page.queryByRole("menu")).toBeNull());

    // The tab shown moves from its own menu too.
    await userEvent.pointer({ keys: "[MouseRight]", target: shownTab(canvasElement) });
    await userEvent.click(await menuItem("Move to…"));
    await userEvent.click(await page.findByRole("menuitemcheckbox", { name: "Left panel" }));
    await expect(args.onTabMove).toHaveBeenLastCalledWith(
      expect.objectContaining({ key: "general" }),
      "left",
    );
  },
};

export const NoMoveToWithoutOnTabMove: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.pointer({ keys: "[MouseRight]", target: shownTab(canvasElement) });
    await menuItem("Close tab");
    await expect(within(document.body).queryByRole("menuitem", { name: "Move to…" })).toBeNull();
    // A context menu left open hides the rest of the page from screen readers.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
  },
};

export const InteractiveReopen: Story = {
  render: () => <StatefulTabs />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(document.body);
    const tabNames = () => canvas.getAllByRole("tab").map((tab) => tab.textContent);
    const tab = (name: string) => canvas.getByRole("tab", { name });
    const tabActions = async () => {
      await waitFor(() => expect(page.queryByRole("menu")).toBeNull());
      await userEvent.pointer({ keys: "[MouseRight]", target: shownTab(canvasElement) });
    };

    // Nothing closed yet, so nothing to reopen.
    await tabActions();
    await expect(await menuItem("Reopen closed tab")).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");

    // One tab closes, then two together, the shown one among them.
    await userEvent.click(closeButton(canvasElement, "Projects"));
    await userEvent.pointer({ keys: "[MouseRight]", target: tab("samples") });
    await userEvent.click(await menuItem("Close other tabs"));
    await expect(tabNames()).toEqual(["samples"]);

    // The two come back together, at their old places, with the tab that was shown current.
    await tabActions();
    await userEvent.click(await menuItem("Reopen closed tab"));
    await expect(tabNames()).toEqual(["Personal", "general-project", "samples"]);
    await expect(tab("Personal")).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(tab("Personal")).toHaveFocus());

    // Then the tab closed before them, from a tab's own menu.
    await userEvent.pointer({ keys: "[MouseRight]", target: tab("samples") });
    await userEvent.click(await menuItem("Reopen closed tab"));
    await expect(tabNames()).toEqual(["Personal", "general-project", "Projects", "samples"]);
    await expect(tab("Projects")).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(tab("Projects")).toHaveFocus());

    await tabActions();
    await expect(await menuItem("Reopen closed tab")).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
  },
};

/** Only the active tab's menu shows the Close tab shortcut. Both menus show the reopen shortcut. */
export const ShortcutHints: Story = {
  args: { canReopen: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(document.body);
    const close = isMacPlatform() ? "⌥W" : "Alt+W";
    const reopen = isMacPlatform() ? "⌥⇧T" : "Alt+Shift+T";

    // A tab that isn't shown: its Close tab closes it, not the tab the key closes.
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: canvas.getByRole("tab", { name: "Projects" }),
    });
    await expect(await menuItem("Close tab")).not.toHaveAttribute("aria-keyshortcuts");
    await expect(await menuItem("Reopen closed tab")).toHaveAttribute(
      "aria-keyshortcuts",
      "Alt+Shift+T",
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(page.queryByRole("menu")).toBeNull());

    // The shown tab's close button names the key in its tooltip.
    await userEvent.hover(closeButton(canvasElement, "general-project"));
    await expect(await page.findByRole("tooltip")).toHaveTextContent(`Close tab${close}`);
    await userEvent.unhover(closeButton(canvasElement, "general-project"));

    await userEvent.pointer({ keys: "[MouseRight]", target: shownTab(canvasElement) });
    const closeTab = await menuItem("Close tab");
    await expect(closeTab).toHaveAttribute("aria-keyshortcuts", "Alt+W");
    await expect(closeTab).toHaveTextContent(close);
    await expect(await menuItem("Reopen closed tab")).toHaveTextContent(reopen);
    // A context menu left open hides the rest of the page from screen readers.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
  },
};

/** In an app window, the same places name the app window's keys, Ctrl+W and Ctrl+Shift+T. */
export const AppWindowShortcutHints: Story = {
  args: { canReopen: true },
  beforeEach: inAppWindow,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(document.body);
    const mac = isMacPlatform();

    await userEvent.hover(closeButton(canvasElement, "general-project"));
    await expect(await page.findByRole("tooltip")).toHaveTextContent(
      `Close tab${mac ? "⌘W" : "Ctrl+W"}`,
    );
    await userEvent.unhover(closeButton(canvasElement, "general-project"));

    await userEvent.pointer({ keys: "[MouseRight]", target: shownTab(canvasElement) });
    const closeTab = await menuItem("Close tab");
    await expect(closeTab).toHaveAttribute("aria-keyshortcuts", mac ? "Meta+W" : "Control+W");
    await expect(closeTab).toHaveTextContent(mac ? "⌘W" : "Ctrl+W");
    const reopen = await menuItem("Reopen closed tab");
    await expect(reopen).toHaveAttribute(
      "aria-keyshortcuts",
      mac ? "Meta+Shift+T" : "Control+Shift+T",
    );
    await expect(reopen).toHaveTextContent(mac ? "⇧⌘T" : "Ctrl+Shift+T");
    // A context menu left open hides the rest of the page from screen readers.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
  },
};
