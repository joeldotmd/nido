import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import { demoItem } from "../../../.storybook/demo-items";
import { StoryRouter, withWorkspace } from "../../../.storybook/story-router";
import { EditorActions } from "./EditorActions";
import { WorkspacePage } from "./WorkspacePage";
import { MoveActionsContext } from "./move/move-actions";
import { NewItemProvider } from "./new-item/new-item-rows";
import type { ItemMode } from "@nido/core/content-contract";

/** The bar the actions sit at the end of, `barWidth` pixels wide (desktop's by default). */
const inBar: Decorator = (Story, { parameters }) => (
  <div className="@container/bar flex justify-end" style={{ width: parameters.barWidth ?? 1000 }}>
    <Story />
  </div>
);

function StatefulEditorActions({
  initialMode,
  availableModes,
}: {
  initialMode: ItemMode;
  availableModes: ItemMode[];
}) {
  const [mode, setMode] = useState(initialMode);
  return (
    <EditorActions
      mode={mode}
      availableModes={availableModes}
      onModeChange={setMode}
      onShowDetails={fn()}
    />
  );
}

const meta = {
  title: "Nido/EditorActions",
  tags: ["autodocs"],
  component: EditorActions,
  decorators: [inBar],
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "The item's modes as one Mode dropdown, then its other actions. The dropdown shows the current mode's icon and name under a small \"Mode\" caption, with no tint; its menu lists the item's modes (Page, Collection, Preview, Contents, Source, whichever it has) with a check on the current one. An item with one mode shows no dropdown. The bar holds Favorite, Share and Copy link, then More actions. Share is disabled; Favorite and Copy link do nothing yet. More actions opens the item menu: on an item that can hold others the New group first (New page, New collection, New folder, New file, New project), then Rename, Move and Download, then History and View details. Where the bar is under 768px wide, Favorite, Share and Copy link leave it and go into More actions, after the New group if there is one, over a separator.",
      },
    },
  },
  args: {
    mode: "page",
    availableModes: ["page", "contents", "source"],
    onModeChange: fn(),
    onShowDetails: fn(),
  },
} satisfies Meta<typeof EditorActions>;

export default meta;
type Story = StoryObj<typeof meta>;

const mode = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole("combobox", { name: "Mode" });

/** The menu's options, as read once the menu shows. */
const optionNames = async () =>
  (await screen.findAllByRole("option")).map((option) => option.textContent);

export const CanonicalPage: Story = {
  render: () => (
    <StatefulEditorActions initialMode="page" availableModes={["page", "contents", "source"]} />
  ),
  play: async ({ canvasElement }) => {
    const trigger = mode(canvasElement);
    await expect(trigger).toHaveTextContent("Page");
    // The "Mode" caption shows above the mode's name, adds no width, and isn't read twice.
    const caption = within(trigger).getByText("Mode");
    const name = within(trigger).getByText("Page");
    await expect(caption).toBeVisible();
    await expect(caption).toHaveAttribute("aria-hidden", "true");
    await expect(caption.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      name.getBoundingClientRect().top + 1,
    );
    await expect(caption.getBoundingClientRect().width).toBeLessThanOrEqual(
      name.getBoundingClientRect().width,
    );
  },
};

