import type { TrashListItem } from "@nido/core/content-contract";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import chatsAnswers from "@/demo/chats-answers.json";
import highlightSource from "../../../../../packages/ui/src/syntax/highlight.ts?raw";
import languagesSource from "../../../../../packages/ui/src/syntax/languages.ts?raw";
import streamParserSource from "../../../../../packages/ui/src/syntax/stream-parser.ts?raw";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { DataSourceProvider } from "@/api/data-source";
import { PANEL_MIN_WIDTH, SIDE_PANEL_WIDTH } from "@nido/ui";
import { SettingsContext } from "@/settings/settings-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { uploadFolder } from "@/test/upload-plan";
import { SettingsWindowProvider } from "../settings/SettingsWindowProvider";
import { compactId } from "@nido/core/addresses";
import { inAppWindow } from "../../../.storybook/app-window";
import { demoItem } from "../../../.storybook/demo-items";
import { demoNestParam, NidoAppStory } from "../../../.storybook/story-router";
import { isMacPlatform } from "./use-show-hidden";

const meta = {
  title: "Nido/WorkspaceShell",
  tags: ["autodocs"],
  component: NidoAppStory,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The demo Nest in the whole app, at `address`: the sidebar, tabs, Back and Forward, breadcrumbs and the page the address names. Links and the sidebar move between addresses as in the app. The item addresses also cover ItemPage and WorkspacePage, the page frame around an open item. Maximize, in the page's own row just before More actions, hides the sidebar, and the rows the Maximize setting names, until Restore. A tab's menu comes from the tab: a right-click, a long press, or the Menu key. Closing the last tab shows the empty panel and restores the layout. Closed tabs reopen from the tab menus and the empty panel, a group closed together all at once. Alt+W (Option+W on a Mac) closes the tab shown, and Alt+Shift+T reopens, from anywhere but a dialog. Alt+. and Alt+, switch to the next and previous tab, from the one used last back while Alt stays held, or along the tabs row with Tab switching order at Row order. In an app window, Ctrl+W (⌘+W on a Mac) and Ctrl+Shift+T close and reopen too, and Ctrl+Tab and Ctrl+Shift+Tab switch, Control on a Mac too, while Ctrl stays held. Past the Open tab limit, a new tab or a reopen closes the tabs used longest ago, and screen readers hear which. Close left panel is at the top of the sidebar's activity bar, at its top left. When you close either side panel, its activity bar stays visible and the open button takes the place of the close button. Choose a view or tab on the bar to reopen the panel without changing the main page. On phones, closing a panel hides its bar and puts the open button in the main tab row. Narrower than 1,024 px, the sidebar starts closed and opens over the page (on a phone it fills the screen), from its button or a swipe from left to right across the page; a swipe back, or opening anything from it, closes it. Item details open in the right panel: beside the page at the width this browser remembers, or, where the sidebar opens over the page, over it from the right edge. Where the API can change files, files dragged in from the system upload where they're dropped: a folder in the Explorer, a file's folder, or below the rows the Nest's top; a folder's card in Contents, or the folder shown; or an open page's folder. The target is highlighted, a closed folder opens once held over, and over Contents and an open page a label says where. What lands shows tinted in the Explorer a moment, not opened.",
      },
      story: { inline: false, height: "40rem" },
    },
  },
  args: { address: `/n/${demoNestParam}` },
  // Each story starts with the side panels as they first are: the left one open, the right closed.
  beforeEach: () => {
    localStorage.removeItem("nido.leftPanel.open");
    localStorage.removeItem("nido.rightPanel.open");
  },
} satisfies Meta<typeof NidoAppStory>;

export default meta;
type Story = StoryObj<typeof meta>;

// The whole app loads its answers and icons first. On a busy CI runner that takes 3 to 9 seconds,
// and a story opened deep in the Nest, such as at resources/samples, missed 5. Every story's
// first wait, and any wait for an answer, gets this long; a story may take 30.
const loaded = { timeout: 15_000 };
/** How long a side panel may take to slide in or away on a busy machine. */
const slidesAway = { timeout: 5_000 };

/** The main panel, the tabs row's tab panel; the activity bar's list is a tab panel too. */
/** The main panel's Maximize; each side panel beside it has its own. */
const mainMaximize = (root: HTMLElement) =>
  within(root.querySelector<HTMLElement>('[data-panel="main"]')!).getByRole("button", {
    name: "Maximize",
  });
const mainMaximizePressed = (root: HTMLElement) =>
  within(root.querySelector<HTMLElement>('[data-panel="main"]')!).getByRole("button", {
    name: "Maximize",
    pressed: true,
  });
const findMainMaximize = (root: HTMLElement) => waitFor(() => mainMaximize(root), loaded);

const mainPanel = (root: HTMLElement) => root.querySelector<HTMLElement>("#workspace-tabpanel")!;

/** The tabs in the tabs row, without the activity bar's contexts. */
const openTabs = (root: HTMLElement) =>
  Array.from(
    root.querySelectorAll<HTMLElement>('[role="tablist"][aria-label="Open tabs"] [role="tab"]'),
  );

/**
 * Forgets the tabs, open and closed, saved by this browser and this window, so other stories' tabs
 * don't show.
 */
function forgetTabs() {
  for (const storage of [localStorage, sessionStorage]) {
    for (const key of Object.keys(storage)) {
      if (key.startsWith("nido.tabs.") || key.startsWith("nido.closedTabs.")) {
        storage.removeItem(key);
      }
    }
  }
}

export const NestTop: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = await canvas.findByRole("heading", { name: "Personal" }, loaded);
    await expect(title).toBeVisible();
    // The page keeps its scrollbar's space, so it never narrows as content arrives.
    const scroller = title.closest(".overflow-y-auto")!;
    await expect(getComputedStyle(scroller).scrollbarGutter).toBe("stable");
  },
};

export const OpenFolder: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await expect(await canvas.findByRole("heading", { name: "resources" })).toBeVisible();
    // The name shows at once, from the Nest's listing; the tab follows once the folder is in.
    await expect(await canvas.findByRole("tab", { name: "resources" }, loaded)).toHaveAttribute(
      "aria-selected",
      "true",
    );
  },
};

/** The app where the API can change files, so uploads, and dropping files, are on. */
const withUploads: Decorator = (Story) => (
  <DataSourceProvider liveChanges={false} sealedHtml={false} moves>
    <Story />
  </DataSourceProvider>
);

/** Answers the upload API: no clashes, and each upload lands `notes.txt` in its folder. */
const uploadAnswers = [
  http.get("/v1/nests/:nestId/transfers", () => HttpResponse.json({ transfers: [] })),
  http.post("/v1/nests/:nestId/uploads/clashes", () => HttpResponse.json({ clashes: [] })),
  http.post("/v1/nests/:nestId/uploads", async ({ request }) => {
    const form = await request.formData();
    const folder = uploadFolder(form);
    return HttpResponse.json({
      items: [{ name: "notes.txt", path: `${folder}/notes.txt`, outcome: "replaced" }],
      changeId: null,
      replaced: [],
    });
  }),
];

/** Fires a drag of `names`, as files from the system, at `element`. */
function dragFiles(
  type: "dragenter" | "dragover" | "dragleave" | "drop",
  element: Element,
  ...names: string[]
) {
  const transfer = new DataTransfer();
  for (const name of names) transfer.items.add(new File([name], name));
  element.dispatchEvent(
    new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
  );
}

/** The address of the demo item at `path`, as a folder (`d`) or a Page (`p`), under `slug`. */
const demoAddress = (kind: "d" | "p", slug: string, path: string) =>
  `/n/${demoNestParam}/${kind}/${slug}-${compactId(demoItem(path).id ?? "")}`;

/** resources/samples' Contents, opened at its address, so the story starts there. */
const atSamples = { address: demoAddress("d", "samples", "resources/samples") };

/**
 * Files dragged over a closed folder in the Explorer: the folder and what shows inside it are
 * highlighted, and it opens once the pointer has stayed half a second.
 */
export const DropOntoExplorerFolder: Story = {
  decorators: [withUploads],
  parameters: { demoHandlers: uploadAnswers },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const explorer = await canvas.findByRole("navigation", { name: "Explorer" }, loaded);
    const inbox = await within(explorer).findByRole("button", { name: "inbox" }, loaded);
    dragFiles("dragenter", inbox, "notes.txt");
    dragFiles("dragover", inbox, "notes.txt");
    await waitFor(() => expect(explorer.querySelector(".nido-drop-target")).not.toBeNull());
    await expect(
      await within(explorer).findByRole("button", { name: "quick-note.md" }, loaded),
    ).toBeVisible();
    dragFiles("dragleave", inbox, "notes.txt");
    await waitFor(() => expect(explorer.querySelector(".nido-drop-target")).toBeNull());
  },
};

/** Files dragged over Contents: the folder shown is highlighted, and a label says where they'd go. */
export const DropOntoContents: Story = {
  args: atSamples,
  decorators: [withUploads],
  parameters: { demoHandlers: uploadAnswers },
  play: async ({ canvasElement }) => {
    const card = await within(canvasElement).findByRole("link", { name: "photo.png" }, loaded);
    dragFiles("dragenter", card, "notes.txt");
    dragFiles("dragover", card, "notes.txt");
    await expect(await within(document.body).findByText("Upload to “samples”")).toBeVisible();
    dragFiles("dragleave", card, "notes.txt");
    await waitFor(() =>
      expect(within(document.body).queryByText("Upload to “samples”")).toBeNull(),
    );
  },
};

/**
 * Files dragged over an open Page: the page is highlighted, and a label says they'd upload into the
 * Page's folder. Dropped, they upload there, and the Page doesn't change.
 */
export const DropOntoPage: Story = {
  args: { address: demoAddress("p", "quick-note-md", "inbox/quick-note.md") },
  decorators: [withUploads],
  parameters: { demoHandlers: uploadAnswers },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const text = await canvas.findByText("A note without frontmatter.", {}, loaded);
    dragFiles("dragenter", text, "report.txt");
    dragFiles("dragover", text, "report.txt");
    await expect(await within(document.body).findByText("Upload to “inbox”")).toBeVisible();
    dragFiles("drop", text, "report.txt");
    await waitFor(() => expect(within(document.body).queryByText("Upload to “inbox”")).toBeNull());
    await expect(text).toHaveTextContent(/^A note without frontmatter\.$/);
  },
};

/**
 * Once dropped files have uploaded, the Explorer shows them, their folders open, tinted a moment
 * as a drop target is, while the page stays on what was open. The tint fades about 2 seconds later.
 */
