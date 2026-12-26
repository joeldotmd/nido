import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { demoItem } from "../../../.storybook/demo-items";
import { demoNestParam, withWorkspace } from "../../../.storybook/story-router";
import type { ItemSummary } from "@nido/core/content-contract";
import { SIDE_PANEL_WIDTH, SidePanel } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import { DetailsView, DetailsViewHeader } from "./DetailsView";
import { PanelToggle } from "./PanelToggle";

/** The Details view in the right panel, as the workspace shell draws it, with no activity bar. */
function DetailsInRightPanel({
  item,
  nestName,
  onClose,
  beside,
  width,
  onWidthChange,
}: {
  item: ItemSummary;
  nestName: string;
  onClose(): void;
  beside: boolean;
  width: number;
  onWidthChange(width: number): void;
}) {
  return (
    <SidePanel
      position="right"
      open
      onClose={onClose}
      beside={beside}
      width={width}
      onWidthChange={onWidthChange}
      focusPanelOnOpen
      header={<DetailsViewHeader item={item} nestName={nestName} />}
      toggle={(close) => <PanelToggle position="right" action="close" onClick={close} />}
    >
      <DetailsView item={item} nestName={nestName} onGone={onClose} />
    </SidePanel>
  );
}

const meta = {
  title: "Nido/DetailsView",
  tags: ["autodocs"],
  component: DetailsInRightPanel,
  decorators: [
    withWorkspace,
    // The right panel sits at the right edge of the window, beside the main panel.
    (Story) => (
      <div className="bg-canvas flex h-svh justify-end">
        <Story />
      </div>
    ),
  ],
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The Details view, here in the right panel: its header is the item's icon and name, in the panel's top row before Maximize and the panel's toggle. It shows an item's details: its type, its path, its size and dates, its ID, a page's role, and any problem Nido found with it. Each label sits above its value, and a long path wraps after a slash. Clicking the path or the ID copies it, and its right-click menu copies the ID, the path, the full path on disk or the link.",
      },
      story: { inline: false, height: "36rem" },
    },
  },
  args: {
    item: demoItem("projects/general-project"),
    nestName: "Personal",
    onClose: fn(),
    beside: true,
    width: SIDE_PANEL_WIDTH.right.initial,
    onWidthChange: fn(),
  },
} satisfies Meta<typeof DetailsInRightPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

// A clipboard that keeps what's written, so the stories don't depend on the browser's permission.
const writeText = fn((_text: string) => Promise.resolve());

function fakeClipboard() {
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  // The real clipboard is a getter on Navigator's prototype, so removing ours brings it back.
  return () => {
    Reflect.deleteProperty(navigator, "clipboard");
  };
}

export const ProjectPage: Story = {
  beforeEach: fakeClipboard,
  play: async () => {
    const panel = within(
      await within(document.body).findByRole("complementary", { name: "Right panel" }),
    );
    // Its type under its name, and its page role in the list.
    await expect(panel.getByText("Project", { selector: "p" })).toBeVisible();
    await expect(panel.getByText("Project", { selector: "dd" })).toBeVisible();
    const item = demoItem("projects/general-project");
    const id = panel.getByRole("button", { name: `Copy ID ${item.id}` });
    await userEvent.click(id);
    await expect(writeText).toHaveBeenCalledWith(item.id);
    await expect(id).toHaveTextContent("Copied");
    await expect(panel.getByRole("status")).toHaveTextContent("ID copied.");
    await userEvent.click(panel.getByRole("button", { name: `Copy path ${item.path}` }));
    await expect(writeText).toHaveBeenLastCalledWith(item.path);
    await expect(panel.getByRole("status")).toHaveTextContent("Path copied.");
  },
};

