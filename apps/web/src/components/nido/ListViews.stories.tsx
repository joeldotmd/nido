import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { delay, http, HttpResponse } from "msw";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { withWorkspace } from "../../../.storybook/story-router";
import { MoveActionsContext } from "./move/move-actions";
import { NewItemProvider } from "./new-item/new-item-rows";
import { UploadsContext } from "./upload/UploadProvider";
import { SIDE_PANEL_WIDTH, SidePanel } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import { ItemIcon } from "./ItemIcon";
import { rememberedRows } from "./list-shapes";
import { ListViews, ListViewsHeader, useListFilters } from "./ListViews";
import type { PanelViewId } from "./panel-views";
import { PanelViewsBar } from "./PanelViewsBar";
import { usePanelLayout } from "./use-panel-layout";
import { PanelToggle } from "./PanelToggle";
import { resetShowHiddenForTests } from "./use-show-hidden";

/** The left panel with its views, its own view and open folders, as the shell keeps them. */
function SidebarStory({
  activePath = null,
  initialContext = "explorer",
  newItemFolder = ".",
  heldTab = false,
}: {
  activePath?: string | null;
  initialContext?: Exclude<PanelViewId, "details">;
  newItemFolder?: string;
  /** Whether the panel holds a tab, a Page, shown in place of the list. */
  heldTab?: boolean;
}) {
  const [context, setContext] = useState(initialContext);
  const [layout, setLayout] = usePanelLayout();
  const [heldShown, setHeldShown] = useState(heldTab);
  const [filters, setFilter] = useListFilters();
  const [openPaths, setOpenPaths] = useState(() => new Set<string>());
  const [pageOpenPaths, setPageOpenPaths] = useState(() => new Set<string>());
  return (
    <div className="flex h-[680px]">
      <SidePanel
        position="left"
        open
        onClose={fn()}
        beside
        width={SIDE_PANEL_WIDTH.left.initial}
        onWidthChange={fn()}
        className="nido-ui-navigation bg-sidebar text-sidebar-foreground border-sidebar-border"
        header={<ListViewsHeader />}
        toggle={(close) => <PanelToggle position="left" action="close" onClick={close} />}
        bar={
          <PanelViewsBar
            position="left"
            layout={layout}
            onLayoutChange={setLayout}
            current={context}
            onChoose={(view) => {
              if (view !== "details") setContext(view);
              setHeldShown(false);
            }}
            controls="left-panel-view"
            tabs={
              heldTab
                ? [
                    {
                      id: "held",
                      label: "syntax-tour",
                      icon: <ItemIcon kind="page" name="syntax-tour" size="default" />,
                    },
                  ]
                : undefined
            }
            currentTab={heldShown ? "held" : null}
            onChooseTab={() => setHeldShown(true)}
          />
        }
      >
        {heldShown ? (
          <p role="tabpanel" aria-label="syntax-tour" className="p-4">
            The held tab&apos;s page
          </p>
        ) : (
          <ListViews
            id="left-panel-view"
            context={context}
            openPaths={openPaths}
            selected={{ list: "explorer", paths: new Set(), tintOpenItem: false }}
            onFolderOpenChange={(path, open) =>
              setOpenPaths((paths) => withPath(paths, path, open))
            }
            pageOpenPaths={pageOpenPaths}
            onPageFolderOpenChange={(path, open) =>
              setPageOpenPaths((paths) => withPath(paths, path, open))
            }
            activePath={activePath}
            newItemFolder={{ path: newItemFolder, seen: null }}
            filters={filters}
            onFilterChange={setFilter}
          />
        )}
      </SidePanel>
    </div>
  );
}

/** `paths` with `path` in it, or out of it. */
function withPath(paths: Set<string>, path: string, present: boolean) {
  const next = new Set(paths);
  if (present) next.add(path);
  else next.delete(path);
  return next;
}