export const DropUploadShowsInExplorer: Story = {
  args: atSamples,
  decorators: [withUploads],
  parameters: { demoHandlers: uploadAnswers },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = await canvas.findByRole("link", { name: "photo.png" }, loaded);
    dragFiles("dragenter", card, "report.txt");
    dragFiles("dragover", card, "report.txt");
    dragFiles("drop", card, "report.txt");
    // Stories show no toasts: the upload is done once the row shows tinted.
    const explorer = canvas.getByRole("navigation", { name: "Explorer" });
    const tinted = () =>
      within(explorer)
        .queryByRole("button", { name: "notes.txt" })
        ?.closest(".nido-just-uploaded") ?? null;
    await waitFor(() => expect(tinted()).not.toBeNull(), { timeout: 10_000 });
    await waitFor(() => expect(tinted()).toBeNull(), { timeout: 5000 });
    await expect(canvas.getByRole("heading", { name: "samples" })).toBeVisible();
  },
};

/**
 * On a phone, an upload switches the left panel to the Explorer without opening it, and what landed
 * stays tinted until the panel opens; the tint fades about 2 seconds after that.
 */
export const UploadShowsInExplorerOnPhone: Story = {
  args: atSamples,
  globals: { viewport: { value: "phone" } },
  decorators: [withUploads],
  parameters: { demoHandlers: uploadAnswers },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Add" }, loaded));
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "Upload files" }),
    );
    const input = document.querySelector<HTMLInputElement>('[data-testid="upload-files-input"]')!;
    const transfer = new DataTransfer();
    transfer.items.add(new File(["report"], "report.txt"));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    // Longer than the tint lasts once seen, with the panel still closed.
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await userEvent.click(canvas.getByRole("button", { name: "Open left panel" }));
    const explorer = await within(document.body).findByRole(
      "navigation",
      { name: "Explorer" },
      loaded,
    );
    const tinted = () =>
      within(explorer)
        .queryByRole("button", { name: "notes.txt" })
        ?.closest(".nido-just-uploaded") ?? null;
    await waitFor(() => expect(tinted()).not.toBeNull(), loaded);
    await waitFor(() => expect(tinted()).toBeNull(), { timeout: 5000 });
  },
};

/** Opens quick-note.md's details from its More actions menu in inbox. */
async function openQuickNoteDetails(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByRole("link", { name: "inbox" }, loaded));
  await userEvent.click(
    // The card's, in the main panel: the Explorer's row has one too.
    await within(mainPanel(canvasElement)).findByRole(
      "button",
      { name: "More actions for quick-note.md" },
      loaded,
    ),
  );
  await userEvent.click(
    await within(document.body).findByRole("menuitem", { name: "View details" }),
  );
}

/**
 * The right panel shows Details beside the page at the width saved in this browser. The toggle
 * keeps focus when you close the right panel. Reopening it restores the same width.
 */
export const ItemDetails: Story = {
  beforeEach: () => localStorage.removeItem("nido.rightPanel.width"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await openQuickNoteDetails(canvasElement);
    const details = await canvas.findByRole("complementary", { name: "Right panel" });
    await expect(within(details).getByRole("heading", { name: "quick-note.md" })).toBeVisible();
    await expect(
      within(details).getByRole("button", { name: "Copy path inbox/quick-note.md" }),
    ).toBeVisible();
    // Beside the page, which still takes clicks.
    await expect(within(document.body).queryByRole("dialog")).toBeNull();
    await expect(document.body.style.pointerEvents).toBe("");

    // The menu gives focus back to its button a moment after it's gone. Focused before then, the
    // edge loses focus to the button, and the arrow keys with it.
    await waitFor(() =>
      expect(
        within(mainPanel(canvasElement)).getByRole("button", {
          name: "More actions for quick-note.md",
        }),
      ).toHaveFocus(),
    );
    const edge = within(details).getByRole("separator", { name: "Right panel width" });
    edge.focus();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    // With reduced motion every change still takes 1ms, so the width settles a moment later.
    await waitFor(() =>
      expect(details.getBoundingClientRect().width).toBe(SIDE_PANEL_WIDTH.right.initial + 32),
    );

    await userEvent.click(within(details).getByRole("button", { name: "Close right panel" }));
    await expect(canvas.queryByRole("complementary", { name: "Right panel" })).toBeNull();
    await expect(canvas.getByRole("button", { name: "Open right panel" })).toHaveFocus();

    // Another item's details open at the same width, as they do after a reload.
    await userEvent.click(canvas.getByRole("button", { name: "More actions" }));
    await userEvent.click(
      await within(document.body).findByRole("menuitem", { name: "View details" }),
    );
    const again = await canvas.findByRole("complementary", { name: "Right panel" });
    await expect(within(again).getByRole("heading", { name: "inbox" })).toBeVisible();
    await expect(again.getBoundingClientRect().width).toBe(SIDE_PANEL_WIDTH.right.initial + 32);
    await expect(localStorage.getItem("nido.rightPanel.width")).toBe(
      String(SIDE_PANEL_WIDTH.right.initial + 32),
    );
  },
};

/**
 * "View details" shows its item until another tab shows. Back on its tab, Details shows that
 * tab's own item.
 */
export const PickedDetailsLapse: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await openQuickNoteDetails(canvasElement);
    const panel = await canvas.findByRole("complementary", { name: "Right panel" }, loaded);
    await expect(
      await within(panel).findByRole("heading", { name: "quick-note.md" }, loaded),
    ).toBeVisible();
    // Up to the Nest top, then back into inbox.
    const breadcrumb = await canvas.findByRole("navigation", { name: "Breadcrumb" }, loaded);
    await userEvent.click(within(breadcrumb).getByRole("link", { name: "Personal" }));
    await expect(
      await within(panel).findByRole("heading", { name: "Personal" }, loaded),
    ).toBeVisible();
    await userEvent.click(await canvas.findByRole("link", { name: "inbox" }, loaded));
    await expect(
      await within(panel).findByRole("heading", { name: "inbox" }, loaded),
    ).toBeVisible();
  },
};

const WIDER_THAN_WINDOW = 3000;

/**
 * If the saved panel widths exceed the available space, both side panels shrink to leave
 * room for the main panel. They regain their saved widths when the window grows.
 */
export const PanelsAtTheirWidest: Story = {
  globals: { viewport: { value: "desktop" } },
  beforeEach: () => {
    // Start with saved widths larger than the window.
    localStorage.setItem("nido.leftPanel.width", String(WIDER_THAN_WINDOW));
    localStorage.setItem("nido.rightPanel.width", String(WIDER_THAN_WINDOW));
    return () => {
      localStorage.removeItem("nido.leftPanel.width");
      localStorage.removeItem("nido.rightPanel.width");
    };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await openQuickNoteDetails(canvasElement);
    const right = await canvas.findByRole("complementary", { name: "Right panel" });
    const left = canvas.getByRole("complementary", { name: "Left panel" });
    // Reserve the same minimum width for the main panel as for either side panel.
    await waitFor(() =>
      expect(
        mainPanel(canvasElement).parentElement!.getBoundingClientRect().width,
      ).toBeGreaterThanOrEqual(PANEL_MIN_WIDTH - 1),
    );
    // With reduced motion, flex-shrink takes 1 ms to go from 0 to 1 as the right panel opens.
    // The panel can already be visible at its full saved width before it starts to shrink.
    await waitFor(() => {
      expect(left.getBoundingClientRect().width).toBeLessThan(WIDER_THAN_WINDOW);
      expect(right.getBoundingClientRect().width).toBeLessThan(WIDER_THAN_WINDOW);
    });
    await expect(right.getBoundingClientRect().width).toBeGreaterThanOrEqual(PANEL_MIN_WIDTH);
    await expect(
      within(right).getByRole("separator", { name: "Right panel width" }),
    ).toHaveAttribute("aria-valuenow", String(WIDER_THAN_WINDOW));

    // An edge moved now moves from where it's drawn, and only it moves.
    const width = (element: HTMLElement) => element.getBoundingClientRect().width;
    const near = (actual: number, expected: number) =>
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1);
    const before = { left: width(left), right: width(right) };
    // A plain click on an edge moves nothing.
    const leftEdge = within(left).getByRole("separator", { name: "Left panel width" });
    const at = leftEdge.getBoundingClientRect().left + 6;
    fireEvent.pointerDown(leftEdge, { button: 0, clientX: at });
    fireEvent.pointerUp(leftEdge, { button: 0, clientX: at });
    await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
    near(width(left), before.left);
    near(width(right), before.right);
    within(right).getByRole("separator", { name: "Right panel width" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => near(width(right), before.right - 16));
    near(width(left), before.left);
    // Widening takes back only the main panel's room to spare.
    await userEvent.keyboard("{ArrowLeft}");
    await waitFor(() => near(width(right), before.right));
    await userEvent.keyboard("{ArrowLeft}");
    await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
    near(width(right), before.right);
    near(width(left), before.left);

    // A drag narrows the left panel by as much as the pointer moves.
    const edge = within(left).getByRole("separator", { name: "Left panel width" });
    const x = edge.getBoundingClientRect().left + 6;
    fireEvent.pointerDown(edge, { button: 0, clientX: x });
    fireEvent.pointerMove(edge, { clientX: x - 20 });
    fireEvent.pointerMove(edge, { clientX: x - 40 });
    await waitFor(() => near(width(left), before.left - 40));
    fireEvent.pointerUp(edge, { button: 0, clientX: x - 40 });
    await waitFor(() => near(width(left), before.left - 40));
    near(width(right), before.right);
  },
};

/** On a phone, details slide in over the page from the right edge, and Escape closes them. */
export const ItemDetailsOnPhone: Story = {
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await openQuickNoteDetails(canvasElement);
    const details = await body.findByRole("dialog", { name: "Right panel" });
    await expect(within(details).getByRole("heading", { name: "quick-note.md" })).toBeVisible();
    await waitFor(
      () => expect(Math.round(details.getBoundingClientRect().right)).toBe(window.innerWidth),
      slidesAway,
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull(), slidesAway);
    // The menu item that opened them is gone, so focus goes to the page.
    await expect(mainPanel(canvasElement)).toHaveFocus();
  },
};

/**
 * The left panel starts with “Close left panel” above the activity bar. When you close the panel,
 * the button becomes “Open left panel” and keeps its position and focus. The bar stays visible.
 */
