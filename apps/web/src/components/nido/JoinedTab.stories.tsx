import type { Meta, StoryObj } from "@storybook/react-vite";
import { defaultStyleTemplate, styleTemplates } from "@nido/ui/style-templates";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { drawnInStyle } from "../../../.storybook/drawn-in-style";
import { demoNestParam, NidoAppStory, withWorkspace } from "../../../.storybook/story-router";
import { AppTabs } from "./AppTabs";
import type { WorkspaceTab } from "./workspace-context";

const tabs: WorkspaceTab[] = ["resources", "samples", "inbox"].map((name) => ({
  id: name,
  key: name,
  label: name,
  kind: "container",
  path: name,
  href: "/",
}));

const nothing = () => undefined;

/**
 * Show the first, middle, and last tabs against the page. The two narrow rows scroll to the last
 * and middle tabs.
 */
const ROWS = [
  { name: "first", shown: "resources", width: "w-[520px]" },
  { name: "middle", shown: "samples", width: "w-[520px]" },
  { name: "last", shown: "inbox", width: "w-[520px]" },
  { name: "scrolled to the last", shown: "inbox", width: "w-[260px]" },
  { name: "scrolled to the middle", shown: "samples", width: "w-[260px]" },
] as const;

const SIZES = ["small", "normal", "large"] as const;

/**
 * Measure the space above and below each visible icon, name, and Close button, from the top of the
 * tab shape to the divider. `apart` is the largest difference between the two gaps for any one
 * part.
 */
function spaceInTabs(list: Element) {
  const row = list.closest(".border-b, [class*='border-b-']");
  if (!row) throw new Error("The tab list has no enclosing row with a bottom divider.");
  const line = row.getBoundingClientRect().bottom - 1;
  return [...list.querySelectorAll("[data-nido-part='tab']")].map((tab) => {
    const shape = tab.querySelector("[data-joined-shape]");
    const name = tab.querySelector("[role='tab']");
    const close = tab.querySelector(":scope > button[aria-hidden]");
    if (!shape || !name || !close)
      throw new Error("The tab is missing its background shape, tab button, or Close button.");
    const top = shape.getBoundingClientRect().top;
    const parts = [...name.children, close]
      .map((part) => part.getBoundingClientRect())
      .filter((box) => box.height > 0);
    return {
      parts: parts.length,
      top: top - row.getBoundingClientRect().top,
      apart: Math.max(...parts.map((box) => Math.abs(box.top - top - (line - box.bottom)))),
    };
  });
}

/**
 * Check that each tab shape starts 3 px below the top of the row and that its contents are centered
 * vertically.
 */
const expectCentered = (measured: { at: string; tabs: ReturnType<typeof spaceInTabs> }[]) =>
  expect(
    measured.flatMap(({ at, tabs }) =>
      tabs.length === 0
        ? [`${at}: no tabs`]
        : tabs
            .filter((tab) => tab.parts < 2 || tab.apart > 0.1 || Math.abs(tab.top - 3) > 0.1)
            .map((tab) => `${at}: ${JSON.stringify(tab)}`),
    ),
  ).toEqual([]);

/**
 * Measure the app’s tab rows in every combination of style and size, then restore the previous
 * settings.
 */
function inEveryStyleAndSize(lists: () => Element[]) {
  const root = document.documentElement;
  const before = root.getAttribute("data-size");
  try {
    return styleTemplates.flatMap((style) =>
      SIZES.flatMap((size) => {
        return drawnInStyle(style, () => {
          root.setAttribute("data-size", size);
          return lists().map((list) => ({
            at: `${style}, ${size}, ${list.getAttribute("aria-label")}`,
            tabs: spaceInTabs(list),
          }));
        });
      }),
    );
  } finally {
    if (before === null) root.removeAttribute("data-size");
    else root.setAttribute("data-size", before);
  }
}

// The app loads its data before the tabs appear, which can take a few seconds on a busy runner.
const loaded = { timeout: 15_000 };

/** Open “archive” and “areas” from Explorer in separate tabs and keep “Personal” open. */
async function openTwoTabs(root: HTMLElement) {
  const app = within(root);
  await app.findByRole("tab", { name: "Personal" }, loaded);
  const explorer = within(await app.findByRole("navigation", { name: "Explorer" }, loaded));
  for (const name of ["archive", "areas"]) {
    await fireEvent(
      await explorer.findByRole("button", { name }, loaded),
      new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
    );
    await app.findByRole("tab", { name }, loaded);
  }
}