const meta = {
  title: "Nido/ListViews",
  tags: ["autodocs"],
  component: SidebarStory,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          'The demo Nest\'s left panel with its views. Across its top, one row: Close left panel first, then the views\' header, the Nest picker and Search. Below it, the activity bar with Explorer, Pages, Projects and Chats, and Settings at its bottom; beside the bar, the chosen context\'s list; Explorer, Pages and Projects end in their Trash row. Each list starts with a search box. Explorer, Pages, and Projects put their "New" button beside it. Choosing a view switches the list in the side panel. The main panel stays on the same page until you open an item or a chat. The Chats list shows each chat\'s title and when it was last active, and while searched says how many match; a row opens its chat in a tab. The Explorer and Pages draw only the rows in view and load a folder when it opens; the pages view lists only the Nido pages and the folders with one below, and keeps its own open folders. On a computer, each row of the Explorer, Pages and Projects has its buttons at its end on hover or keyboard focus: "⋯", which opens the row\'s menu, and, where something can go inside, "+", whose click makes a Page there (or what Settings says) and whose hover opens a menu of the rest. Hidden items shown by Show hidden files are dimmed. These stories also cover the parts it draws: SidebarProjects, SidebarTree, SidebarPages, SearchDialog, SidebarSearchResults, SidebarItemLabel, RowButtons, ExplorerListHeader, PagesListHeader and ChatsList.',
      },
      story: { inline: false, height: "44rem" },
    },
  },
  decorators: [withWorkspace],
} satisfies Meta<typeof SidebarStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Explorer: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "resources contents" }));
    await expect(await canvas.findByRole("button", { name: "samples" })).toBeVisible();
  },
};

/** Settings sits at the bottom of the activity bar, not in the list. */
export const SettingsOnTheBar: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const settings = canvas.getByRole("button", { name: "Settings" });
    await expect(canvas.getByRole("tabpanel", { name: "Explorer" })).not.toContainElement(settings);
    const bar = canvas.getByRole("tablist", { name: "Left panel views" }).parentElement!;
    await expect(bar).toContainElement(settings);
  },
};

/**
 * A tab the left panel holds has an icon under the views, after a short line, above Settings.
 * While it shows, no view is selected; picking one brings its list back, and the tab waits behind
 * its icon.
 */
export const HeldTab: Story = {
  args: { heldTab: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const bar = canvas.getByRole("tablist", { name: "Left panel views" });
    const held = within(bar).getByRole("tab", { name: "syntax-tour" });
    await expect(held).toHaveAttribute("aria-selected", "true");
    await expect(within(bar).getByRole("tab", { name: "Explorer" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    await expect(canvas.getByRole("tabpanel", { name: "syntax-tour" })).toBeVisible();

    await userEvent.click(within(bar).getByRole("tab", { name: "Pages" }));
    await expect(await canvas.findByRole("tabpanel", { name: "Pages" })).toBeVisible();
    await expect(held).toHaveAttribute("aria-selected", "false");
    await userEvent.click(held);
    await expect(canvas.getByRole("tabpanel", { name: "syntax-tour" })).toBeVisible();
  },
};

export const ActiveItem: Story = {
  args: { activePath: "inbox" },
};

export const Projects: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Projects" }));
    await expect(canvas.getByRole("tab", { name: "Projects" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const projects = within(await canvas.findByRole("navigation", { name: "Projects" }));
    // Each Project by its title.
    await expect(await projects.findByRole("button", { name: "General Project" })).toBeVisible();
    // The Projects list ends in its Trash row, outside the list.
    const trash = canvas.getByRole("button", { name: "Trash" });
    await expect(trash).toBeVisible();
    await expect(canvas.getByRole("navigation", { name: "Projects" })).not.toContainElement(trash);
  },
};

/**
 * Pages: the Nido Pages, by their titles, and the folders with one somewhere below, by their names,
 * as a tree with an arrow on each row. A folder loads when it opens; a Page with no Pages inside says "Nothing inside".
 */
export const Pages: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Pages" }));
    const pages = within(await canvas.findByRole("navigation", { name: "Pages" }));
    await expect((await pages.findAllByRole("listitem")).map((row) => row.textContent)).toEqual([
      "areas",
      "projects",
      "resources",
    ]);
    await userEvent.click(pages.getByRole("button", { name: "areas contents" }));
    await userEvent.click(await pages.findByRole("button", { name: "Health contents" }));
    await expect(await pages.findByText("Nothing inside")).toBeVisible();
    // The Pages list ends in its Trash row, outside the list.
    const trash = canvas.getByRole("button", { name: "Trash" });
    await expect(trash).toBeVisible();
    await expect(canvas.getByRole("navigation", { name: "Pages" })).not.toContainElement(trash);
  },
};

/**
 * Chats, last on the bar: its chats, newest activity first, each with its title and time. Each row
 * opens its chat in a tab; its right-click menu has "Open in new tab".
 */
export const Chats: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Chats" }));
    const chats = within(await canvas.findByRole("list", { name: "Chats" }));
    const titles = [
      "other-code",
      "code",
      "markdown",
      "permission",
      "permission",
      "slow",
      "error",
      "permission",
      "Say pong, please",
    ];
    const rows = chats.getAllByRole("listitem");
    await expect(rows).toHaveLength(titles.length);
    for (const [index, title] of titles.entries()) {
      await expect(rows[index]?.textContent).toMatch(new RegExp(`^${title}\\S`));
    }
    await expect(chats.getAllByRole("button")).toHaveLength(titles.length);
    await expect(canvas.getByRole("textbox", { name: "Search chats" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "New chat" })).toBeVisible();
  },
};

