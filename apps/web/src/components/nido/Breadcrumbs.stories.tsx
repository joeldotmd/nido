import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { demoItem } from "../../../.storybook/demo-items";
import { withWorkspace } from "../../../.storybook/story-router";
import { Breadcrumbs } from "./Breadcrumbs";
import { MoveActionsContext, RenamingContext } from "./move/move-actions";

/** The bar the crumbs sit in, `barWidth` pixels wide (desktop's by default). */
const inBar: Decorator = (Story, { parameters }) => (
  <div className="@container/bar flex" style={{ width: parameters.barWidth ?? 1000 }}>
    <Story />
  </div>
);

/** A phone's bar: under 512px, so the crumbs get at most 24 characters. */
const phone = { barWidth: 350 };

const meta = {
  title: "Nido/Breadcrumbs",
  tags: ["autodocs"],
  component: Breadcrumbs,
  decorators: [inBar, withWorkspace],
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          'Where the shown page is: the Nest, with its icon, each folder above it, then the page. Each crumb but the last opens its folder: in the current tab, or in a new tab on Ctrl+click, ⌘+click or a middle-click. The crumbs take at most 40 characters, 24 where the bar is under 512px, and never scroll: folders that don\'t fit fold into a "…" first, whose menu lists every folder of the path, and a page name longer than the room ends in "…".',
      },
    },
  },
  args: {
    items: [
      { label: "Personal", path: "." },
      { label: "projects", path: "projects" },
      { label: "general-project" },
    ],
  },
} satisfies Meta<typeof Breadcrumbs>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: "projects" })).toBeVisible();
    await expect(canvas.getByText("general-project")).toHaveAttribute("aria-current", "page");
  },
};

export const NestTop: Story = {
  args: { items: [{ label: "Personal" }] },
  play: async ({ canvasElement }) => {
    const crumb = within(canvasElement).getByText("Personal").parentElement;
    await expect(crumb).toHaveAttribute("aria-current", "page");
    await expect(crumb?.querySelector("svg")).toBeVisible();
  },
};

/** Whether anything between `inner` and `outer` cuts off part of `inner`. */
function cutOff(inner: Element, outer: Element): boolean {
  const box = inner.getBoundingClientRect();
  for (
    let element = inner.parentElement;
    element && element !== outer;
    element = element.parentElement
  ) {
    const style = getComputedStyle(element);
    if (style.overflowX === "visible" && style.overflowY === "visible") continue;
    const room = element.getBoundingClientRect();
    if (
      box.left < room.left ||
      box.right > room.right ||
      box.top < room.top ||
      box.bottom > room.bottom
    ) {
      return true;
    }
  }
  return false;
}

/** In a bar so crowded the crumbs get less room than the Nest's icon: the icon stays whole. */
export const NestTopCrowded: Story = {
  args: { items: [{ label: "Personal" }] },
  parameters: { barWidth: 16 },
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement).getByRole("navigation");
    const icon = nav.querySelector("svg")!;
    await expect(cutOff(icon, nav)).toBe(false);
  },
};

const deepPath = [
  { label: "Personal", path: "." },
  { label: "Travel", path: "travel" },
  { label: "2026", path: "travel/2026" },
  { label: "Portugal", path: "travel/2026/portugal" },
  { label: "Lisbon", path: "travel/2026/portugal/lisbon" },
  { label: "Trip plan" },
];

/** A path too long for 40 characters: the Nest folds into "…", the nearest folders stay. */
export const DeepPath: Story = {
  args: { items: deepPath },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("button", { name: "Show path" })).toBeVisible();
    await expect(canvas.queryByRole("link", { name: "Personal" })).toBeNull();
    await expect(canvas.getByRole("link", { name: "Lisbon" })).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Travel" })).toBeVisible();
    await expect(canvas.getByText("Trip plan")).toHaveAttribute("aria-current", "page");
  },
};

/** On a phone only the nearest folder fits beside "…" and the page. */
export const DeepPathPhone: Story = {
  args: { items: deepPath },
  parameters: phone,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("button", { name: "Show path" })).toBeVisible();
    await waitFor(() =>
      expect(canvas.getAllByRole("link").map((link) => link.textContent)).toEqual(["Lisbon"]),
    );
    await expect(canvas.getByText("Trip plan")).toBeVisible();
    const nav = canvas.getByRole("navigation", { name: "Breadcrumb" });
    await expect(nav.getBoundingClientRect().width).toBeLessThanOrEqual(350);
  },
};