export const SidebarCollapsed: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const close = await canvas.findByRole("button", { name: "Close left panel" }, loaded);
    const panel = canvas.getByRole("complementary");
    await expect(panel.querySelector("button")).toBe(close);
    const closeAt = corner(close);
    await expect(close.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      within(panel).getByRole("tablist", { name: "Left panel views" }).getBoundingClientRect().top,
    );

    await userEvent.click(close);
    const open = canvas.getByRole("button", { name: "Open left panel" });
    await expect(open).toBeVisible();
    await expect(corner(open)).toEqual(closeAt);
    await expect(open).toHaveFocus();
    await expect(canvas.getByRole("tablist", { name: "Left panel views" })).toBeVisible();
    const back = canvas.getByRole("button", { name: "Go back" });
    await expect(open.compareDocumentPosition(back)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await userEvent.click(open);
    await expect(corner(await canvas.findByRole("button", { name: "Close left panel" }))).toEqual(
      closeAt,
    );
  },
};

/** Where `element`'s top left corner is, to the pixel. */
const corner = (element: Element) => {
  const box = element.getBoundingClientRect();
  return { left: Math.round(box.left), top: Math.round(box.top) };
};

/** Both panels are closed. Their activity bars stay visible with no icon selected. */
export const ClosedPanelsKeepTheirBars: Story = {
  beforeEach: () => {
    forgetTabs();
    localStorage.setItem("nido.leftPanel.open", "false");
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = await canvas.findByRole("heading", { name: "Personal" }, loaded);
    const left = canvas.getByRole("tablist", { name: "Left panel views" });
    const right = canvas.getByRole("tablist", { name: "Right panel views" });
    await expect(canvas.queryByRole("complementary")).toBeNull();
    await expect(within(left).queryByRole("tab", { selected: true })).toBeNull();
    await expect(within(right).queryByRole("tab", { selected: true })).toBeNull();

    // An icon opens the panel on its list. The page and focus stay where they are.
    const pages = within(left).getByRole("tab", { name: "Pages" });
    await userEvent.click(pages);
    const panel = await canvas.findByRole("complementary", { name: "Left panel" });
    await expect(within(panel).getByRole("tab", { name: "Pages" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(within(panel).getByRole("tab", { name: "Pages" })).toHaveFocus();
    await expect(page).toBeVisible();
    await expect(openTabs(canvasElement).map((tab) => tab.textContent)).toEqual(["Personal"]);
    // Another icon only changes the list.
    await userEvent.click(within(panel).getByRole("tab", { name: "Projects" }));
    await expect(await within(panel).findByRole("navigation", { name: "Projects" })).toBeVisible();
    await expect(page).toBeVisible();

    // The icon of the list that's showing closes the panel, and the next click opens it again.
    await userEvent.click(within(panel).getByRole("tab", { name: "Projects" }));
    await waitFor(() => expect(canvas.queryByRole("complementary")).toBeNull());
    const projects = within(canvas.getByRole("tablist", { name: "Left panel views" })).getByRole(
      "tab",
      { name: "Projects" },
    );
    await expect(projects).toHaveAttribute("aria-selected", "false");
    await expect(projects).toHaveFocus();
    await userEvent.click(projects);
    await expect(await canvas.findByRole("navigation", { name: "Projects" })).toBeVisible();
    await expect(page).toBeVisible();
    await expect(openTabs(canvasElement).map((tab) => tab.textContent)).toEqual(["Personal"]);
  },
};

/** Maximizing the main panel hides both activity bars. Restore brings them back. */
export const MaximizeHidesClosedBars: Story = {
  beforeEach: () => {
    forgetTabs();
    localStorage.setItem("nido.leftPanel.open", "false");
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await findMainMaximize(canvasElement);
    const right = canvas.getByRole("tablist", { name: "Right panel views" });
    // The right panel opens from its icon too, and Maximize takes both bars away.
    await userEvent.click(await within(right).findByRole("tab", { name: "Details" }, loaded));
    await canvas.findByRole("complementary", { name: "Right panel" });
    await userEvent.click(canvas.getByRole("button", { name: "Close right panel" }));
    await userEvent.click(await findMainMaximize(canvasElement));
    await expect(canvas.queryByRole("tablist", { name: "Left panel views" })).toBeNull();
    await expect(canvas.queryByRole("tablist", { name: "Right panel views" })).toBeNull();
    await userEvent.click(mainMaximizePressed(canvasElement));
    await expect(canvas.getByRole("tablist", { name: "Left panel views" })).toBeVisible();
    await expect(canvas.getByRole("tablist", { name: "Right panel views" })).toBeVisible();
  },
};

/**
 * On tablets, both bars stay beside the page. Each panel opens over its own bar with the icons in
 * the same positions. Press Escape or choose the current view again to close it.
 */
export const BarsOnTablet: Story = {
  globals: { viewport: { value: "tablet" } },
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await canvas.findByRole("heading", { name: "Personal" }, loaded);
    for (const [side, icon] of [
      ["left", "Pages"],
      ["right", "Details"],
    ] as const) {
      const bar = canvas.getByRole("tablist", {
        name: side === "left" ? "Left panel views" : "Right panel views",
      });
      const closedIcon = await within(bar).findByRole("tab", { name: icon }, loaded);
      const at = corner(closedIcon);
      const toggleAt = corner(canvas.getByRole("button", { name: `Open ${side} panel` }));
      await userEvent.click(closedIcon);
      const panel = await body.findByRole("dialog", {
        name: side === "left" ? "Left panel" : "Right panel",
      });
      const openIcon = within(panel).getByRole("tab", { name: icon });
      await expect(openIcon).toHaveAttribute("aria-selected", "true");
      await waitFor(() => expect(corner(openIcon)).toEqual(at), slidesAway);
      await expect(
        corner(within(panel).getByRole("button", { name: `Close ${side} panel` })),
      ).toEqual(toggleAt);
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(body.queryByRole("dialog")).toBeNull(), slidesAway);
      // The icon of the view that's showing closes it too.
      await userEvent.click(closedIcon);
      const again = await body.findByRole("dialog", {
        name: side === "left" ? "Left panel" : "Right panel",
      });
      await userEvent.click(within(again).getByRole("tab", { name: icon }));
      await waitFor(() => expect(body.queryByRole("dialog")).toBeNull(), slidesAway);
      await expect(openTabs(canvasElement).map((tab) => tab.textContent)).toEqual(["Personal"]);
    }
  },
};

/** Widening one panel as far as possible preserves the saved width of the closed panel. */
export const ClosedPanelKeepsItsWidth: Story = {
  beforeEach: () => {
    localStorage.setItem("nido.rightPanel.width", "500");
    return () => {
      localStorage.removeItem("nido.leftPanel.width");
      localStorage.removeItem("nido.rightPanel.width");
    };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const panel = await canvas.findByRole("complementary", { name: "Left panel" }, loaded);
    within(panel).getByRole("separator", { name: "Left panel width" }).focus();
    const main = mainPanel(canvasElement).parentElement!;
    await userEvent.keyboard("{End}");
    await waitFor(() =>
      expect(Math.round(main.getBoundingClientRect().width)).toBe(PANEL_MIN_WIDTH),
    );
    // Now the main panel has no room to spare.
    await userEvent.keyboard("{ArrowRight}");
    await expect(localStorage.getItem("nido.rightPanel.width")).toBe("500");
  },
};

/** On a phone the sidebar starts closed, and opens over the page until something is chosen. */
export const SidebarOverlay: Story = {
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const opener = await canvas.findByRole("button", { name: "Open left panel" }, loaded);
    await expect(canvas.queryByRole("complementary")).toBeNull();
    // A closed panel has no bar here.
    await expect(canvas.queryByRole("tablist", { name: "Left panel views" })).toBeNull();
    await expect(canvas.queryByRole("tablist", { name: "Right panel views" })).toBeNull();

    // It fills the screen, with Close first, where the opener is.
    const openerAt = corner(opener);
    await userEvent.click(opener);
    const overlay = await body.findByRole("dialog", { name: "Left panel" });
    await expect(overlay).toBeVisible();
    await waitFor(
      () => expect(Math.round(overlay.getBoundingClientRect().width)).toBe(window.innerWidth),
      slidesAway,
    );
    const close = within(overlay).getByRole("button", { name: "Close left panel" });
    await expect(overlay.querySelector("button")).toBe(close);
    await waitFor(() => expect(corner(close)).toEqual(openerAt), slidesAway);
    await expect(close).toHaveFocus();

    // Escape closes it, and focus goes back to the opener. The panel slides away first, which can
    // take over a second on a busy machine.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull(), slidesAway);
    await expect(opener).toHaveFocus();

    // Opening an item closes it and shows the item.
    await userEvent.click(opener);
    const panel = await body.findByRole("dialog", { name: "Left panel" });
    await userEvent.click(await within(panel).findByRole("button", { name: "inbox" }, loaded));
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull(), slidesAway);
    await expect(await canvas.findByRole("heading", { name: "inbox" }, loaded)).toBeVisible();

    // Maximize closes it, and Restore doesn't bring it back.
    await userEvent.click(opener);
    await body.findByRole("dialog", { name: "Left panel" });
    await maximizeShortcut();
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull(), slidesAway);
    await maximizeShortcut();
    await expect(mainMaximize(canvasElement)).toHaveAttribute("aria-pressed", "false");
    await expect(body.queryByRole("dialog")).toBeNull();

    // Left open, to show it. Maximize took the opener away, so this is a new one.
    await userEvent.click(canvas.getByRole("button", { name: "Open left panel" }));
    await expect(await body.findByRole("dialog", { name: "Left panel" })).toBeVisible();
  },
};

/**
 * On a phone, a swipe from left to right across the page opens the sidebar, and one from right to
 * left across it closes it.
 */
export const SidebarSwipe: Story = {
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const title = await canvas.findByRole("heading", { name: "Personal" }, loaded);

    // From right to left does nothing.
    swipe(title, -120);
    await expect(body.queryByRole("dialog")).toBeNull();
    swipe(title, 120);
    const panel = await body.findByRole("dialog", { name: "Left panel" });
    await expect(panel).toBeVisible();

    swipe(panel, -120);
    // The panel slides away, which can take over a second on a busy machine.
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull(), slidesAway);
    await expect(canvas.getByRole("button", { name: "Open left panel" })).toHaveFocus();
  },
};