/** "Search chats" keeps the chats whose titles match, and says how many of them that is. */
export const SearchChats: Story = {
  args: { initialContext: "chats" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search chats" }), "perm");
    const chats = within(await canvas.findByRole("list", { name: "Chats" }));
    await waitFor(() => expect(chats.getAllByRole("listitem")).toHaveLength(3));
    await expect(canvas.getByText("3 of 9 chats")).toHaveAttribute("role", "status");
  },
};

export const SearchChatsNoMatches: Story = {
  args: { initialContext: "chats" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search chats" }), "zebra");
    await expect(await canvas.findByText("No matches")).toBeVisible();
  },
};

/** A Nest with no chats yet. */
export const NoChats: Story = {
  args: { initialContext: "chats" },
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/chats/threads", () => HttpResponse.json({ threads: [] })),
    ],
  },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText("No chats yet")).toBeVisible();
  },
};

export const HiddenFilesShown: Story = {
  // Start with hidden files off even if an earlier story left them on.
  beforeEach: () => {
    localStorage.removeItem("nido.showHidden");
    resetShowHiddenForTests();
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // View hidden files, from the right-click menu of the Explorer's empty space.
    const peek = async () => {
      // Wait for the previous menu to disappear so we click the new View hidden files row.
      await waitFor(() => expect(within(document.body).queryByRole("menu")).toBeNull());
      const explorer = await canvas.findByRole("navigation", { name: "Explorer" });
      await userEvent.pointer({ keys: "[MouseRight]", target: explorer });
      await userEvent.click(
        await within(document.body).findByRole("menuitemcheckbox", { name: /^View hidden files/ }),
      );
    };
    await peek();
    const hidden = await canvas.findByRole("button", { name: ".archive" });
    await expect(hidden.closest("[data-hidden]")).not.toBeNull();
    // The setting is kept in this browser; turn it off again for the other stories.
    await peek();
  },
};

export const SearchResults: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Search" }));
    const dialog = within(await body.findByRole("dialog", { name: "Search" }));
    await expect(dialog.getByRole("textbox", { name: "Find by name" })).toHaveFocus();
    await userEvent.keyboard("notes");
    const results = await dialog.findByRole("list", { name: "Search results" });
    const notesTxt = within(results).getByRole("button", { name: /^notes\.txt/ });
    await expect(within(notesTxt).getByText("resources/samples")).toHaveClass("nido-inline-code");
  },
};