export const CopyMenu: Story = {
  beforeEach: fakeClipboard,
  play: async () => {
    const body = within(document.body);
    const panel = within(await body.findByRole("complementary", { name: "Right panel" }));
    const item = demoItem("projects/general-project");
    const openMenu = async () => {
      // The last menu must be gone first, or its closing items take the click.
      await waitFor(() => expect(body.queryByRole("menu")).toBeNull());
      await userEvent.pointer({ keys: "[MouseRight]", target: panel.getByText("Modified") });
      return within(await body.findByRole("menu", { name: "Copy from general-project" }));
    };
    await userEvent.click((await openMenu()).getByRole("menuitem", { name: "Copy path" }));
    await expect(writeText).toHaveBeenLastCalledWith(item.path);
    await userEvent.click((await openMenu()).getByRole("menuitem", { name: "Copy full path" }));
    await expect(writeText).toHaveBeenLastCalledWith(`${demoAnswers.nest.rootPath}/${item.path}`);
    await expect(panel.getByRole("status")).toHaveTextContent("Full path copied.");
    await userEvent.click((await openMenu()).getByRole("menuitem", { name: "Copy ID" }));
    await expect(writeText).toHaveBeenLastCalledWith(item.id);
    await userEvent.click((await openMenu()).getByRole("menuitem", { name: "Copy link" }));
    await expect(writeText).toHaveBeenLastCalledWith(
      expect.stringMatching(new RegExp(`^${location.origin}/n/${demoNestParam}/`)),
    );
    await expect(panel.getByRole("status")).toHaveTextContent("Link copied.");
  },
};

/** Its copy menu open, with Copy full path after Copy path. */
export const CopyMenuOpen: Story = {
  beforeEach: fakeClipboard,
  play: async () => {
    const body = within(document.body);
    const panel = within(await body.findByRole("complementary", { name: "Right panel" }));
    await userEvent.pointer({ keys: "[MouseRight]", target: panel.getByText("Modified") });
    const menu = await body.findByRole("menu", { name: "Copy from general-project" });
    await expect(
      [...menu.querySelectorAll('[role="menuitem"]')].map((row) => row.textContent),
    ).toEqual(["Copy ID", "Copy path", "Copy full path", "Copy link"]);
  },
};

export const CopyMenuOpenDark: Story = {
  ...CopyMenuOpen,
  globals: { theme: "dark" },
};

const pdfWithoutId = { ...demoItem("resources/samples/sample.pdf"), id: null };

/** An item without an ID yet, which the panel follows by its path. */
export const FileWithoutId: Story = {
  args: { item: pdfWithoutId },
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/items/by-path", () => HttpResponse.json(pdfWithoutId)),
    ],
  },
  play: async () => {
    const panel = within(
      await within(document.body).findByRole("complementary", { name: "Right panel" }),
    );
    await expect(panel.getByText("None yet")).toBeVisible();
    const path = panel.getByRole("button", { name: "Copy path resources/samples/sample.pdf" });
    await expect(path).toBeVisible();
    // The path is inline code, its folders in blocks of their own.
    const code = path.querySelector("code");
    await expect(code).toHaveClass("nido-inline-code");
    await expect(code?.textContent).toBe("resources/samples/sample.pdf");
  },
};

const longPath = "resources/manuals/2026/kitchen-appliances/dishwashers/installation/manual.pdf";
const deepItem = { ...demoItem("resources/samples/sample.pdf"), id: null, path: longPath };

/** The characters each line of `element`'s text ends with, but the last line. */
function lineEnds(element: Element) {
  const text = element.textContent ?? "";
  const node = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const tops: { char: string; top: number }[] = [];
  for (let current = node.nextNode(); current; current = node.nextNode()) {
    for (let index = 0; index < (current.textContent ?? "").length; index++) {
      const range = document.createRange();
      range.setStart(current, index);
      range.setEnd(current, index + 1);
      tops.push({ char: current.textContent![index]!, top: range.getBoundingClientRect().top });
    }
  }
  expect(tops.map((t) => t.char).join("")).toBe(text);
  return tops.filter((t, index) => index + 1 < tops.length && tops[index + 1]!.top > t.top + 1);
}