/** "…" opens a menu of every folder of the path, the Nest first, each a link to its folder. */
export const PathMenuOpen: Story = {
  args: { items: deepPath },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Show path" }));
    const menu = await within(document.body).findByRole("menu", { name: "Show path" });
    const entries = within(menu).getAllByRole("menuitem");
    await expect(entries.map((entry) => entry.textContent)).toEqual([
      "Personal",
      "Travel",
      "2026",
      "Portugal",
      "Lisbon",
    ]);
    await expect(entries[3]).toHaveAttribute("href", expect.stringContaining("portugal"));
  },
};

export const PathMenuOpenDark: Story = { ...PathMenuOpen, globals: { theme: "dark" } };

/** The keyboard reaches "…", opens its menu, moves through it and closes it again. */
export const PathMenuKeyboard: Story = {
  args: { items: deepPath },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const fold = await canvas.findByRole("button", { name: "Show path" });
    await userEvent.tab();
    await expect(fold).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    const menu = await within(document.body).findByRole("menu", { name: "Show path" });
    await waitFor(() =>
      expect(within(menu).getByRole("menuitem", { name: "Personal" })).toHaveFocus(),
    );
    await userEvent.keyboard("{ArrowDown}");
    await expect(within(menu).getByRole("menuitem", { name: "Travel" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(menu).not.toBeInTheDocument());
    await expect(fold).toHaveFocus();
  },
};

const longName = "Packing list for the Portugal trip in September 2026";

/** A page name longer than the room shows its start and ends in "…", after every folder folds. */
export const LongName: Story = {
  args: {
    items: [
      { label: "Personal", path: "." },
      { label: "Travel", path: "travel" },
      { label: longName },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("button", { name: "Show path" })).toBeVisible();
    await expect(canvas.queryAllByRole("link")).toEqual([]);
    const name = canvas.getByText(longName);
    await expect(name).toBeVisible();
    await expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
  },
};

export const LongNamePhone: Story = { ...LongName, parameters: phone };

/** How many characters wide the crumbs are, at the nav's own font. */
function crumbsInCh(canvasElement: HTMLElement): number {
  const nav = within(canvasElement).getByRole("navigation");
  const ch = document.createElement("span");
  ch.style.width = "1ch";
  ch.style.position = "absolute";
  nav.append(ch);
  const characters = nav.getBoundingClientRect().width / ch.getBoundingClientRect().width;
  ch.remove();
  return Math.round(characters);
}

/** The widest bar that still gets the phone's 24 characters: 511px. */
export const LongNameJustUnder512: Story = {
  ...LongName,
  parameters: { barWidth: 511 },
  play: async (context) => {
    await LongName.play?.(context);
    await expect(crumbsInCh(context.canvasElement)).toBe(24);
  },
};

/** From 512px of bar the crumbs get 40 characters. */
export const LongNameAt512: Story = {
  ...LongName,
  parameters: { barWidth: 512 },
  play: async (context) => {
    await LongName.play?.(context);
    await expect(crumbsInCh(context.canvasElement)).toBe(40);
  },
};

/** While the page's name loads, its placeholder shows after the folders that fit. */
export const Loading: Story = {
  args: {
    items: [
      { label: "Personal", path: "." },
      { label: "projects", path: "projects" },
      { length: 14 },
    ],
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("link", { name: "projects" })).toBeVisible();
    await expect(canvasElement.querySelector("[data-slot=text-skeleton]")).toBeVisible();
  },
};

const notes = demoItem("resources/samples/notes.txt");
const notesCrumbs = {
  items: [
    { label: "Personal", path: "." },
    { label: "resources", path: "resources" },
    { label: "samples", path: "resources/samples" },
    { label: notes.name },
  ],
  item: notes,
};
const rename = fn();

/** Where items can be moved, a double-click on the page's crumb renames it there. */
export const DoubleClickRenames: Story = {
  args: notesCrumbs,
  decorators: [
    (Story) => (
      <MoveActionsContext value={{ rename, move: fn(), movedHere: () => false }}>
        <Story />
      </MoveActionsContext>
    ),
  ],
  play: async ({ canvasElement }) => {
    rename.mockClear();
    const crumb = within(canvasElement).getByText(notes.name);
    await userEvent.dblClick(crumb);
    await expect(rename).toHaveBeenCalledWith(notes, "breadcrumb", crumb);
  },
};

/**
 * Rename's field in place of the page's crumb, with the name before the extension selected. The
 * folders fold into "…" meanwhile, so the field takes the crumbs' room.
 */