/** "Search files" looks through the whole Nest by name, in place of the tree. */
export const SearchFiles: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search files" }), "notes");
    const results = await canvas.findByRole("list", { name: "Search results" });
    await expect(within(results).getByRole("button", { name: /^notes\.txt/ })).toBeVisible();
  },
};

export const SearchFilesNoMatches: Story = {
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/items/search", () =>
        HttpResponse.json({ items: [], truncated: false }),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search files" }), "zebra");
    await expect(await canvas.findByText("No matches")).toBeVisible();
  },
};

/**
 * "Search pages" looks through the whole Nest by name, in place of the tree: only Nido Pages, shown
 * by their titles, and the folders with one below, each with its folder.
 */
export const SearchPages: Story = {
  args: { initialContext: "pages" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search pages" }), "notes");
    const results = within(await canvas.findByRole("list", { name: "Search results" }));
    await expect(results.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Notesareas",
      "Notesresources",
    ]);
  },
};

export const SearchPagesNoMatches: Story = {
  args: { initialContext: "pages" },
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/items/search", () =>
        HttpResponse.json({ items: [], truncated: false }),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search pages" }), "zebra");
    await expect(await canvas.findByText("No matches")).toBeVisible();
  },
};

/** "Search projects" keeps the Projects whose titles match; "New project" sits beside it. */
export const SearchProjects: Story = {
  args: { initialContext: "projects" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("button", { name: "New project" })).toBeVisible();
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search projects" }), "soft");
    const projects = within(await canvas.findByRole("navigation", { name: "Projects" }));
    await waitFor(() =>
      // The rows' titles; their buttons have none of their own.
      expect(
        projects
          .getAllByRole("button")
          .map((button) => button.textContent)
          .filter(Boolean),
      ).toEqual(["Software Project"]),
    );
  },
};

export const SearchProjectsNoMatches: Story = {
  args: { initialContext: "projects" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByRole("textbox", { name: "Search projects" }), "zebra");
    await expect(await canvas.findByText("No matches")).toBeVisible();
  },
};

/**
 * "New", the "+" beside "Search files", opens a menu of Page, Collection, Folder, File and
 * Project. Folder and File each open a name field first among the items of the folder it goes in,
 * the Nest's top here.
 * A name ending in / makes a folder either way.
 */
export const NewFolderOrFile: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const newButton = await canvas.findByRole("button", { name: "New" });
    // On a computer it shows only the plus; its name says what it does.
    await expect(newButton).toHaveTextContent("");
    await userEvent.click(newButton);
    const menu = await within(document.body).findByRole("menu", { name: "New" });
    await expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Page", "Collection", "Folder", "File", "Project"]);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Folder" }));
    const field = canvas.getByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    await expect(field).toHaveAttribute("placeholder", "Folder name");
  },
};

/** A new item's field in a closed folder opens it, and shows first among its items. */
export const NewFileInFolder: Story = {
  args: { newItemFolder: "resources/samples" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "New" }));
    const menu = await within(document.body).findByRole("menu", { name: "New" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "File" }));
    const field = await canvas.findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    await expect(canvas.getByRole("button", { name: "samples contents" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(field.closest("[role=listitem]")).toHaveAttribute("aria-level", "3");
  },
};

/** Hovering "New page" says what it does. */
export const NewPageTooltip: Story = {
  args: { initialContext: "pages" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.hover(await canvas.findByRole("button", { name: "New page" }));
    await expect(await within(document.body).findByRole("tooltip")).toHaveTextContent("New page");
  },
};

/** On a phone, "New page" floats over the bottom right of the list, with its label. */
export const NewPageOnPhone: Story = {
  args: { initialContext: "pages" },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const pill = await within(canvasElement).findByRole("button", { name: "New page" });
    await expect(pill).toBeVisible();
    await expect(pill).toHaveTextContent("New page");
  },
};

const pickFiles = fn();

/**
 * The New group's rows and the uploads, which the "+" and the row's menu make and add items with,
 * as the shell gives them.
 */
const withNewItems: Decorator = (Story) => (
  <UploadsContext value={{ pickFiles, pickFolder: fn(), drop: fn() }}>
    <NewItemProvider>
      <Story />
    </NewItemProvider>
  </UploadsContext>
);