/** Swipes one finger `by` pixels sideways (to the right when positive) from `element`'s middle. */
function swipe(element: Element, by: number) {
  const box = element.getBoundingClientRect();
  const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
  const at = (dx: number) =>
    new Touch({ identifier: 1, target: element, clientX: x + dx, clientY: y });
  const send = (type: string, touch: Touch, down: boolean) =>
    element.dispatchEvent(
      new TouchEvent(type, {
        bubbles: true,
        cancelable: true,
        touches: down ? [touch] : [],
        changedTouches: [touch],
      }),
    );
  send("touchstart", at(0), true);
  for (let step = 1; step <= 5; step++) send("touchmove", at((by * step) / 5), true);
  send("touchend", at(by), false);
}

export const Projects: Story = {
  args: { address: `/n/${demoNestParam}/projects` },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("heading", { name: "Projects" }, loaded)).toBeVisible();
    await expect(
      await canvas.findByRole("link", { name: "General Project" }, loaded),
    ).toBeVisible();
  },
};

/**
 * A chat in its own tab, named after it: your message as a bubble, and the agent's reply streaming
 * in under it as plain text. The demo opens a chat at its start, so its recorded reply plays.
 */
export const Chat: Story = {
  args: { address: `/n/${demoNestParam}/chats/CONV-000000000000000000000001` },
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("pong", {}, { timeout: 15_000 })).toBeVisible();
    const bubble = canvas.getByText("Say pong, please", { selector: "p" });
    await expect(bubble).toBeVisible();
    // The bubble sits on the right of the column, the reply on its left.
    const reply = canvas.getByText("pong");
    await expect(bubble.getBoundingClientRect().left).toBeGreaterThan(
      reply.getBoundingClientRect().left,
    );
    await waitFor(() =>
      expect(openTabs(canvasElement).map((tab) => tab.textContent)).toEqual(["Say pong, please"]),
    );
  },
};

/** The same chat on a phone: the column takes the whole width. */
export const ChatOnPhone: Story = {
  ...Chat,
  globals: { viewport: { value: "phone" } },
};

/**
 * A chat whose agent asks before it edits a file: the request waits in a card above the message
 * box, with Allow once and Deny, and the step's row says "Waiting for permission".
 */
export const ChatAsking: Story = {
  args: { address: `/n/${demoNestParam}/chats/CONV-000000000000000000000005` },
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = await canvas.findByRole("region", { name: "Permission request" }, loaded);
    await expect(within(card).getByRole("button", { name: "Allow once" })).toBeVisible();
    await expect(within(card).getByRole("button", { name: "Deny" })).toBeVisible();
    // The status line above the box says it too, so the row is found among the reply's steps.
    const waiting = canvas
      .getAllByText("Waiting for permission")
      .map((words) => words.closest("li"))
      .find((row) => row !== null);
    await expect(waiting).toHaveTextContent("Waiting for permissionEdit .env");
    await expect(canvas.queryByText("Editing")).toBeNull();
  },
};

/** The same chat on a phone: the two buttons share the card's width. */
export const ChatAskingOnPhone: Story = {
  ...ChatAsking,
  globals: { viewport: { value: "phone" } },
};

/**
 * A chat whose request was allowed once: a record row stays where it was answered, after the
 * reply's two steps, "Read answer.ts" and "Edited .env", each with its check.
 */
export const ChatAnswered: Story = {
  args: { address: `/n/${demoNestParam}/chats/CONV-000000000000000000000002` },
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Allowed once:", {}, loaded)).toBeVisible();
    await expect(await canvas.findByText("done", {}, loaded)).toBeVisible();
    await expect(canvas.getByText("Edited")).toBeVisible();
    await expect(canvas.getAllByRole("img", { name: "Done" })).toHaveLength(2);
  },
};

/**
 * Two turns: a reply stopped early, then a reply that read a file and ran the tests, each step as
 * one quiet row with its time and a check.
 */
export const ChatSteps: Story = {
  args: { address: `/n/${demoNestParam}/chats/CONV-000000000000000000000004` },
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("The tests pass.", {}, loaded)).toBeVisible();
    await expect(canvas.getByText("Ran")).toBeVisible();
    await expect(canvas.getByText("bun test")).toBeVisible();
  },
};

/** The same chat on a phone. */
export const ChatStepsOnPhone: Story = {
  ...ChatSteps,
  globals: { viewport: { value: "phone" } },
};

/** The same chat on a phone. */
export const ChatAnsweredOnPhone: Story = {
  ...ChatAnswered,
  globals: { viewport: { value: "phone" } },
};

/**
 * This version of the demo chat ends when the edit is denied. Remove the final answer and
 * mark the denial as ending the turn. Only the earlier read counts toward the summary.
 */
const deniedAndStopped = (() => {
  const { timeline } = chatsAnswers.chats["CONV-000000000000000000000006"];
  return {
    ...timeline,
    items: timeline.items
      .filter((item) => item.kind !== "reply-text")
      .map((item) => (item.kind === "record" ? { ...item, endedTurn: true } : item)),
  };
})();

export const ChatDeniedAndStopped: Story = {
  args: { address: `/n/${demoNestParam}/chats/CONV-000000000000000000000006` },
  beforeEach: forgetTabs,
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () =>
        HttpResponse.json(deniedAndStopped),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Until the agents load, the note names the agent by its ID.
    const note = await canvas.findByText(/Fake agent stopped this reply/, {}, loaded);
    await expect(note).toBeVisible();
    await expect(note.closest("p")).toHaveTextContent(
      "Denied:Edit .env· Fake agent stopped this reply",
    );
    await expect(canvas.queryByText(/The edit was refused/)).toBeNull();
    // The denial stays visible while the read folds into the summary.
    await expect(canvas.getByRole("button", { name: /^Worked for .+, 1 step$/ })).toBeVisible();
    await expect(canvas.queryByText("Read")).toBeNull();
    await expect(canvas.queryByText("Edited")).toBeNull();
    await expect(canvas.queryByRole("img", { name: "Failed" })).toBeNull();
  },
};

/** The same chat on a phone. */
export const ChatDeniedAndStoppedOnPhone: Story = {
  ...ChatDeniedAndStopped,
  globals: { viewport: { value: "phone" } },
};

/**
 * A chat whose reply is Markdown, drawn like a Page: headings, lists, a quote, a table in a rounded
 * box, a code block with its language and Copy, a line, and a paragraph in Arabic that reads right
 * to left.
 */
export const ChatMarkdown: Story = {
  args: { address: `/n/${demoNestParam}/chats/CONV-000000000000000000000007` },
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(/^تم الإصلاح/, {}, { timeout: 15_000 })).toBeVisible();
    await expect(
      canvas.getByRole("heading", { level: 1, name: "Sign-in redirect fixed" }),
    ).toBeVisible();
    await expect(canvas.getByRole("table")).toBeVisible();
  },
};

/** The same chat on a phone: the table scrolls inside its box. */
export const ChatMarkdownOnPhone: Story = {
  ...ChatMarkdown,
  globals: { viewport: { value: "phone" } },
};

/**
 * A chat whose reply has code colored as in the editor: TypeScript, a shell command, and plain
 * text, which stays uncolored.
 */
export const ChatCode: Story = {
  args: { address: `/n/${demoNestParam}/chats/CONV-000000000000000000000008` },
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(/^Ran 12 tests/, {}, { timeout: 15_000 })).toBeVisible();
    // Each grammar loads on first use, so wait for the colors, not only the text.
    await waitFor(
      () => {
        const keyword = [
          ...canvasElement.querySelectorAll<HTMLElement>("[data-language=ts] span"),
        ].find((span) => span.textContent === "export");
        expect(keyword?.style.getPropertyValue("--sdm-c")).toBe("var(--syntax-keyword)");
      },
      { timeout: 15_000 },
    );
    await waitFor(
      () => {
        const comment = [
          ...canvasElement.querySelectorAll<HTMLElement>("[data-language=bash] span"),
        ].find((span) => span.textContent === "# keeps a copy");
        expect(comment?.style.getPropertyValue("--sdm-c")).toBe("var(--syntax-comment)");
      },
      { timeout: 15_000 },
    );
  },
};

/** The same chat on a phone: a long line scrolls inside its block. */
export const ChatCodeOnPhone: Story = {
  ...ChatCode,
  globals: { viewport: { value: "phone" } },
};

/**
 * A chat whose reply has code in languages the editor lacks, colored with the same variables:
 * Prisma, Vue and Liquid.
 */
export const ChatOtherCode: Story = {
  args: { address: `/n/${demoNestParam}/chats/CONV-000000000000000000000009` },
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("And the email:", {}, { timeout: 15_000 })).toBeVisible();
    // Shiki loads when the first such block appears, so wait for the colors, not only the text.
    const colorOf = (language: string, text: string) =>
      [...canvasElement.querySelectorAll<HTMLElement>(`[data-language=${language}] span`)]
        .find((span) => span.textContent === text)
        ?.style.getPropertyValue("--sdm-c");
    await waitFor(
      () => {
        expect(colorOf("prisma", "model")).toBe("var(--syntax-keyword)");
        expect(colorOf("vue", "template")).toBe("var(--syntax-tag)");
        expect(colorOf("liquid", "endif")).toBe("var(--syntax-keyword)");
      },
      { timeout: 15_000 },
    );
  },
};

/** The same chat on a phone. */
export const ChatOtherCodeOnPhone: Story = {
  ...ChatOtherCode,
  globals: { viewport: { value: "phone" } },
};

/**
 * The code chat, its reply a TypeScript block of 1,842 lines (over 50 KB) made of Nido's own syntax
 * files: the block shows its first 20 lines fading out, then "Show all 1,842 lines".
 */
function longCodeTimeline(after: string) {
  const source = [streamParserSource, highlightSource, languagesSource].join("\n").split("\n");
  const lines: string[] = [];
  while (lines.length < 1842) lines.push(...source);
  const code = lines.slice(0, 1842).join("\n");
  const { timeline } = chatsAnswers.chats["CONV-000000000000000000000008"];
  return {
    ...timeline,
    items: timeline.items.map((item) =>
      item.kind === "reply-text"
        ? {
            ...item,
            text: `Here is the whole parser file:\n\n\`\`\`ts\n${code}\n\`\`\`\n\n${after}`,
          }
        : item,
    ),
  };
}
const longCode = longCodeTimeline("The runner starts at the top.");

export const ChatLongCode: Story = {
  args: { address: `/n/${demoNestParam}/chats/CONV-000000000000000000000008` },
  beforeEach: forgetTabs,
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () => HttpResponse.json(longCode)),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("button", { name: "Show all 1,842 lines" }, { timeout: 15_000 }),
    ).toBeVisible();
    const lines = canvasElement.querySelectorAll('[data-streamdown="code-block-body"] code > span');
    await expect(lines).toHaveLength(20);
    // The first lines are colored like any other block.
    await waitFor(
      () => {
        const keyword = [
          ...canvasElement.querySelectorAll<HTMLElement>("[data-language=ts] span"),
        ].find((span) => span.textContent === "import");
        expect(keyword?.style.getPropertyValue("--sdm-c")).toBe("var(--syntax-keyword)");
      },
      { timeout: 15_000 },
    );
  },
};