/** Clear saved tabs and panel settings so earlier stories can’t change the starting layout. */
function forgetTabs() {
  for (const storage of [localStorage, sessionStorage])
    for (const key of Object.keys(storage))
      if (/^nido\.(tabs|closedTabs|leftPanel|rightPanel)\./.test(key)) storage.removeItem(key);
}

const meta = {
  title: "Nido/Joined tab",
  decorators: [withWorkspace],
  parameters: {
    docs: {
      description: {
        component:
          "Follow the divider across the row. It should run around the active tab and leave no line between the tab and its page. Check both curves at the ends of the row and after scrolling. In Sharp, the sides stay straight.",
      },
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const EveryStyle: Story = {
  name: "Five tab positions in all seven styles",
  render: () => (
    <div className="grid gap-4 p-4">
      {styleTemplates.map((style) => (
        <div
          key={style}
          data-style-template={style}
          data-size="normal"
          className="flex flex-wrap gap-4"
        >
          {ROWS.map(({ name, shown, width }) => (
            <div key={name} data-joined={`${style}, ${name}`} className={width}>
              <div className="border-divider bg-chrome flex h-10 items-stretch border-b">
                <AppTabs
                  tabs={tabs}
                  activeTab={shown}
                  onTabChange={nothing}
                  onTabsClose={() => null}
                  canReopen={false}
                  onTabsReopen={() => null}
                  panelId="page"
                />
              </div>
              <div data-page="" className="bg-canvas h-8" />
            </div>
          ))}
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const rows = [...canvasElement.querySelectorAll("[data-joined]")];
    await expect(rows).toHaveLength(styleTemplates.length * ROWS.length);
    // Measure all the rows before comparing them. A separate Storybook assertion for each row made
    // this test too slow.
    const measure = (row: Element) => {
      const shape = row.querySelector("[data-joined-shape='shown']");
      const others = [...row.querySelectorAll("[data-joined-shape='hover']")];
      const list = row.querySelector("[role='tablist']");
      const page = row.querySelector("[data-page]");
      if (!shape || !list || !page)
        throw new Error("The row is missing the active tab’s shape, the tab list, or the page.");
      const box = shape.getBoundingClientRect();
      const listBox = list.getBoundingClientRect();
      const pageTop = page.getBoundingClientRect().top;
      const style = getComputedStyle(shape);
      const curveOf = (of: Element, line: number) =>
        Math.round(Number.parseFloat(getComputedStyle(of, "::before").width) - line);
      const curve = curveOf(shape, 1);
      return {
        row: row.getAttribute("data-joined"),
        // The active tab should meet the page with the same background color and no line between
        // them.
        touchesPage: Math.abs(box.bottom - pageTop) < 0.1,
        lineBetween: style.borderBottomWidth,
        pageColor: style.backgroundColor === getComputedStyle(page).backgroundColor,
        curve,
        curvesInView:
          box.left - curve >= listBox.left - 0.5 && box.right + curve <= listBox.right + 0.5,
        scrollsDown: list.scrollHeight > list.clientHeight,
        // The other tabs have the same curves but stop 1 px higher. Their shapes stay hidden until
        // hover or keyboard focus.
        others: others.map((other) => ({
          aboveLine: Math.abs(other.getBoundingClientRect().bottom - (pageTop - 1)) < 0.1,
          curve: curveOf(other, 0),
          opacity: getComputedStyle(other).opacity,
        })),
      };
    };
    await waitFor(() =>
      expect(rows.map(measure)).toEqual(
        rows.map((row) => {
          const name = row.getAttribute("data-joined");
          const curve = name?.startsWith("lyra") ? 0 : 7;
          const other = { aboveLine: true, curve, opacity: "0" };
          return {
            row: name,
            touchesPage: true,
            lineBetween: "0px",
            pageColor: true,
            curve,
            curvesInView: true,
            scrollsDown: false,
            others: [other, other],
          };
        }),
      ),
    );
    const groups = [...canvasElement.querySelectorAll("[data-style-template]")];
    await expectCentered(
      // Each group sets its own style. Use `drawnInStyle` here to turn off transitions while
      // measuring.
      SIZES.flatMap((size) =>
        drawnInStyle(defaultStyleTemplate, () => {
          for (const group of groups) group.setAttribute("data-size", size);
          return rows.map((row) => ({
            at: `${row.getAttribute("data-joined")}, ${size}`,
            tabs: [...row.querySelectorAll("[role='tablist']")].flatMap(spaceInTabs),
          }));
        }),
      ),
    );
    for (const group of groups) group.setAttribute("data-size", "normal");
  },
};

/**
 * Check that tab contents are centered in both panels and that the active tabs line up at the top.
 */
export const MainAndSidePanel: Story = {
  name: "Tab contents centered in the main and right panels",
  parameters: { layout: "fullscreen" },
  globals: { viewport: { value: "desktop" } },
  beforeEach: forgetTabs,
  render: () => <NidoAppStory address={`/n/${demoNestParam}`} />,
  play: async ({ canvasElement }) => {
    await openTwoTabs(canvasElement);
    const page = within(document.body);
    await fireEvent.contextMenu(await page.findByRole("tab", { name: "archive" }));
    await userEvent.click(await page.findByRole("menuitem", { name: "Move to…" }));
    await userEvent.click(await page.findByRole("menuitemcheckbox", { name: "Right panel" }));
    const side = await page.findByRole("tablist", { name: "Open tabs in the right panel" });
    const main = page.getByRole("tablist", { name: "Open tabs" });
    await waitFor(() => expect(within(main).getAllByRole("tab")).toHaveLength(2));
    await expectCentered(inEveryStyleAndSize(() => [main, side]));
    const top = (list: Element) =>
      list.querySelector("[data-joined-shape='shown']")?.getBoundingClientRect().top;
    await expect(top(side)).toBe(top(main));
    // A click near the top of the tab shape should reach the tab button even above its box.
    const other = within(main).getByRole("tab", { name: "Personal" });
    const box = other.getBoundingClientRect();
    await expect(document.elementFromPoint(box.left + 40, (top(main) ?? 0) + 1)).toBe(other);
  },
};

export const Phone: Story = {
  name: "Tab contents centered on a phone",
  parameters: { layout: "fullscreen" },
  globals: { viewport: { value: "phone" } },
  beforeEach: forgetTabs,
  render: () => <NidoAppStory address={`/n/${demoNestParam}`} />,
  play: async ({ canvasElement }) => {
    const main = await within(canvasElement).findByRole("tablist", { name: "Open tabs" }, loaded);
    await waitFor(() => expect(within(main).getAllByRole("tab")).toHaveLength(1));
    await expectCentered(inEveryStyleAndSize(() => [main]));
  },
};

/** The scrollbar is hidden, so turning the mouse wheel should scroll the tabs sideways. */
export const WheelScrolls: Story = {
  name: "Mouse wheel scrolls tabs sideways",
  render: () => (
    <div className="border-divider bg-chrome flex h-10 w-[260px] items-stretch border-b">
      <AppTabs
        tabs={tabs}
        activeTab="resources"
        onTabChange={nothing}
        onTabsClose={() => null}
        canReopen={false}
        onTabsReopen={() => null}
        panelId="page"
      />
    </div>
  ),
  play: async ({ canvas }) => {
    const list = canvas.getByRole("tablist");
    await expect(list.scrollLeft).toBe(0);
    await fireEvent.wheel(list, { deltaY: 60 });
    await expect(list.scrollLeft).toBe(60);
    // The browser handles sideways swipes. Applying the vertical movement too would scroll the row
    // twice.
    await fireEvent.wheel(list, { deltaX: 40, deltaY: 5 });
    await expect(list.scrollLeft).toBe(60);
  },
};

/**
 * Keyboard focus reveals the shape of an inactive tab. The focus ring should form a complete
 * outline inside it.
 */
export const KeyboardFocus: Story = {
  name: "Keyboard focus on an inactive tab",
  render: () => (
    <div className="border-divider bg-chrome flex h-10 w-[520px] items-stretch border-b">
      <AppTabs
        tabs={tabs}
        activeTab={null}
        onTabChange={nothing}
        onTabsClose={() => null}
        canReopen={false}
        onTabsReopen={() => null}
        panelId="page"
      />
    </div>
  ),
  play: async ({ canvas }) => {
    const box = canvas.getByRole("tab", { name: "resources" }).parentElement;
    const shape = box?.querySelector("[data-joined-shape]");
    if (!box || !shape)
      throw new Error("The “resources” tab is missing its container or its background shape.");
    await expect(getComputedStyle(shape).opacity).toBe("0");
    await userEvent.tab();
    await expect(canvas.getByRole("tab", { name: "resources" })).toHaveFocus();
    await waitFor(() => expect(getComputedStyle(shape).opacity).toBe("1"));
    await expect(getComputedStyle(box).boxShadow).toBe("none");
    await expect(getComputedStyle(box, "::after").borderTopWidth).toBe("2px");
  },
};