/**
 * On a computer, each row in Pages, the Explorer and Projects has its buttons at its end: "+" on a
 * folder, a Nido Page or a Project, then "⋯", last. They show, taking their width from the name,
 * while the pointer is over the row or the keyboard is on it. Real pointer hover shows them through
 * CSS, which synthetic test events don't trigger, so this checks them from the keyboard.
 */
export const RowButtons: Story = {
  decorators: [withNewItems],
  args: { initialContext: "pages" },
  play: async ({ canvasElement }) => {
    const pages = within(await within(canvasElement).findByRole("navigation", { name: "Pages" }));
    const more = await pages.findByRole("button", { name: "More actions for resources" });
    const plus = pages.getByRole("button", { name: "New page in resources" });
    // At rest they take no width, so the row's name keeps the whole row.
    const width = () => more.parentElement?.getBoundingClientRect().width;
    await expect(width()).toBe(0);
    pages.getByRole("button", { name: "resources" }).focus();
    await userEvent.tab();
    await expect(plus).toHaveFocus();
    const both = () => more.getBoundingClientRect().width + plus.getBoundingClientRect().width;
    await waitFor(() => expect(width()).toBe(both()));
    await expect(width()).toBeGreaterThan(0);
    await expect(await within(document.body).findByRole("tooltip")).toHaveTextContent("New page");
    await userEvent.tab();
    await expect(more).toHaveFocus();
    // "⋯" is last, at the row's far end.
    await expect(more.getBoundingClientRect().left).toBeGreaterThan(
      plus.getBoundingClientRect().left,
    );
    await waitFor(async () =>
      expect(await within(document.body).findByRole("tooltip")).toHaveTextContent("More actions"),
    );
  },
};

/** A file's row has only "⋯": nothing can be made inside it. */
export const RowButtonsOnFile: Story = {
  decorators: [withNewItems],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "inbox contents" }));
    await expect(
      await canvas.findByRole("button", { name: "More actions for notes.log" }),
    ).toBeInTheDocument();
    await expect(canvas.queryByRole("button", { name: "New page in notes.log" })).toBeNull();
  },
};

/**
 * Resting the pointer on "+" shows what its click makes, then opens a menu of what else it can
 * make or upload inside the row, named by the "+", and the tooltip goes. The menu stays open while
 * the pointer moves onto it.
 */
export const RowPlusMenu: Story = {
  decorators: [withNewItems],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const plus = await canvas.findByRole("button", { name: "New page in inbox" });
    await userEvent.hover(plus);
    const body = within(document.body);
    // The tooltip shows only until the menu opens, too briefly to catch on a busy machine: the
    // unit test checks the one, then the other.
    const menu = await body.findByRole("menu", { name: "New page in inbox" });
    await waitFor(() => expect(body.queryByRole("tooltip")).toBeNull());
    // It fades in.
    await waitFor(() => expect(within(menu).getByRole("group", { name: "Create" })).toBeVisible());
    await expect(within(menu).getByRole("group", { name: "Upload" })).toBeVisible();
    await expect(within(menu).getByRole("menuitem", { name: "New page" })).toBeVisible();
    await userEvent.hover(within(menu).getByRole("menuitem", { name: "New folder" }));
    await expect(menu).toBeVisible();
    await userEvent.unhover(menu);
    await waitFor(() => expect(body.queryByRole("menu")).toBeNull());
    // A row picked does that inside the row.
    pickFiles.mockClear();
    await userEvent.hover(plus);
    const again = await body.findByRole("menu", { name: "New page in inbox" });
    await userEvent.click(within(again).getByRole("menuitem", { name: "Upload files" }));
    await expect(pickFiles).toHaveBeenCalledWith(expect.objectContaining({ path: "inbox" }));
  },
};