/** The same chat on a phone. */
export const ChatLongCodeOnPhone: Story = {
  ...ChatLongCode,
  globals: { viewport: { value: "phone" } },
};

/** The long block opened, scrolled to its end, where "Show fewer lines" folds it back. */
export const ChatLongCodeOpened: Story = {
  ...ChatLongCode,
  parameters: {
    ...ChatLongCode.parameters,
    // axe over 1,842 colored lines (about 20,000 spans) takes longer than the story's time limit
    // on CI, even with the block excluded, since axe still reads the whole page. The same block,
    // folded, is checked in `ChatLongCode`.
    a11y: { test: "off" },
  },
  play: async (context) => {
    await ChatLongCode.play?.(context);
    const canvas = within(context.canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Show all 1,842 lines" }));
    const fewer = await canvas.findByRole("button", { name: "Show fewer lines" });
    await waitFor(() =>
      expect(
        context.canvasElement.querySelectorAll('[data-streamdown="code-block-body"] code > span'),
      ).toHaveLength(1842),
    );
    fewer.scrollIntoView({ block: "center" });
    await expect(fewer).toBeVisible();
    // A mouse click leaves no focus ring; the simulated click does, so drop it for the picture.
    fewer.blur();
  },
};

/** The same, on a phone. */
export const ChatLongCodeOpenedOnPhone: Story = {
  ...ChatLongCodeOpened,
  globals: { viewport: { value: "phone" } },
};

/**
 * The opened block with a long reply after it: "Show fewer lines" brings the folded block back
 * into view, rather than leaving the reader far below it.
 */
export const ChatLongCodeFoldedAgain: Story = {
  ...ChatLongCode,
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/chats/threads/:id/timeline", () =>
        HttpResponse.json(
          longCodeTimeline(
            Array.from({ length: 150 }, (_, i) => `Step ${i + 1} of the runner.`).join("\n\n"),
          ),
        ),
      ),
    ],
  },
  play: async (context) => {
    await ChatLongCodeOpened.play?.(context);
    const canvas = within(context.canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Show fewer lines" }));
    const show = await canvas.findByRole("button", { name: "Show all 1,842 lines" });
    await waitFor(() => {
      const block = context.canvasElement.querySelector<HTMLElement>(".nido-long-code");
      expect(block).not.toBeNull();
      // Rounding can leave the block’s top edge a fraction of a pixel above the viewport.
      expect(block?.getBoundingClientRect().top).toBeGreaterThan(-1);
      expect(show.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
    });
  },
};

export const NotFound: Story = {
  args: { address: `/n/${demoNestParam}/page/Gone-0190000000007000800000000000ffff` },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByRole("heading", { name: "Not found" }, loaded),
    ).toBeVisible();
  },
};

export const CloseTab: Story = {
  // Start from no saved tabs, so other stories' tabs don't change which tab shows.
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const modifier = isMacPlatform() ? "Meta" : "Control";
    await canvas.findByRole("tab", { name: "Personal" }, loaded);
    // One session, so the modifier stays held for the click.
    const user = userEvent.setup();
    await user.keyboard(`{${modifier}>}`);
    await user.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await user.keyboard(`{/${modifier}}`);
    const resources = await canvas.findByRole("tab", { name: "resources" }, loaded);
    await waitFor(() => expect(resources).toHaveAttribute("aria-selected", "true"));

    // The close button is the button after the tab.
    await userEvent.click(resources.nextElementSibling as HTMLElement);
    await expect(await canvas.findByRole("heading", { name: "Personal" }, loaded)).toBeVisible();
    await expect(canvas.queryByRole("tab", { name: "resources" })).toBeNull();
    const personal = canvas.getByRole("tab", { name: "Personal" });
    await expect(personal).toHaveAttribute("aria-selected", "true");
    await expect(personal).toHaveFocus();
    await expect(canvas.getByText("Closed “resources”")).toHaveAttribute("role", "status");
  },
};

/** `editor.tabAfterClose` at `row-order`, as set in settings.json. */
export const CloseTabInRowOrder: Story = {
  beforeEach: forgetTabs,
  decorators: [
    (Story) => (
      <SettingsContext.Provider
        value={{
          // Offline, so nothing here writes the setting.
          connection: "offline",
          ready: true,
          snapshot: {
            status: "ok",
            revision: "0".repeat(64),
            client: "web",
            values: { ...DEFAULT_SETTING_VALUES, "editor.tabAfterClose": "row-order" },
            sources: { ...DEFAULT_SETTING_SOURCES, "editor.tabAfterClose": "file" },
            issues: [],
          },
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const modifier = isMacPlatform() ? "Meta" : "Control";
    const personal = await canvas.findByRole("tab", { name: "Personal" }, loaded);
    const user = userEvent.setup();
    await user.keyboard(`{${modifier}>}`);
    await user.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await user.click(await canvas.findByRole("link", { name: "samples" }, loaded));
    await user.keyboard(`{/${modifier}}`);
    await canvas.findByRole("heading", { name: "samples" }, loaded);

    // Back to Personal: samples is the tab used last before it.
    await userEvent.click(personal);
    await canvas.findByRole("heading", { name: "Personal" }, loaded);

    // The tab to its right shows, not the one used last.
    await userEvent.click(personal.nextElementSibling as HTMLElement);
    await expect(await canvas.findByRole("heading", { name: "resources" }, loaded)).toBeVisible();
    await expect(openTabs(canvasElement).map((tab) => tab.textContent)).toEqual([
      "resources",
      "samples",
    ]);
    const resources = canvas.getByRole("tab", { name: "resources" });
    await expect(resources).toHaveAttribute("aria-selected", "true");
    await expect(resources).toHaveFocus();
  },
};

/** The empty panel's address while no tab is saved. */
export const NoTabs: Story = {
  args: { address: `/n/${demoNestParam}/no-tabs` },
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { name: "No open tabs" }, loaded),
    ).toBeVisible();
    await expect(openTabs(canvasElement)).toHaveLength(0);
    // Nothing closed to reopen.
    await expect(canvas.getByRole("button", { name: "Reopen closed tab" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Open Nest" })).toBeVisible();
  },
};

export const CloseLastTab: Story = {
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const personal = await canvas.findByRole("tab", { name: "Personal" }, loaded);
    const maximize = await findMainMaximize(canvasElement);
    // Back and Forward come before the tabs. Each tab has its own menu. The panel toggles sit above
    // the activity bars, and Maximize comes just before More actions in the page header.
    const rowButtons = [...personal.closest("header")!.querySelectorAll("button")].map((button) =>
      button.getAttribute("aria-label"),
    );
    await expect(rowButtons.slice(0, 2)).toEqual(["Go back", "Go forward"]);
    await expect(rowButtons).not.toContain("Open right panel");
    await expect(rowButtons).not.toContain("Maximize");
    const pageButtons = [...maximize.parentElement!.closest(".px-5")!.querySelectorAll("button")];
    await expect(pageButtons.slice(-2).map((button) => button.getAttribute("aria-label"))).toEqual([
      "Maximize",
      "More actions",
    ]);
    await userEvent.click(maximize);
    await expect(canvas.queryByRole("complementary")).toBeNull();

    // The empty panel shows, its title takes focus, and the layout is restored.
    await userEvent.click(personal.nextElementSibling as HTMLElement);
    const title = await canvas.findByRole("heading", { name: "No open tabs" }, loaded);
    await waitFor(() => expect(title).toHaveFocus());
    await expect(openTabs(canvasElement)).toHaveLength(0);
    // The empty panel has no row of its own, so no Maximize either.
    await expect(maximize).not.toBeInTheDocument();
    await expect(canvas.getByRole("complementary")).toBeVisible();
    await expect(canvas.getByText("Closed “Personal”")).toHaveAttribute("role", "status");

    // Open Nest, then the open Nest: its top folder shows in a tab.
    await userEvent.click(canvas.getByRole("button", { name: "Open Nest" }));
    await userEvent.click(await within(document.body).findByRole("menuitem", { name: "Personal" }));
    await expect(await canvas.findByRole("heading", { name: "Personal" }, loaded)).toBeVisible();
    await expect(await canvas.findByRole("tab", { name: "Personal" }, loaded)).toHaveAttribute(
      "aria-selected",
      "true",
    );
  },
};

export const CloseAllTabs: Story = {
  beforeEach: () => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("nido.tabs.")) localStorage.removeItem(key);
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(document.body);
    const modifier = isMacPlatform() ? "Meta" : "Control";
    const personal = await canvas.findByRole("tab", { name: "Personal" }, loaded);
    const user = userEvent.setup();
    await user.keyboard(`{${modifier}>}`);
    await user.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await user.click(await canvas.findByRole("link", { name: "samples" }, loaded));
    await user.keyboard(`{/${modifier}}`);
    await canvas.findByRole("tab", { name: "samples" }, loaded);

    // Closing the others from Personal's menu shows Personal.
    await userEvent.pointer({ keys: "[MouseRight]", target: personal });
    await userEvent.click(await page.findByRole("menuitem", { name: "Close other tabs" }));
    await expect(await canvas.findByRole("heading", { name: "Personal" }, loaded)).toBeVisible();
    await expect(openTabs(canvasElement).map((tab) => tab.textContent)).toEqual(["Personal"]);
    await waitFor(() => expect(personal).toHaveFocus());
    await expect(canvas.getByText("Closed 2 tabs")).toHaveAttribute("role", "status");

    await waitFor(() => expect(page.queryByRole("menu")).toBeNull());
    // Close all tabs, from the tab's menu, shows the empty panel.
    await userEvent.pointer({ keys: "[MouseRight]", target: personal });
    await userEvent.click(await page.findByRole("menuitem", { name: "Close all tabs" }));
    const title = await canvas.findByRole("heading", { name: "No open tabs" }, loaded);
    await waitFor(() => expect(title).toHaveFocus());
    await expect(openTabs(canvasElement)).toHaveLength(0);
    await expect(canvas.getByText("Closed “Personal”")).toHaveAttribute("role", "status");
  },
};