export const Renaming: Story = {
  args: notesCrumbs,
  decorators: [
    (Story) => (
      <MoveActionsContext value={{ rename, move: fn(), movedHere: () => false }}>
        <RenamingContext
          value={{
            editing: {
              item: notes,
              place: "breadcrumb",
              error: null,
              busy: false,
              onRename: fn(),
              onCancel: fn(),
              onEdit: fn(),
            },
            follow: null,
          }}
        >
          <Story />
        </RenamingContext>
      </MoveActionsContext>
    ),
  ],
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("textbox", { name: "Name" });
    await expect(field).toHaveValue(notes.name);
    await expect(
      within(canvasElement).getByText(notes.name, { selector: "span" }),
    ).not.toBeVisible();
    await expect(within(canvasElement).getByRole("button", { name: "Show path" })).toBeVisible();
    await expect(within(canvasElement).queryByRole("link", { name: "samples" })).toBeNull();
  },
};

export const RenamingDark: Story = { ...Renaming, globals: { theme: "dark" } };

const newPage = demoItem("resources/manual-page");

/**
 * A Page just made by New page: its crumb starts Rename once it's shown, so its name opens as the
 * field, ready to type over.
 */
export const NewPageRenames: Story = {
  args: {
    items: [
      { label: "Personal", path: "." },
      { label: "resources", path: "resources" },
      { label: newPage.name },
    ],
    item: newPage,
  },
  decorators: [
    (Story) => (
      <MoveActionsContext value={{ rename, move: fn(), movedHere: () => false }}>
        <RenamingContext
          value={{
            editing: null,
            follow: null,
            waiting: { path: newPage.path, place: "breadcrumb" },
          }}
        >
          <Story />
        </RenamingContext>
      </MoveActionsContext>
    ),
  ],
  play: async ({ canvasElement }) => {
    const crumb = within(canvasElement).getByText(newPage.name);
    await waitFor(() => expect(rename).toHaveBeenCalledWith(newPage, "breadcrumb", crumb));
  },
};

const longNotes = { ...notes, name: longName };

/** A cut page name still renames on a double-click, with its whole name in the field. */
export const DoubleClickRenamesCutName: Story = {
  args: {
    items: [{ label: "Personal", path: "." }, { label: longNotes.name }],
    item: longNotes,
  },
  parameters: phone,
  decorators: DoubleClickRenames.decorators,
  play: async ({ canvasElement }) => {
    rename.mockClear();
    const crumb = within(canvasElement).getByText(longName);
    await expect(crumb.scrollWidth).toBeGreaterThan(crumb.clientWidth);
    await userEvent.dblClick(crumb);
    await expect(rename).toHaveBeenCalledWith(longNotes, "breadcrumb", crumb);
  },
};

/**
 * The page's crumb's right-click menu: Open in new tab, then every action that applies to the
 * page, in More actions' order, as in the left panel.
 */
export const RightClickActions: Story = {
  args: notesCrumbs,
  decorators: DoubleClickRenames.decorators,
  play: async ({ canvasElement }) => {
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: within(canvasElement).getByText(notes.name),
    });
    const menu = await within(document.body).findByRole("menu", {
      name: `Actions for ${notes.name}`,
    });
    const rows = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
      row.getAttribute("role") === "separator" ? "—" : row.textContent,
    );
    await expect(rows).toEqual([
      "Open in new tab",
      "—",
      "Favorite",
      "Share",
      "Copy link",
      "Copy path",
      "Copy full path",
      "—",
      "Rename",
      "Move",
      "Download",
      "—",
      "History",
      "View details",
    ]);
  },
};

/**
 * The Nest's top crumb's right-click menu, when it's the open page: the actions that apply to the
 * Nest's top, so no Rename or Move, no Copy path, and no Download for a folder.
 */
export const NestTopRightClick: Story = {
  args: { items: [{ label: "Personal" }], item: demoItem(".") },
  decorators: DoubleClickRenames.decorators,
  play: async ({ canvasElement }) => {
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: within(canvasElement).getByText("Personal"),
    });
    const menu = await within(document.body).findByRole("menu");
    const rows = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
      row.getAttribute("role") === "separator" ? "—" : row.textContent,
    );
    await expect(rows).toEqual([
      "Open in new tab",
      "—",
      "Favorite",
      "Share",
      "Copy link",
      "Copy full path",
      "—",
      "History",
      "View details",
    ]);
  },
};