/** All seven icons in the plus menu have the same size, and the same color outside the highlighted row. */
export const RowPlusMenuIcons: Story = {
  decorators: [withNewItems],
  play: async ({ canvasElement }) => {
    const plus = await within(canvasElement).findByRole("button", { name: "New page in inbox" });
    plus.focus();
    await userEvent.keyboard("{ArrowDown}");
    const menu = await within(document.body).findByRole("menu", { name: "New page in inbox" });
    const first = within(menu).getAllByRole("menuitem")[0]!;
    await waitFor(() => expect(first).toHaveFocus());
    const icons = within(menu)
      .getAllByRole("menuitem")
      .map((row) => {
        // Check the inline SVG in each row. An `<img>` can inherit the menu color while the image
        // itself keeps its own colors.
        const icon = row.querySelector("svg");
        const style = icon && getComputedStyle(icon);
        return [row.textContent, style?.color, style?.width, style?.height];
      });
    const [, ...look] = icons.at(-1)!;
    // Icons in the highlighted row are a little darker, so they stand out on its gray.
    const [name, color, ...size] = icons[0]!;
    await expect([name, ...size]).toEqual(["New page", ...look.slice(1)]);
    await expect(color).toBeTruthy();
    await expect(icons.slice(1)).toEqual(
      [
        "New collection",
        "New folder",
        "New file",
        "New project",
        "Upload files",
        "Upload folder",
      ].map((name) => [name, ...look]),
    );
    await expect(look.every(Boolean)).toBe(true);
  },
};

/** From the keyboard, ↓ or Space on "+" opens that menu; Enter does what its click does. */
export const RowPlusMenuFromKeyboard: Story = {
  decorators: [withNewItems],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const plus = await canvas.findByRole("button", { name: "New page in inbox" });
    plus.focus();
    await userEvent.keyboard("{ArrowDown}");
    const menu = await within(document.body).findByRole("menu", { name: "New page in inbox" });
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(plus).toHaveFocus());
  },
};

/** On a phone there is no hover: rows have no buttons, and a long press opens their menu. */
export const RowButtonsOnPhone: Story = {
  decorators: [withNewItems],
  args: { initialContext: "pages" },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const pages = within(await within(canvasElement).findByRole("navigation", { name: "Pages" }));
    await pages.findByRole("button", { name: "resources" });
    await expect(
      pages.queryByRole("button", { name: /^(More actions for|New page in) / }),
    ).toBeNull();
  },
};

export const Loading: Story = {
  parameters: { demoState: "slow" },
  play: async ({ canvasElement }) => {
    // The activity bar keeps a status of its own, for where a moved context went.
    await expect(
      within(canvasElement).getByRole("status", { name: "Loading folders" }),
    ).toBeVisible();
  },
};

export const Failing: Story = {
  parameters: { demoState: "error" },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("alert")).toBeVisible();
  },
};

/** Where items can be moved, as in the app. */
const movable: Decorator[] = [
  (Story) => (
    <MoveActionsContext value={{ rename: fn(), move: fn(), movedHere: () => false }}>
      <Story />
    </MoveActionsContext>
  ),
];

/** The open right-click menu's rows in order, a separator as "—". */
async function rightClickRows(target: HTMLElement) {
  await userEvent.pointer({ keys: "[MouseRight]", target });
  const menu = await within(document.body).findByRole("menu", {
    name: `Actions for ${target.textContent}`,
  });
  return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((row) =>
    row.getAttribute("role") === "separator" ? "—" : row.textContent,
  );
}

/** Every action that applies to a file, as on a Contents card: Open in new tab, then More actions' groups. */
const fileMenu = [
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
];

/** A Page's: no Download for a folder Page or a Project, and its two copies after Copy link. */
const pageMenu = [
  ...fileMenu.slice(0, fileMenu.indexOf("Rename")),
  "Copy page contents",
  "Copy as plain text",
  "—",
  ...fileMenu.slice(fileMenu.indexOf("Rename")).filter((row) => row !== "Download"),
];