export const ReopenClosedTabs: Story = {
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(document.body);
    const modifier = isMacPlatform() ? "Meta" : "Control";
    const tabNames = () => openTabs(canvasElement).map((tab) => tab.textContent);
    await canvas.findByRole("tab", { name: "Personal" }, loaded);
    const user = userEvent.setup();
    await user.keyboard(`{${modifier}>}`);
    await user.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await user.click(await canvas.findByRole("link", { name: "samples" }, loaded));
    await user.keyboard(`{/${modifier}}`);
    await waitFor(() =>
      expect(canvas.getByRole("tab", { name: "samples" })).toHaveAttribute("aria-selected", "true"),
    );

    // All three close together, and the empty panel's button brings them all back, with samples,
    // shown when they closed, shown again and its tab focused.
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: canvas.getByRole("tab", { name: "samples" }),
    });
    await userEvent.click(await page.findByRole("menuitem", { name: "Close all tabs" }));
    await canvas.findByRole("heading", { name: "No open tabs" }, loaded);
    await userEvent.click(canvas.getByRole("button", { name: "Reopen closed tab" }));
    await expect(await canvas.findByRole("heading", { name: "samples" }, loaded)).toBeVisible();
    await expect(tabNames()).toEqual(["Personal", "resources", "samples"]);
    const samples = canvas.getByRole("tab", { name: "samples" });
    await expect(samples).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(samples).toHaveFocus());
    await expect(canvas.getByText("Reopened 3 tabs")).toHaveAttribute("role", "status");
  },
};

/** One tab closed, then reopened from a tab's menu, after which nothing is left to reopen. */
export const ReopenFromTabMenu: Story = {
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(document.body);
    const modifier = isMacPlatform() ? "Meta" : "Control";
    const tabNames = () => openTabs(canvasElement).map((tab) => tab.textContent);
    const personal = await canvas.findByRole("tab", { name: "Personal" }, loaded);
    const user = userEvent.setup();
    await user.keyboard(`{${modifier}>}`);
    await user.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await user.keyboard(`{/${modifier}}`);
    const resources = await canvas.findByRole("tab", { name: "resources" }, loaded);

    await userEvent.click(resources.nextElementSibling!);
    await waitFor(() => expect(tabNames()).toEqual(["Personal"]));
    await userEvent.pointer({ keys: "[MouseRight]", target: personal });
    await userEvent.click(await page.findByRole("menuitem", { name: "Reopen closed tab" }));
    await expect(await canvas.findByRole("heading", { name: "resources" }, loaded)).toBeVisible();
    await expect(tabNames()).toEqual(["Personal", "resources"]);
    await waitFor(() => expect(canvas.getByRole("tab", { name: "resources" })).toHaveFocus());
    await expect(canvas.getByText("Reopened “resources”")).toHaveAttribute("role", "status");

    await waitFor(() => expect(page.queryByRole("menu")).toBeNull());
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: canvas.getByRole("tab", { name: "resources" }),
    });
    await expect(await page.findByRole("menuitem", { name: "Reopen closed tab" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    // A context menu left open hides the rest of the page from screen readers.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(page.queryByRole("menu")).toBeNull());
  },
};

/** Alt+W and Alt+Shift+T, from the page and from the tabs row, as Option on a Mac too. */
export const CloseAndReopenWithKeys: Story = {
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const modifier = isMacPlatform() ? "Meta" : "Control";
    const tabNames = () => openTabs(canvasElement).map((tab) => tab.textContent);
    await canvas.findByRole("tab", { name: "Personal" }, loaded);
    const panel = mainPanel(canvasElement);
    const user = userEvent.setup();
    await user.keyboard(`{${modifier}>}`);
    await user.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await user.keyboard(`{/${modifier}}`);
    const resources = await canvas.findByRole("tab", { name: "resources" }, loaded);
    await waitFor(() => expect(resources).toHaveAttribute("aria-selected", "true"));

    // From the page, focus goes to the tab panel, not to a tab.
    panel.focus();
    await userEvent.keyboard("{Alt>}[KeyW]{/Alt}");
    await expect(await canvas.findByRole("heading", { name: "Personal" }, loaded)).toBeVisible();
    await expect(tabNames()).toEqual(["Personal"]);
    await expect(panel).toHaveFocus();
    await expect(canvas.getByText("Closed “resources”")).toHaveAttribute("role", "status");

    await userEvent.keyboard("{Alt>}{Shift>}[KeyT]{/Shift}{/Alt}");
    await expect(await canvas.findByRole("heading", { name: "resources" }, loaded)).toBeVisible();
    await expect(tabNames()).toEqual(["Personal", "resources"]);
    await expect(panel).toHaveFocus();
    await expect(canvas.getByText("Reopened “resources”")).toHaveAttribute("role", "status");

    // From the tabs row, focus goes to the tab shown next.
    canvas.getByRole("tab", { name: "resources" }).focus();
    await userEvent.keyboard("{Alt>}[KeyW]{/Alt}");
    await waitFor(() => expect(canvas.getByRole("tab", { name: "Personal" })).toHaveFocus());

    // The last tab shows the empty panel, whose title takes focus.
    await userEvent.keyboard("{Alt>}[KeyW]{/Alt}");
    const title = await canvas.findByRole("heading", { name: "No open tabs" }, loaded);
    await waitFor(() => expect(title).toHaveFocus());
    await userEvent.keyboard("{Alt>}{Shift>}[KeyT]{/Shift}{/Alt}");
    await expect(await canvas.findByRole("heading", { name: "Personal" }, loaded)).toBeVisible();
    await expect(tabNames()).toEqual(["Personal"]);
  },
};

/**
 * Alt+. and Alt+, (Option on a Mac): presses while Alt stays held go further back through the tabs
 * used last, and Back returns to where they started. From the page, focus goes to the tab panel.
 */