/** Collection mode is selected and appears just after Page in the menu. */
export const CollectionOpen: Story = {
  render: () => (
    <StatefulEditorActions
      initialMode="collection"
      availableModes={["collection", "page", "contents", "source"]}
    />
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(mode(canvasElement));
    await expect(await optionNames()).toEqual(["Page", "Collection", "Contents", "Source"]);
    await expect(screen.getByRole("option", { name: "Collection" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  },
};

/** Open, with a check on the current mode. */
export const CanonicalPageOpen: Story = {
  render: CanonicalPage.render,
  play: async ({ canvasElement }) => {
    await userEvent.click(mode(canvasElement));
    await expect(await optionNames()).toEqual(["Page", "Contents", "Source"]);
    await expect(screen.getByRole("option", { name: "Page" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  },
};

export const MarkdownFile: Story = {
  render: () => (
    <StatefulEditorActions initialMode="preview" availableModes={["preview", "source"]} />
  ),
  play: async ({ canvasElement }) => {
    await expect(mode(canvasElement)).toHaveTextContent("Preview");
  },
};

export const MarkdownFileOpen: Story = {
  render: MarkdownFile.render,
  play: async ({ canvasElement }) => {
    await userEvent.click(mode(canvasElement));
    await expect(await optionNames()).toEqual(["Preview", "Source"]);
  },
};

/** A folder that is a Page: its Contents are in the menu. */
export const FolderPage: Story = {
  render: () => <StatefulEditorActions initialMode="page" availableModes={["page", "contents"]} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(mode(canvasElement));
    await expect(await optionNames()).toEqual(["Page", "Contents"]);
  },
};

export const SingleRepresentation: Story = {
  args: {
    mode: "preview",
    availableModes: ["preview"],
    onModeChange: fn(),
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("combobox")).toBeNull();
  },
};

export const SourceOnly: Story = {
  args: { mode: "source", availableModes: ["source"] },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("combobox")).toBeNull();
  },
};

export const InteractiveModeSwitch: Story = {
  render: CanonicalPage.render,
  play: async ({ canvasElement }) => {
    await userEvent.click(mode(canvasElement));
    await userEvent.click(await screen.findByRole("option", { name: "Contents" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    await expect(mode(canvasElement)).toHaveTextContent("Contents");
  },
};

/** With the keyboard: open, move, pick; and Escape closes without picking. */
export const KeyboardModeSwitch: Story = {
  render: CanonicalPage.render,
  play: async ({ canvasElement }) => {
    const trigger = mode(canvasElement);
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByRole("option", { name: "Page" })).toHaveFocus());
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect(screen.getByRole("option", { name: "Source" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    await expect(trigger).toHaveTextContent("Source");
    await expect(trigger).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    await screen.findByRole("listbox");
    await userEvent.keyboard("{ArrowUp}{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    await expect(trigger).toHaveTextContent("Source");
    await expect(trigger).toHaveFocus();
  },
};

const rename = fn();
const move = fn();
const pdf = demoItem("resources/samples/sample.pdf");
const pdfLink = "/n/demo/resources/samples/sample.pdf";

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

/** The bar's buttons, as the bar shows them. */
const BAR_BUTTONS = ["Favorite", "Share", "Copy link"];

/** Copy path and Copy full path, which follow Copy link in More actions, in its group. */
const COPY_ROWS = ["Copy path", "Copy full path"];

/** More actions' own rows, after the bar's buttons when they're in it. */
const MENU_ROWS = ["Rename", "Move", "Download", "—", "History", "View details"];

/** Opens More actions and gives its rows in order, a separator as "—". */
async function openMoreActions(canvasElement: HTMLElement) {
  // A menu just closed stays in the page while it fades; wait until it has gone.
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await userEvent.click(within(canvasElement).getByRole("button", { name: "More actions" }));
  const menu = await screen.findByRole("menu");
  const rows = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
    row.getAttribute("role") === "separator" ? "—" : row.textContent,
  );
  return { menu: within(menu), rows };
}

/**
 * A bar under 768px wide: Favorite, Share and Copy link leave it and head More actions, in the
 * bar's order, with Copy path and Copy full path, over a separator, then what the menu holds
 * anyway. Share stays unavailable, and
 * View details, Rename and Download still work from the menu.
 */
export const NarrowBar: Story = {
  args: { item: pdf, link: () => pdfLink, onShowDetails: fn() },
  parameters: { barWidth: 767 },
  decorators: [
    (Story) => (
      <MoveActionsContext value={{ rename, move, movedHere: () => false }}>
        <Story />
      </MoveActionsContext>
    ),
    withWorkspace,
  ],
  play: async ({ args, canvasElement }) => {
    const bar = within(canvasElement);
    for (const name of BAR_BUTTONS) {
      await expect(bar.getByRole("button", { name, hidden: true })).not.toBeVisible();
    }
    await expect(bar.getByRole("combobox", { name: "Mode" })).toBeVisible();

    const { menu, rows } = await openMoreActions(canvasElement);
    await expect(rows).toEqual([...BAR_BUTTONS, ...COPY_ROWS, "—", ...MENU_ROWS]);
    await expect(menu.getByRole("menuitem", { name: "Share" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    const download = menu.getByRole("menuitem", { name: "Download" });
    await expect(download).toHaveAttribute("download");
    await expect(download.getAttribute("href")).toContain("path=resources%2Fsamples%2Fsample.pdf");
    await userEvent.click(menu.getByRole("menuitem", { name: "View details" }));
    await expect(args.onShowDetails).toHaveBeenCalledOnce();

    rename.mockClear();
    await openMoreActions(canvasElement);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    await expect(rename).toHaveBeenCalledWith(
      pdf,
      "breadcrumb",
      bar.getByRole("button", { name: "More actions" }),
    );
  },
};

/**
 * A bar 768px wide or wider keeps its buttons, and More actions holds only the item's own, Copy
 * path and Copy full path first.
 */
export const WideBar: Story = {
  ...NarrowBar,
  parameters: { barWidth: 768 },
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement);
    for (const name of BAR_BUTTONS) await expect(bar.getByRole("button", { name })).toBeVisible();
    // In this order, then More actions; History is only in the menu.
    await expect(bar.getAllByRole("button").map((button) => button.ariaLabel)).toEqual([
      ...BAR_BUTTONS,
      "More actions",
    ]);
    const { rows } = await openMoreActions(canvasElement);
    await expect(rows).toEqual([...COPY_ROWS, "—", ...MENU_ROWS]);
  },
};

const samples = demoItem("resources/samples");
/** The New group, which heads More actions on an item that can hold others. */
const NEW_ROWS = ["New page", "New collection", "New folder", "New file", "New project"];

/**
 * A folder's bar under 768px wide: the New group heads More actions, then Favorite, Share and Copy
 * link, which left the bar, then the rows the menu always holds.
 */
export const FolderNarrowBar: Story = {
  args: { item: samples, mode: "contents", link: () => "/n/demo/resources/samples" },
  parameters: { barWidth: 767 },
  decorators: [
    (Story) => (
      <StoryRouter address="/">
        <NewItemProvider>
          <Story />
        </NewItemProvider>
      </StoryRouter>
    ),
    withWorkspace,
  ],
  play: async ({ canvasElement }) => {
    const { rows } = await openMoreActions(canvasElement);
    await expect(rows.slice(0, 12)).toEqual([...NEW_ROWS, "—", ...BAR_BUTTONS, ...COPY_ROWS, "—"]);
  },
};

/** A folder's bar 768px wide or wider: the New group heads More actions, and the bar keeps its buttons. */
export const FolderWideBar: Story = {
  ...FolderNarrowBar,
  parameters: { barWidth: 768 },
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement);
    for (const name of BAR_BUTTONS) await expect(bar.getByRole("button", { name })).toBeVisible();
    const { rows } = await openMoreActions(canvasElement);
    await expect(rows.slice(0, 6)).toEqual([...NEW_ROWS, "—"]);
    for (const name of BAR_BUTTONS) await expect(rows).not.toContain(name);
  },
};

/**
 * The Page bar itself, 790px wide: its padding doesn't count, so at 768px of the bar or more the
 * buttons stay in it.
 */
export const PageBar: Story = {
  ...NarrowBar,
  parameters: { barWidth: 790 },
  render: (args) => (
    <div className="w-full">
      <WorkspacePage crumbs={[{ label: "sample.pdf" }]} actions={<EditorActions {...args} />}>
        {null}
      </WorkspacePage>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement);
    // The bar the buttons measure is the Page bar, at its full width.
    let pageBar = bar.getByRole("navigation", { name: "Breadcrumb" }).parentElement;
    while (pageBar && getComputedStyle(pageBar).containerName !== "bar") {
      pageBar = pageBar.parentElement;
    }
    await expect(pageBar?.getBoundingClientRect().width).toBe(790);
    for (const name of BAR_BUTTONS) await expect(bar.getByRole("button", { name })).toBeVisible();
    const { rows } = await openMoreActions(canvasElement);
    await expect(rows).toEqual([...COPY_ROWS, "—", ...MENU_ROWS]);
  },
};

/** Copy link copies the item's address, from the bar's button and from More actions alike. */
export const CopyLink: Story = {
  ...NarrowBar,
  parameters: { barWidth: 768 },
  beforeEach: fakeClipboard,
  play: async ({ canvasElement }) => {
    const address = new URL(pdfLink, location.href).href;
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Copy link" }));
    await expect(writeText).toHaveBeenCalledWith(address);
  },
};

export const CopyLinkNarrow: Story = {
  ...NarrowBar,
  beforeEach: fakeClipboard,
  play: async ({ canvasElement }) => {
    const { menu } = await openMoreActions(canvasElement);
    await userEvent.click(menu.getByRole("menuitem", { name: "Copy link" }));
    await expect(writeText).toHaveBeenCalledWith(new URL(pdfLink, location.href).href);
  },
};

/** A Page being typed in: its save status sits just before the mode dropdown. */
export const SaveStatus: Story = {
  args: { saveStatus: "saved" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const status = canvas.getByText("Saved", { selector: ":not([role=status])" });
    const mode = canvas.getByRole("combobox", { name: "Mode" });
    await expect(status).toBeVisible();
    await expect(status.getBoundingClientRect().right).toBeLessThan(
      mode.getBoundingClientRect().left,
    );
  },
};

/** "Not saved", in the error color, icon and word. */
export const NotSaved: Story = {
  args: { saveStatus: "not-saved" },
  play: async ({ canvasElement }) => {
    const word = within(canvasElement).getByText("Not saved", { selector: ":not([role=status])" });
    await expect(word.parentElement).toHaveClass("text-destructive-text");
  },
};

/** In a bar under 512px wide, as on a phone, only the status's icon shows. */
export const SaveStatusNarrowBar: Story = {
  args: { saveStatus: "saving" },
  parameters: { barWidth: 511 },
  play: async ({ canvasElement }) => {
    const word = within(canvasElement).getByText("Saving", { selector: ":not([role=status])" });
    await expect(word.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    await expect(word.parentElement!.querySelector("svg")).toBeVisible();
  },
};