/** An Explorer row's right-click menu, for a file. */
export const ExplorerRightClick: Story = {
  decorators: movable,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "resources contents" }));
    await userEvent.click(await canvas.findByRole("button", { name: "samples contents" }));
    const pdf = await canvas.findByRole("button", { name: "sample.pdf" });
    await expect(await rightClickRows(pdf)).toEqual(fileMenu);
  },
};

export const ExplorerRightClickDark: Story = {
  ...ExplorerRightClick,
  globals: { theme: "dark" },
};

/** A Page's right-click menu in Pages: a folder, so no Download. */
export const PagesRightClick: Story = {
  decorators: movable,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Pages" }));
    const pages = within(await canvas.findByRole("navigation", { name: "Pages" }));
    await userEvent.click(await pages.findByRole("button", { name: "resources contents" }));
    const page = await pages.findByRole("button", { name: "Manual Page" });
    await expect(await rightClickRows(page)).toEqual(pageMenu);
  },
};

/** A project's right-click menu in Projects: a folder, so no Download. */
export const ProjectsRightClick: Story = {
  decorators: movable,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Projects" }));
    const projects = within(await canvas.findByRole("navigation", { name: "Projects" }));
    const project = await projects.findByRole("button", { name: "General Project" });
    await expect(await rightClickRows(project)).toEqual(pageMenu);
  },
};

/** "⋯" opens the row's right-click menu, under it, and keeps the buttons showing meanwhile. */
export const RowMoreMenu: Story = {
  decorators: [...movable, withNewItems],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const more = await canvas.findByRole("button", { name: "More actions for inbox" });
    await userEvent.click(more);
    const menu = await within(document.body).findByRole("menu", { name: "Actions for inbox" });
    const rows = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')];
    await expect(rows.slice(0, 3).map((row) => row.textContent || "—")).toEqual([
      "Open in new tab",
      "—",
      "New page",
    ]);
    // It grows as it opens. One that would run past the bottom of the window moves up to end there.
    await waitFor(async () => {
      const { top, height } = menu.getBoundingClientRect();
      const { bottom } = more.getBoundingClientRect();
      await expect(top).toBeGreaterThanOrEqual(Math.min(bottom, window.innerHeight - height) - 1);
    });
    await expect(more.getBoundingClientRect().width).toBeGreaterThan(0);
  },
};

const demoNestId = demoAnswers.nest.id;
const rowsKey = `nido.listRows.${demoNestId}.explorer`;
const forgetRows = () => sessionStorage.removeItem(rowsKey);
/** Simulate a tab that last showed 40 collapsed folders in Explorer. */
const rememberManyRows = () => {
  const row = { depth: 0, arrow: "closed", icon: true, length: 12 };
  sessionStorage.setItem(
    rowsKey,
    JSON.stringify({ rows: Array.from({ length: 40 }, () => row), active: null }),
  );
  return forgetRows;
};

/** The placeholders stop above Trash. You can still open Trash while the list loads. */
export const LoadingALongList: Story = {
  name: "Loading a long list",
  beforeEach: rememberManyRows,
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/items", async () => {
        await delay("infinite");
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = await canvas.findByRole("status", { name: "Loading folders" });
    const trash = canvas.getByRole("button", { name: "Trash" });
    const { left, top, width, height } = trash.getBoundingClientRect();
    await expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    await expect(list.getBoundingClientRect().bottom).toBeLessThanOrEqual(top);
    await expect(
      trash.contains(document.elementFromPoint(left + width / 2, top + height / 2)),
    ).toBe(true);
  },
};

/** The retry button appears, and the tab keeps all 40 saved rows for the next reload. */
export const FailedLoadKeepsTheLastRows: Story = {
  name: "When a folder fails to load",
  beforeEach: rememberManyRows,
  parameters: {
    demoHandlers: [
      http.get("/v1/nests/:nestId/items", () =>
        HttpResponse.json(
          { error: { code: "invalid-request", message: "Broken." } },
          { status: 400 },
        ),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole(
      "button",
      { name: /Try again|Retry/ },
      { timeout: 9000 },
    );
    await expect(rememberedRows(demoNestId, "explorer", null)?.rows).toHaveLength(40);
  },
};