export const SwitchTabsWithKeys: Story = {
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const modifier = isMacPlatform() ? "Meta" : "Control";
    const heading = (name: string) => canvas.findByRole("heading", { name }, loaded);
    await canvas.findByRole("tab", { name: "Personal" }, loaded);
    const panel = mainPanel(canvasElement);
    const user = userEvent.setup();
    await user.keyboard(`{${modifier}>}`);
    await user.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await user.click(await canvas.findByRole("link", { name: "samples" }, loaded));
    await user.keyboard(`{/${modifier}}`);
    // Used last: samples, then resources, then Personal.
    await heading("samples");

    // Held, Alt goes on to the tab used before that; let go, the tab it stopped on is used last.
    panel.focus();
    await user.keyboard("{Alt>}[Period]");
    await expect(await heading("resources")).toBeVisible();
    await user.keyboard("[Period]{/Alt}");
    await expect(await heading("Personal")).toBeVisible();
    await expect(canvas.getByRole("tab", { name: "Personal" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(panel).toHaveFocus();

    // The whole switch is one step in history.
    await user.click(canvas.getByRole("button", { name: "Go back" }));
    await expect(await heading("samples")).toBeVisible();

    // One press goes back to the tab used before; Alt+, goes to the one used longest ago.
    await user.keyboard("{Alt>}[Period]{/Alt}");
    await expect(await heading("Personal")).toBeVisible();
    await user.keyboard("{Alt>}[Comma]{/Alt}");
    await expect(await heading("resources")).toBeVisible();
  },
};

/**
 * In an app window, Ctrl+W (⌘+W on a Mac) closes, Ctrl+Shift+T reopens, and Ctrl+Tab and
 * Ctrl+Shift+Tab switch, Control on a Mac too, going further back while Ctrl stays held. The Alt
 * keys keep working. With no tab open, Ctrl+W goes on to the window, which closes.
 */
export const AppWindowKeys: Story = {
  beforeEach: () => {
    forgetTabs();
    return inAppWindow();
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const primary = isMacPlatform() ? "Meta" : "Control";
    const heading = (name: string) => canvas.findByRole("heading", { name }, loaded);
    const tabNames = () => openTabs(canvasElement).map((tab) => tab.textContent);
    await canvas.findByRole("tab", { name: "Personal" }, loaded);
    const panel = mainPanel(canvasElement);
    const user = userEvent.setup();
    await user.keyboard(`{${primary}>}`);
    await user.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await user.click(await canvas.findByRole("link", { name: "samples" }, loaded));
    await user.keyboard(`{/${primary}}`);
    // Used last: samples, then resources, then Personal.
    await heading("samples");

    // Held, Ctrl goes on to the tab used before that; let go, the tab it stopped on is used last.
    panel.focus();
    await user.keyboard("{Control>}[Tab]");
    await expect(await heading("resources")).toBeVisible();
    await user.keyboard("[Tab]{/Control}");
    await expect(await heading("Personal")).toBeVisible();
    await expect(panel).toHaveFocus();
    // Ctrl+Shift+Tab goes to the tab used longest ago.
    await user.keyboard("{Control>}{Shift>}[Tab]{/Shift}{/Control}");
    await expect(await heading("resources")).toBeVisible();

    await user.keyboard(`{${primary}>}[KeyW]{/${primary}}`);
    await expect(await heading("Personal")).toBeVisible();
    await expect(tabNames()).toEqual(["Personal", "samples"]);
    await expect(canvas.getByText("Closed “resources”")).toHaveAttribute("role", "status");
    await user.keyboard(`{${primary}>}{Shift>}[KeyT]{/Shift}{/${primary}}`);
    await expect(await heading("resources")).toBeVisible();
    await expect(tabNames()).toEqual(["Personal", "resources", "samples"]);

    // The Alt keys keep working.
    await user.keyboard("{Alt>}[KeyW]{/Alt}");
    await expect(tabNames()).toEqual(["Personal", "samples"]);

    // Each key the page takes is cancelled, so the window stays open, until no tab is left.
    const cancelled: boolean[] = [];
    const record = (event: KeyboardEvent) => cancelled.push(event.defaultPrevented);
    window.addEventListener("keydown", record);
    try {
      await user.keyboard(`{${primary}>}[KeyW][KeyW]{/${primary}}`);
      const title = await canvas.findByRole("heading", { name: "No open tabs" }, loaded);
      await waitFor(() => expect(title).toHaveFocus());
      cancelled.length = 0;
      await user.keyboard(`{${primary}>}[KeyW]{/${primary}}`);
      await expect(cancelled).toEqual([false, false]);
    } finally {
      window.removeEventListener("keydown", record);
    }
  },
};

/**
 * Switching from a tab moves focus to the tab shown; from the sidebar, focus stays, and screen
 * readers hear the tab switched to.
 */
export const SwitchTabsKeepingFocus: Story = {
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const modifier = isMacPlatform() ? "Meta" : "Control";
    const heading = (name: string) => canvas.findByRole("heading", { name }, loaded);
    await canvas.findByRole("tab", { name: "Personal" }, loaded);
    const user = userEvent.setup();
    await user.keyboard(`{${modifier}>}`);
    await user.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await user.keyboard(`{/${modifier}}`);
    await heading("resources");

    // From a tab, focus goes to the tab shown.
    canvas.getByRole("tab", { name: "resources" }).focus();
    await user.keyboard("{Alt>}[Period]{/Alt}");
    await waitFor(() => expect(canvas.getByRole("tab", { name: "Personal" })).toHaveFocus());
    await expect(canvas.queryByText(/^Switched to/)).toBeNull();

    // From the sidebar, focus stays, and screen readers hear the tab switched to.
    const find = canvas.getByRole("button", { name: "Search" });
    find.focus();
    await user.keyboard("{Alt>}[Period]{/Alt}");
    await expect(await heading("resources")).toBeVisible();
    await expect(find).toHaveFocus();
    await expect(canvas.getByText("Switched to “resources”")).toHaveAttribute("role", "status");
  },
};

/** `editor.tabSwitchOrder` at `row-order`: Alt+. and Alt+, go along the tabs row, around its ends. */
export const SwitchTabsInRowOrder: Story = {
  beforeEach: forgetTabs,
  decorators: [
    (Story) => (
      <SettingsContext.Provider
        value={{
          // Offline, so nothing here writes the setting.
          connection: "offline",
          ready: true,
          snapshot: {
            status: "ok",
            revision: "0".repeat(64),
            client: "web",
            values: { ...DEFAULT_SETTING_VALUES, "editor.tabSwitchOrder": "row-order" },
            sources: { ...DEFAULT_SETTING_SOURCES, "editor.tabSwitchOrder": "file" },
            issues: [],
          },
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const modifier = isMacPlatform() ? "Meta" : "Control";
    const heading = (name: string) => canvas.findByRole("heading", { name }, loaded);
    await canvas.findByRole("tab", { name: "Personal" }, loaded);
    const user = userEvent.setup();
    await user.keyboard(`{${modifier}>}`);
    await user.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await user.click(await canvas.findByRole("link", { name: "samples" }, loaded));
    await user.keyboard(`{/${modifier}}`);
    await heading("samples");
    // Used last, resources would come next in most recent order.
    mainPanel(canvasElement).focus();
    await user.keyboard("{Alt>}[Period]{/Alt}");
    await expect(await heading("Personal")).toBeVisible();
    await user.keyboard("{Alt>}[Comma]{/Alt}");
    await expect(await heading("samples")).toBeVisible();
    await user.keyboard("{Alt>}[Comma]{/Alt}");
    await expect(await heading("resources")).toBeVisible();
  },
};

/**
 * Open tab limit at 2: a third tab closes the tab used longest ago. A reopen at the limit brings
 * it back, and closes the next tab used longest ago in its place.
 */
export const OpenTabLimit: Story = {
  decorators: [
    (Story) => (
      <SettingsContext.Provider
        value={{
          // Offline, so nothing here writes the setting.
          connection: "offline",
          ready: true,
          snapshot: {
            status: "ok",
            revision: "0".repeat(64),
            client: "web",
            values: { ...DEFAULT_SETTING_VALUES, "editor.tabLimit": 2 },
            sources: { ...DEFAULT_SETTING_SOURCES, "editor.tabLimit": "file" },
            issues: [],
          },
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(document.body);
    const modifier = isMacPlatform() ? "Meta" : "Control";
    const tabNames = () => openTabs(canvasElement).map((tab) => tab.textContent);
    await canvas.findByRole("tab", { name: "Personal" }, loaded);
    const user = userEvent.setup();
    await user.keyboard(`{${modifier}>}`);
    await user.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await user.click(await canvas.findByRole("link", { name: "samples" }, loaded));
    await user.keyboard(`{/${modifier}}`);
    await waitFor(() => expect(tabNames()).toEqual(["resources", "samples"]));
    await expect(canvas.getByText("Closed “Personal”")).toHaveAttribute("role", "status");

    await userEvent.pointer({
      keys: "[MouseRight]",
      target: canvas.getByRole("tab", { name: "samples" }),
    });
    await userEvent.click(await page.findByRole("menuitem", { name: "Reopen closed tab" }));
    await expect(await canvas.findByRole("heading", { name: "Personal" }, loaded)).toBeVisible();
    await expect(tabNames()).toEqual(["Personal", "samples"]);
    await expect(canvas.getByText("Reopened “Personal”. Closed “resources”")).toHaveAttribute(
      "role",
      "status",
    );
  },
};

const maximizeShortcut = () =>
  userEvent.keyboard(
    isMacPlatform() ? "{Meta>}[Backslash]{/Meta}" : "{Control>}[Backslash]{/Control}",
  );

export const Maximized: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const maximize = await findMainMaximize(canvasElement);
    await expect(canvas.getByRole("complementary")).toBeVisible();
    await userEvent.click(maximize);
    // One fixed name, and the pressed state says it's on.
    await expect(maximize).toHaveAttribute("aria-pressed", "true");
    await expect(canvas.queryByRole("complementary")).toBeNull();
    await expect(canvas.getByText("Maximized")).toHaveAttribute("role", "status");
    // By default the tabs row stays, and the sidebar's opener waits for Restore.
    await expect(canvas.getByRole("tablist", { name: "Open tabs" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Open left panel" })).toBeNull();

    // It stays on across tabs. Each page draws its own row, so its own Maximize too.
    await userEvent.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await expect(await canvas.findByRole("heading", { name: "resources" })).toBeVisible();
    await waitFor(() =>
      expect(mainMaximize(canvasElement)).toHaveAttribute("aria-pressed", "true"),
    );

    await userEvent.keyboard("{Escape}");
    await expect(mainMaximize(canvasElement)).toHaveAttribute("aria-pressed", "false");
    await expect(canvas.getByRole("complementary")).toBeVisible();
    await expect(canvas.getByText("Restored")).toHaveAttribute("role", "status");

    await maximizeShortcut();
    await expect(mainMaximize(canvasElement)).toHaveAttribute("aria-pressed", "true");
    await maximizeShortcut();
    await expect(mainMaximize(canvasElement)).toHaveAttribute("aria-pressed", "false");
  },
};

/** Escape that closes a dialog is the dialog's: the layout stays maximized. */
export const MaximizedEscapeClosesADialog: Story = {
  decorators: [
    (Story) => (
      <SettingsWindowProvider>
        <Story />
      </SettingsWindowProvider>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const maximize = await findMainMaximize(canvasElement);
    await userEvent.click(maximize);
    await expect(maximize).toHaveAttribute("aria-pressed", "true");

    await userEvent.keyboard(isMacPlatform() ? "{Meta>},{/Meta}" : "{Control>},{/Control}");
    const settings = await body.findByRole("dialog", { name: "Settings" });
    await waitFor(() =>
      expect(within(settings).getByRole("button", { name: "General" })).toHaveFocus(),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull());
    await expect(maximize).toHaveAttribute("aria-pressed", "true");
  },
};

function found<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Element not found");
  return value;
}
const top = (element: Element) => element.getBoundingClientRect().top;
const bottom = (element: Element) => element.getBoundingClientRect().bottom;

export const MaximizedHidingEverythingElse: Story = {
  decorators: [
    (Story) => (
      <SettingsContext.Provider
        value={{
          // Offline, so nothing here writes the setting.
          connection: "offline",
          ready: true,
          snapshot: {
            status: "ok",
            revision: "0".repeat(64),
            client: "web",
            values: { ...DEFAULT_SETTING_VALUES, "maximize.hide": "everything-else" },
            sources: { ...DEFAULT_SETTING_SOURCES, "maximize.hide": "file" },
            issues: [],
          },
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const maximize = await findMainMaximize(canvasElement);
    const title = await canvas.findByRole("heading", { name: "Personal" }, loaded);
    const tabsRow = found(canvas.getByRole("tablist", { name: "Open tabs" }).closest("header"));
    const itemRow = found(canvas.getByRole("navigation", { name: "Breadcrumb" }).parentElement);
    const panelTop = top(found(canvasElement.querySelector("main")));

    await userEvent.click(maximize);
    // Keyboard focus in the rows keeps them out. A mouse click leaves none; this synthetic one
    // does, so let go of it.
    maximize.blur();
    // Both rows slide out of sight, and the content takes their room.
    await waitFor(() => expect(bottom(itemRow)).toBeLessThanOrEqual(panelTop));
    await expect(bottom(tabsRow)).toBeLessThanOrEqual(panelTop);
    await expect(top(found(title.closest(".overflow-y-auto")))).toBe(panelTop);

    // The pointer at the top edge brings them back. Heading down into them while they slide in,
    // over the content still under them, keeps them; moving below them hides them again.
    const move = (target: EventTarget, clientY: number) =>
      target.dispatchEvent(
        new PointerEvent("pointermove", { clientY, pointerType: "mouse", bubbles: true }),
      );
    move(document, 0);
    move(title, panelTop + 20);
    await waitFor(() => expect(top(tabsRow)).toBe(panelTop));
    await expect(top(itemRow)).toBe(bottom(tabsRow));
    move(title, 300);
    await waitFor(() => expect(bottom(tabsRow)).toBeLessThanOrEqual(panelTop));

    // A tab's open menu keeps them, though the pointer moves down to it.
    move(document, 0);
    await waitFor(() => expect(top(tabsRow)).toBe(panelTop));
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: canvas.getByRole("tab", { name: "Personal" }),
    });
    const menu = await within(document.body).findByRole("menu", {
      name: "Actions for Personal tab",
    });
    move(menu, 300);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await expect(top(tabsRow)).toBe(panelTop);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
    await expect(maximize).toHaveAttribute("aria-pressed", "true");
    // The menu gives keyboard focus back to the tab, which keeps the rows out; let go of it.
    found(canvas.getByRole("tab", { name: "Personal" })).blur();
    move(title, 300);
    await waitFor(() => expect(bottom(tabsRow)).toBeLessThanOrEqual(panelTop));

    // On touch, a swipe down from the top edge does the same, and a tap elsewhere hides them.
    const touch = (clientY: number) => new Touch({ identifier: 1, target: title, clientY });
    document.dispatchEvent(new TouchEvent("touchstart", { touches: [touch(4)] }));
    document.dispatchEvent(new TouchEvent("touchmove", { touches: [touch(60)] }));
    await waitFor(() => expect(top(tabsRow)).toBe(panelTop));
    await expect(getComputedStyle(document.documentElement).overscrollBehaviorY).toBe("none");
    title.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
    await waitFor(() => expect(bottom(tabsRow)).toBeLessThanOrEqual(panelTop));

    await userEvent.keyboard("{Escape}");
    await expect(maximize).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(top(tabsRow)).toBe(panelTop));
    await expect(top(itemRow)).toBe(bottom(tabsRow));
  },
};

/** The Trash story's "now", in local time, so "yesterday" is the same day in any time zone. */
const TRASH_NOW = new Date(2026, 11, 14, 15, 0).getTime();

/** Holds `Date.now()` and `new Date()` at `TRASH_NOW` during the story, and lets the clock go after. */
const holdTrashClock = () => {
  const RealDate = Date;
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length === 0 ? [TRASH_NOW] : args, newTarget),
    get: (target, key, receiver) =>
      key === "now" ? () => TRASH_NOW : Reflect.get(target, key, receiver),
  });
  return () => {
    globalThis.Date = RealDate;
  };
};

/** Yesterday at 10:00: "Yesterday, 10:00 AM" is the widest text “Moved to trash” shows. */
const yesterdayAtTen = () => new Date(2026, 11, 13, 10, 0);

/** A trashed file with a long Original location, trashed at the widest date text. */
const longLocationEntry = (): TrashListItem => {
  const trashedAt = yesterdayAtTen();
  return {
    id: "0193a000-0000-7000-8000-0000000000e8",
    name: "logo-v2.png",
    path: "projects/brand/2026/spring-campaign/drafts/final-review/approved-by-everyone/logo-v2.png",
    kind: "file",
    role: null,
    chat: null,
    trashedAt: trashedAt.toISOString(),
    expiresAt: new Date(trashedAt.getTime() + 30 * 24 * 60 * 60_000).toISOString(),
    size: 184_000,
    items: null,
    pages: 0,
    projects: 0,
    damaged: false,
  };
};

/**
 * The Trash on a 1,280 px window, with the left panel open: a long location ends in "…", with the
 * full path on hover, and with the widest date the row still fits, Restore and its menu in view.
 */
export const TrashLongLocation: Story = {
  args: { address: `/n/${demoNestParam}/trash` },
  globals: { viewport: { value: "laptop" } },
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/trash", ({ params }) =>
        HttpResponse.json({
          nestId: params.nestId,
          retention: "30-days",
          entries: [longLocationEntry()],
        }),
      ),
    ],
  },
  // Held clock: a run that crosses midnight would otherwise show a plain date.
  beforeEach: () => {
    forgetTabs();
    return holdTrashClock();
  },
  play: async ({ canvasElement }) => {
    const table = await within(canvasElement).findByRole("table", { name: "Trash" }, loaded);
    const row = within(table).getAllByRole("row")[1]!;
    await expect(row).toHaveTextContent(/Yesterday, 10:00/);
    // The table fits its scroller, so Restore and the row's menu aren't scrolled out of view.
    const scroller = table.parentElement!;
    const edge = scroller.getBoundingClientRect().right;
    await expect(table.getBoundingClientRect().right).toBeLessThanOrEqual(edge + 0.5);
    for (const button of [
      within(row).getByRole("button", { name: "Restore logo-v2.png" }),
      within(row).getByRole("button", { name: "More actions" }),
    ]) {
      await expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
    }
    const path =
      "projects / brand / 2026 / spring-campaign / drafts / final-review / approved-by-everyone";
    const location = within(table).getByText(path);
    await expect(location).toHaveAttribute("title", path);
    await expect(location.scrollWidth).toBeGreaterThan(location.clientWidth);
  },
};
export const TrashLongLocationDark: Story = {
  ...TrashLongLocation,
  globals: { ...TrashLongLocation.globals, theme: "dark" },
};

/**
 * Choose “Open right panel” to see Details for the current tab. Details follows you when you switch
 * tabs. The toggle sits above the activity bar, to the right of Maximize. The browser remembers
 * whether the panel is open.
 */
export const RightPanelFollowsTheTab: Story = {
  beforeEach: forgetTabs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("heading", { name: "Personal" }, loaded);
    // Dimmed until the shown tab's item is known; it's drawn again once it isn't.
    const open = () => canvas.getByRole("button", { name: "Open right panel" });
    await waitFor(() => expect(open()).toBeEnabled(), loaded);
    await userEvent.click(open());
    const panel = await canvas.findByRole("complementary", { name: "Right panel" });
    await expect(await within(panel).findByRole("heading", { name: "Personal" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Open right panel" })).toBeNull();
    await expect(localStorage.getItem("nido.rightPanel.open")).toBe("true");

    const name = within(panel).getByRole("heading", { name: "Personal" });
    const maximize = within(panel).getByRole("button", { name: "Maximize" });
    const toggle = within(panel).getByRole("button", { name: "Close right panel" });
    await expect(name.getBoundingClientRect().right).toBeLessThanOrEqual(
      maximize.getBoundingClientRect().left,
    );
    await expect(maximize.getBoundingClientRect().right).toBeLessThanOrEqual(
      toggle.getBoundingClientRect().left,
    );
    await expect(top(maximize)).toBe(top(toggle));
    const views = within(panel).getByRole("tablist", { name: "Right panel views" });
    // The toggle is at the top of the activity bar, above the views, in the panel's outer corner.
    await expect(toggle.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      views.getBoundingClientRect().left,
    );
    await expect(toggle.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      views.getBoundingClientRect().top,
    );
    await expect(within(views).getByRole("tab", { name: "Details" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(Math.round(found(views.parentElement).getBoundingClientRect().right)).toBe(
      Math.round(panel.getBoundingClientRect().right),
    );

    // Another tab: Details follows it.
    await userEvent.click(await canvas.findByRole("link", { name: "resources" }, loaded));
    await expect(
      await within(panel).findByRole("heading", { name: "resources" }, loaded),
    ).toBeVisible();

    await userEvent.click(toggle);
    await expect(canvas.queryByRole("complementary", { name: "Right panel" })).toBeNull();
    await expect(localStorage.getItem("nido.rightPanel.open")).toBe("false");
    await expect(canvas.getByRole("button", { name: "Open right panel" })).toHaveFocus();
  },
};

/**
 * A tab with nothing for Details, such as the Trash: the right panel closes and its toggle dims,
 * until a tab with details shows and the panel comes back.
 */
export const NothingForDetails: Story = {
  beforeEach: () => {
    forgetTabs();
    localStorage.setItem("nido.rightPanel.open", "true");
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("complementary", { name: "Right panel" }, loaded);
    await userEvent.click(await canvas.findByRole("button", { name: "Trash" }, loaded));
    await waitFor(
      () => expect(canvas.queryByRole("complementary", { name: "Right panel" })).toBeNull(),
      loaded,
    );
    await expect(canvas.getByRole("button", { name: "Open right panel" })).toBeDisabled();
    // Its bar stays, without the Details icon, which would open nothing.
    const bar = canvas.getByRole("tablist", { name: "Right panel views" });
    await expect(within(bar).queryByRole("tab", { name: "Details" })).toBeNull();

    await userEvent.click(canvas.getByRole("button", { name: "inbox" }));
    const panel = await canvas.findByRole("complementary", { name: "Right panel" }, loaded);
    await expect(
      await within(panel).findByRole("heading", { name: "inbox" }, loaded),
    ).toBeVisible();
  },
};

/**
 * Each side panel's Maximize fills the window with it: the main panel and the other side panel
 * go, and so does its toggle, as Restore brings them back. The shortcut maximizes the side panel
 * with focus, and restores.
 */
export const MaximizeSidePanels: Story = {
  beforeEach: () => {
    forgetTabs();
    localStorage.setItem("nido.rightPanel.open", "true");
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const left = await canvas.findByRole("complementary", { name: "Left panel" }, loaded);
    const right = await canvas.findByRole("complementary", { name: "Right panel" }, loaded);
    const leftMaximize = within(left).getByRole("button", { name: "Maximize" });
    await userEvent.click(leftMaximize);
    await expect(leftMaximize).toHaveAttribute("aria-pressed", "true");
    await expect(canvas.queryByRole("complementary", { name: "Right panel" })).toBeNull();
    await expect(mainPanel(canvasElement)).not.toBeVisible();
    await expect(within(left).queryByRole("button", { name: "Close left panel" })).toBeNull();
    await expect(within(left).queryByRole("separator")).toBeNull();
    // With reduced motion every change still takes 1ms, so the width settles a moment later.
    await waitFor(() =>
      expect(Math.round(left.getBoundingClientRect().right)).toBe(window.innerWidth),
    );

    await userEvent.click(leftMaximize);
    await expect(leftMaximize).toHaveAttribute("aria-pressed", "false");
    await expect(right).toBeVisible();
    await expect(mainPanel(canvasElement)).toBeVisible();

    const rightMaximize = within(right).getByRole("button", { name: "Maximize" });
    rightMaximize.focus();
    await maximizeShortcut();
    await expect(rightMaximize).toHaveAttribute("aria-pressed", "true");
    await expect(canvas.queryByRole("complementary", { name: "Left panel" })).toBeNull();
    await expect(within(right).queryByRole("button", { name: "Close right panel" })).toBeNull();
    // The shortcut restores too.
    await maximizeShortcut();
    await expect(rightMaximize).toHaveAttribute("aria-pressed", "false");
    await expect(left).toBeVisible();
  },
};

/** With "Other panels and tabs", a maximized side panel's top row slides away like the tabs row. */
export const MaximizedSidePanelHidingTabs: Story = {
  decorators: [
    (Story) => (
      <SettingsContext.Provider
        value={{
          connection: "offline",
          ready: true,
          snapshot: {
            status: "ok",
            revision: "0".repeat(64),
            client: "web",
            values: { ...DEFAULT_SETTING_VALUES, "maximize.hide": "panels-and-tabs" },
            sources: { ...DEFAULT_SETTING_SOURCES, "maximize.hide": "file" },
            issues: [],
          },
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const left = await canvas.findByRole("complementary", { name: "Left panel" }, loaded);
    const maximize = within(left).getByRole("button", { name: "Maximize" });
    // The top row: the toggle, then the header, which ends with Maximize.
    const row = found(maximize.parentElement?.parentElement);
    await userEvent.click(maximize);
    maximize.blur();
    await waitFor(() => expect(bottom(row)).toBeLessThanOrEqual(top(left)));
    // The pointer at the top edge brings it back.
    document.dispatchEvent(
      new PointerEvent("pointermove", { clientY: 0, pointerType: "mouse", bubbles: true }),
    );
    await waitFor(() => expect(top(row)).toBe(top(left)));
  },
};