/** Each label sits above its value, and a long path wraps after a slash, inside the panel. */
async function expectLongPath(panel: HTMLElement) {
  const path = within(panel).getByRole("button", { name: `Copy path ${longPath}` });
  await expect(path).toBeVisible();
  const label = within(panel).getByText("Path", { exact: true }).getBoundingClientRect();
  expect(label.bottom).toBeLessThanOrEqual(path.getBoundingClientRect().top);
  const code = path.querySelector("code")!;
  const ends = lineEnds(code);
  expect(ends.length).toBeGreaterThan(0);
  for (const end of ends) expect(end.char).toBe("/");
  expect(code.getBoundingClientRect().right).toBeLessThanOrEqual(
    panel.getBoundingClientRect().right,
  );
}

const deepHandlers = [
  http.get("/v1/nests/:nestId/items/by-path", () => HttpResponse.json(deepItem)),
];

/** A file deep in its Nest: the path wraps after a slash. */
export const LongPath: Story = {
  args: { item: deepItem, width: SIDE_PANEL_WIDTH.right.min },
  parameters: { demoHandlers: deepHandlers },
  play: async () => {
    await expectLongPath(
      await within(document.body).findByRole("complementary", { name: "Right panel" }),
    );
  },
};

/** On a phone, Details fills the screen. */
export const LongPathOnPhone: Story = {
  args: { item: deepItem, beside: false },
  parameters: { demoHandlers: deepHandlers },
  globals: { viewport: { value: "phone" } },
  play: async () => {
    const panel = await within(document.body).findByRole("dialog", { name: "Right panel" });
    await waitFor(() => {
      const box = panel.getBoundingClientRect();
      expect(Math.round(box.left)).toBe(0);
      expect(Math.round(box.right)).toBe(window.innerWidth);
    });
    await expectLongPath(panel);
  },
};

/** Details opened before a change show the item as it is now. */
export const FollowsChanges: Story = {
  args: {
    item: { ...demoItem("inbox/quick-note.md"), name: "old-note.md", path: "inbox/old-note.md" },
  },
  play: async () => {
    const panel = within(
      await within(document.body).findByRole("complementary", { name: "Right panel" }),
    );
    await expect(await panel.findByRole("heading", { name: "quick-note.md" })).toBeVisible();
    // The copy buttons copy what's current too.
    await expect(
      panel.getByRole("button", { name: "Copy path inbox/quick-note.md" }),
    ).toBeVisible();
  },
};

/** Details of an item that's gone close. */
export const ClosesWhenGone: Story = {
  parameters: {
    demoHandlers: [
      http.get("/v1/items/:id", () =>
        HttpResponse.json(
          { error: { code: "item-not-found", message: "No item has this ID." } },
          { status: 404 },
        ),
      ),
    ],
  },
  play: async ({ args }) => {
    await waitFor(() => expect(args.onClose).toHaveBeenCalled());
  },
};

export const WithProblem: Story = {
  args: { item: demoItem("resources/broken-metadata") },
};

export const NestTop: Story = {
  args: { item: demoItem(".") },
  beforeEach: fakeClipboard,
  play: async () => {
    const panel = within(
      await within(document.body).findByRole("complementary", { name: "Right panel" }),
    );
    const title = panel.getByRole("heading");
    // The Nest's top folder shows the Nest's icon, as in its tab and breadcrumb.
    await expect(title.querySelector("img")).toBeNull();
    await expect(title.querySelector("svg")?.getAttribute("class")).toMatch(/solar-home-/);
    await userEvent.pointer({ keys: "[MouseRight]", target: panel.getByText("Modified") });
    const menu = within(
      await within(document.body).findByRole("menu", { name: "Copy from Personal" }),
    );
    // The top's path is ".", which says nothing on its own.
    await expect(menu.queryByRole("menuitem", { name: "Copy path" })).toBeNull();
    await expect(menu.getByRole("menuitem", { name: "Copy link" })).toBeInTheDocument();
    // Its full path is the Nest's folder.
    await userEvent.click(menu.getByRole("menuitem", { name: "Copy full path" }));
    await expect(writeText).toHaveBeenLastCalledWith(demoAnswers.nest.rootPath);
  },
};
