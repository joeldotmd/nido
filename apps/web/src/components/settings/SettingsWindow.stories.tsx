import type { NidoSettings } from "@nido/core/settings-contract";
import { SETTING_TEXT } from "@nido/core/setting-choices";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { Button } from "@nido/ui";
import { defaultSize, isSize } from "@nido/ui/style-templates";
import { SettingsContext } from "@/settings/settings-context";
import { demoItem } from "../../../.storybook/demo-items";
import { withConnection } from "../../../.storybook/settings-state";
import { version } from "../../../package.json";
import { useOpenSettingsWindow } from "./settings-window-context";
import { SettingsWindow } from "./SettingsWindow";
import { SettingsWindowProvider } from "./SettingsWindowProvider";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

function OpenSettingsButton() {
  const openSettings = useOpenSettingsWindow();
  return <Button onClick={() => openSettings()}>Open settings</Button>;
}

const meta = {
  title: "Settings/SettingsWindow",
  tags: ["autodocs"],
  component: SettingsWindow,
  args: { onClose: fn() },
  beforeEach: freshWindow(),
  parameters: {
    layout: "fullscreen",
    docs: {
      // Each story is a modal over its whole frame, so it gets its own iframe on the Docs page.
      story: { inline: false, iframeHeight: 720 },
      description: {
        component:
          "The Settings window, built on the shadcn Dialog: a fixed-size modal that dims and blocks the app, takes focus on open, keeps it inside, and closes with Esc, Close or a click on the backdrop, returning focus to where it was. Opens with Ctrl+, or Cmd+, and from the workspace sidebar's Settings entry. It opens on the category this browser showed last, or on General the first time. On a phone it fills the screen and shows one thing at a time: first the list of categories under the same group labels, with an arrow on each row, then the chosen category's page, with a back arrow to the list and the close button beside its title; focus goes to the back arrow when a page opens and to the category's row when the list comes back, and Escape closes the window from either. From a tablet's width up it's as described here. The sidebar scrolls independently of the page. The groups are App (General, Devices, Connected apps), Workspace (Appearance, Editor), Content (Files), Features (Explorer, Pages, Chats), and Help (About). Choose a section under the selected category to scroll to it. Scrolling is instant when reduced motion is on. Devices has two sections, Signed-in devices and Automatic sign-out. Connected apps has two sections, Apps with access and Automatic removal. Appearance has these sections: Theme; Style, with a card for each style template; Surfaces, with the Surface style choice and the Transparency slider, which Solid hides; Icons, with a group per icon pack and its icon overrides, where the interface icon overrides list starts collapsed; Notifications, with the Notification position choice; Maximize; and Layout. Editor has four sections: Tabs, with the Open items in new tabs switch, All tabs and Current tab and hover as the choices for Close buttons on tabs, Most recent and Row order as the choices for Tab shown after closing and Tab switching order, and the Open tab limit as a number field in tabs with its note; Contents mode, with Grid and List as Layout's choices and its note, and Reset selections beside the note once a folder has its own layout; Source mode, with the two size limits as number fields in MB; and Preview mode, with a Controls heading over the preview controls' position, layout, idle hiding, hide delay and the Preview controls checklists, a Display heading over Preview background, Preview edge, Opening zoom, Zoom steps, Mouse wheel, Mouse double-click and Animate zoom, an Images and SVGs heading over Show pixels when zoomed in and Transparent images, an HTML heading over Run scripts and Block scripts as the choices for scripts in HTML files, a PDFs heading over PDF pages in dark themes, and a Video and audio heading over the Autoplay videos and Loop video and audio switches, the Audio timeline choice, the Waveform limit field in minutes, the Audio artwork choice, and the Audio details limit and Cover art limit fields in MB. Files has three sections: Hidden files, with two switches and the Other hidden files pattern list; Names, with Ask every time, Keep both and Replace (existing item goes to trash) as the choices for Duplicate names; and Trash, with Time in trash. Explorer has one section, Sorting: Sort by, Order and Folders as three setting rows. Pages has three: Pages list, with Sort by and Order rows; Page mode, with the block limit as a number field, the Property layout dropdown with its note, and Reset selections once a page has its own layout, then the Check spelling and Column padding switches; and Folder names. Word separator offers Dash (trip-plan), Underscore (trip_plan), Period (trip.plan), and Space (trip plan). Capitalization offers Lowercase (iphone) and Keep capitals (iPhone). A footer under each page that has settings (not under the sidebar) says once that changes are saved automatically and applied instantly; About, and General while it has none, have no footer.",
      },
    },
  },
} satisfies Meta<typeof SettingsWindow>;

// Every story starts on General, whatever an earlier story chose.
const LAST_CATEGORY_KEY = "nido.settings.lastCategory";
function freshWindow() {
  return () => {
    window.localStorage.removeItem(LAST_CATEGORY_KEY);
    return () => window.localStorage.removeItem(LAST_CATEGORY_KEY);
  };
}

export default meta;
type Story = StoryObj<typeof meta>;

const saveNote = "Changes are saved automatically and applied instantly.";

/** The computed font size of an element, in pixels. */
function fontSize(element: Element) {
  return Number.parseFloat(getComputedStyle(element).fontSize);
}

/**
 * Under General, the three menus in New items share one description.
 */
export const General: Story = {
  decorators: [
    (Story) => (
      <SettingsContext.Provider
        value={{
          connection: "live",
          ready: true,
          snapshot: {
            status: "ok",
            revision: "0".repeat(64),
            client: "web",
            values: { ...DEFAULT_SETTING_VALUES },
            sources: { ...DEFAULT_SETTING_SOURCES },
            issues: [],
          },
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async ({ canvasElement }) => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    // Modal: the app behind is hidden from assistive technology.
    await expect(canvasElement).toHaveAttribute("aria-hidden", "true");
    await waitFor(() =>
      expect(within(dialog).getByRole("heading", { name: "General" })).toBeVisible(),
    );
    await expect(within(dialog).getByRole("button", { name: "General" })).toHaveFocus();
    await expect(within(dialog).getByRole("heading", { name: "New items" })).toBeVisible();
    await expect(
      within(dialog).getByText('What the "+" button on a page, folder, or project creates.'),
    ).toBeVisible();
    for (const name of ["Pages", "Explorer", "Projects"]) {
      const list = within(dialog).getByRole("combobox", { name });
      await expect(list).toHaveTextContent("Page");
      await expect(list).toHaveAccessibleDescription(
        'What the "+" button on a page, folder, or project creates.',
      );
    }
    await expect(within(dialog).getAllByText(saveNote)).toHaveLength(1);
  },
};

export const Devices: Story = {
  decorators: General.decorators,
  play: async () => {
    const dialog = within(within(document.body).getByRole("dialog", { name: "Settings" }));
    await userEvent.click(dialog.getByRole("button", { name: "Devices" }));
    await waitFor(() => expect(dialog.getByText("Current device")).toBeVisible());
    const devices = within(dialog.getByRole("region", { name: "Signed-in devices" }));
    await expect(devices.getByText("Current device")).toBeVisible();
    await expect(devices.getByRole("button", { name: "Add a device" })).toBeVisible();
    const signOut = within(dialog.getByRole("region", { name: "Automatic sign-out" }));
    const choice = signOut.getByRole("combobox", { name: "Sign out inactive devices" });
    await expect(choice).toHaveTextContent("30 days");
    await expect(choice).toHaveAccessibleDescription(
      "Signs out devices you haven't used for the selected time.",
    );
    await expect(dialog.getByText(saveNote)).toBeVisible();
  },
};

export const DevicesPhone: Story = {
  ...Devices,
  globals: { viewport: { value: "phone" } },
};

export const ConnectedApps: Story = {
  decorators: General.decorators,
  play: async () => {
    const dialog = within(within(document.body).getByRole("dialog", { name: "Settings" }));
    await userEvent.click(dialog.getByRole("button", { name: "Connected apps" }));
    const apps = within(await dialog.findByRole("region", { name: "Apps with access" }));
    await waitFor(() => expect(apps.getByText("ChatGPT")).toBeVisible());
    await expect(
      apps.getByText(
        "Connected apps can search and read your Nests and repositories. When Allow changes is on for an app, it can also create and edit files.",
      ),
    ).toBeVisible();
    const removal = within(dialog.getByRole("region", { name: "Automatic removal" }));
    const choice = removal.getByRole("combobox", { name: "Remove unused apps" });
    await expect(choice).toHaveTextContent("30 days");
    await expect(choice).toHaveAccessibleDescription(
      "Choose how long an app can go unused before it's removed. You can connect it again later.",
    );
    await expect(dialog.getByText(saveNote)).toBeVisible();
  },
};

export const ConnectedAppsPhone: Story = {
  ...ConnectedApps,
  globals: { viewport: { value: "phone" } },
};

/** Clicking a category opens its page; a page with settings shows the save note once, in the window footer. */
export const Appearance: Story = {
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Appearance" }));
    await waitFor(() =>
      expect(within(dialog).getByRole("heading", { name: "Appearance" })).toBeVisible(),
    );
    await waitFor(() =>
      expect(within(dialog).getByRole("radiogroup", { name: "Color theme" })).toBeVisible(),
    );
    await expect(within(dialog).getAllByText(saveNote)).toHaveLength(1);
  },
};

/** Choosing a section scrolls the page and leaves the Settings title in place. */
export const SectionChosen: Story = {
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    const nav = within(dialog).getByRole("navigation", { name: "Settings categories" });
    await userEvent.click(within(nav).getByRole("button", { name: "Appearance" }));
    const title = await within(dialog).findByRole("heading", { name: "Appearance" });
    for (const name of ["Theme", "Icons"]) {
      await userEvent.click(await within(nav).findByRole("button", { name }));
      const heading = within(dialog).getByRole("heading", { name });
      await expect(heading).toContainElement(document.activeElement as HTMLElement);
      // Wait for smooth scrolling to bring the heading near the top of the page.
      await waitFor(() => {
        const page = heading.closest(".overflow-y-auto")!;
        const below = heading.getBoundingClientRect().top - page.getBoundingClientRect().top;
        expect(below).toBeGreaterThan(-8);
        expect(below).toBeLessThan(32);
      });
      await expect(dialog.scrollTop).toBe(0);
      await expect(title.getBoundingClientRect().top).toBeGreaterThan(
        dialog.getBoundingClientRect().top,
      );
    }
  },
};

/**
 * Appearance → Style, scrolled to Size under the style template cards. Size is set to the size the
 * page is drawn at (Storybook's Size switch).
 */
export const AppearanceSize: Story = {
  decorators: [
    (Story, context) => (
      <SettingsContext.Provider
        value={{
          connection: "live",
          ready: true,
          snapshot: {
            status: "ok",
            revision: "0".repeat(64),
            client: "web",
            values: {
              ...DEFAULT_SETTING_VALUES,
              "appearance.size": isSize(context.globals.size) ? context.globals.size : defaultSize,
            },
            sources: { ...DEFAULT_SETTING_SOURCES },
            issues: [],
          },
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async ({ globals }) => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    const nav = within(dialog).getByRole("navigation", { name: "Settings categories" });
    await userEvent.click(within(nav).getByRole("button", { name: "Appearance" }));
    await userEvent.click(await within(nav).findByRole("button", { name: "Style" }));
    const size = await within(dialog).findByRole("radiogroup", { name: "Size" });
    // Below the cards, so it's scrolled to the middle of the page.
    size.scrollIntoView({ block: "center" });
    await waitFor(() => expect(size).toBeVisible());
    await expect(
      within(dialog).getByText("How much room buttons, fields, and rows take."),
    ).toBeVisible();
    const shown = isSize(globals.size) ? globals.size : defaultSize;
    const label = { small: "Small", normal: "Normal", large: "Large" }[shown];
    await expect(within(size).getByRole("radio", { name: label })).toBeChecked();
  },
};

/**
 * Workspace → Editor: Tabs, with its switch, the close buttons choice, the two tab order choices
 * and the open tab limit, the Contents mode layout, and Source mode's two size limits in MB.
 */
export const Editor: Story = {
  decorators: [
    (Story) => (
      <SettingsContext.Provider
        value={{
          connection: "live",
          ready: true,
          snapshot: {
            status: "ok",
            revision: "0".repeat(64),
            client: "web",
            values: { ...DEFAULT_SETTING_VALUES },
            sources: { ...DEFAULT_SETTING_SOURCES },
            issues: [],
          },
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    const nav = within(dialog).getByRole("navigation", { name: "Settings categories" });
    await waitFor(() => expect(within(nav).getByRole("list", { name: "Workspace" })).toBeVisible());
    await userEvent.click(within(nav).getByRole("button", { name: "Editor" }));
    const tabs = await within(dialog).findByRole("region", { name: "Tabs" });
    await expect(
      within(tabs).getByRole("switch", { name: "Open items in new tabs" }),
    ).not.toBeChecked();
    const closeButtons = within(tabs).getByRole("radiogroup", { name: "Close buttons on tabs" });
    await expect(within(closeButtons).getByRole("radio", { name: "All tabs" })).toBeChecked();
    await expect(
      within(closeButtons).getByRole("radio", { name: "Current tab and hover" }),
    ).not.toBeChecked();
    await expect(within(tabs).getByText("Which tabs show a close button.")).toBeVisible();
    for (const [name, description] of [
      ["Tab shown after closing", "Tab that shows after you close the current one."],
      ["Tab switching order", "Order the keyboard moves through tabs."],
    ] as const) {
      const order = within(tabs).getByRole("radiogroup", { name });
      await expect(within(order).getByRole("radio", { name: "Most recent" })).toBeChecked();
      await expect(within(order).getByRole("radio", { name: "Row order" })).not.toBeChecked();
      await expect(within(tabs).getByText(description)).toBeVisible();
    }
    const tabLimit = within(tabs).getByRole("spinbutton", { name: "Open tab limit" });
    await expect(tabLimit).toHaveValue(0);
    await expect(tabLimit).toHaveAccessibleDescription(
      "tabs Maximum number of tabs that can be open at once. 0 means no limit.",
    );
    const contents = await within(dialog).findByRole("region", { name: "Contents mode" });
    const layout = within(contents).getByRole("radiogroup", { name: "Layout" });
    await expect(within(layout).getByRole("radio", { name: "Grid" })).toBeChecked();
    await expect(within(layout).getByRole("radio", { name: "List" })).not.toBeChecked();
    await expect(
      within(contents).getByText(
        "Changing the default layout won't affect layouts you chose for individual folders.",
      ),
    ).toBeVisible();
    // No folder has its own layout yet.
    await expect(within(contents).queryByRole("button", { name: "Reset selections" })).toBeNull();
    const section = await within(dialog).findByRole("region", { name: "Source mode" });
    await waitFor(() =>
      expect(
        within(section).getByRole("spinbutton", {
          name: "Warning limit",
        }),
      ).toHaveValue(5),
    );
    await expect(
      within(section).getByRole("spinbutton", {
        name: "Download-only limit",
      }),
    ).toHaveValue(50);
    await expect(within(dialog).getAllByText(saveNote)).toHaveLength(1);
  },
};

/** The settings of someone who chose layouts for single folders or pages. */
const withOwnLayouts =
  (own: Partial<NidoSettings>): Decorator =>
  (Story) => (
    <SettingsContext.Provider
      value={{
        connection: "live",
        ready: true,
        snapshot: {
          status: "ok",
          revision: "0".repeat(64),
          client: "web",
          values: { ...DEFAULT_SETTING_VALUES, ...own },
          sources: DEFAULT_SETTING_SOURCES,
          issues: [],
        },
      }}
    >
      <Story />
    </SettingsContext.Provider>
  );

/** On desktop, Reset selections sits beside the layout note, vertically centered. */
export const EditorWithFolderLayouts: Story = {
  decorators: [
    withOwnLayouts({
      "contents.folderLayouts": { "01900000-0000-7000-8000-0000000000ff": "list" },
    }),
  ],
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Editor" }));
    const contents = await within(dialog).findByRole("region", { name: "Contents mode" });
    const note = within(contents)
      .getByText(/^Changing the default layout/)
      .getBoundingClientRect();
    const reset = within(contents)
      .getByRole("button", { name: "Reset selections" })
      .getBoundingClientRect();
    await expect(reset.left).toBeGreaterThan(note.right);
    const offCenter = note.top + note.height / 2 - (reset.top + reset.height / 2);
    await expect(Math.abs(offCenter)).toBeLessThanOrEqual(1);
  },
};

/** Pages with their own property layout have Reset selections too, below Property layout's note. */
export const PagesWithOwnLayouts: Story = {
  decorators: [
    withOwnLayouts({
      "pages.ownPropertyLayouts": {
        [demoItem("areas/health").id ?? ""]: "compact",
        [demoItem("projects/general-project").id ?? ""]: "minimized",
      },
    }),
  ],
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Pages" }));
    const mode = await within(dialog).findByRole("region", { name: "Page mode" });
    const reset = within(mode).getByRole("button", { name: "Reset selections" });
    reset.scrollIntoView({ block: "center" });
    // The button can be in the DOM while the Settings window is still transparent.
    await waitFor(() => expect(reset).toBeVisible());
  },
};

/**
 * Content → Files: the Hidden files section, with two switches and the Other hidden files list,
 * then Names, with Duplicate names on Ask every time.
 */
export const Files: Story = {
  decorators: [
    (Story) => (
      <SettingsContext.Provider
        value={{
          connection: "live",
          ready: true,
          snapshot: {
            status: "ok",
            revision: "0".repeat(64),
            client: "web",
            values: { ...DEFAULT_SETTING_VALUES },
            sources: { ...DEFAULT_SETTING_SOURCES },
            issues: [],
          },
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    const nav = within(dialog).getByRole("navigation", { name: "Settings categories" });
    await waitFor(() => expect(within(nav).getByRole("list", { name: "Content" })).toBeVisible());
    await userEvent.click(within(nav).getByRole("button", { name: "Files" }));
    const page = await within(dialog).findByRole("region", { name: "Hidden files" });
    await waitFor(() =>
      expect(within(page).getByRole("switch", { name: "Hide dotfiles" })).toBeVisible(),
    );
    await expect(
      within(page).getByRole("switch", { name: "Hide Git-ignored files" }),
    ).toBeVisible();
    await expect(within(page).getByRole("group", { name: "Other hidden files" })).toBeVisible();
    const names = within(dialog).getByRole("region", { name: "Names" });
    const duplicateNames = within(names).getByRole("radiogroup", { name: "Duplicate names" });
    await expect(
      within(duplicateNames).getByRole("radio", { name: "Ask every time" }),
    ).toBeChecked();
    await expect(
      within(duplicateNames).getByRole("radio", { name: "Keep both" }),
    ).not.toBeChecked();
    await expect(
      within(duplicateNames).getByRole("radio", { name: "Replace (existing item goes to trash)" }),
    ).not.toBeChecked();
    await expect(within(dialog).getAllByText(saveNote)).toHaveLength(1);
  },
};

/**
 * Check Sorting under Explorer and Pages list, Page mode, and Folder names under Pages.
 */
export const Features: Story = {
  decorators: [
    (Story) => (
      <SettingsContext.Provider
        value={{
          connection: "live",
          ready: true,
          snapshot: {
            status: "ok",
            revision: "0".repeat(64),
            client: "web",
            values: { ...DEFAULT_SETTING_VALUES },
            sources: { ...DEFAULT_SETTING_SOURCES },
            issues: [],
          },
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    const nav = within(dialog).getByRole("navigation", { name: "Settings categories" });
    await waitFor(() => expect(within(nav).getByRole("list", { name: "Features" })).toBeVisible());
    await userEvent.click(within(nav).getByRole("button", { name: "Explorer" }));
    const sorting = await within(dialog).findByRole("region", { name: "Sorting" });
    await waitFor(() =>
      expect(within(sorting).getByRole("combobox", { name: "Sort by" })).toBeVisible(),
    );
    await userEvent.click(within(nav).getByRole("button", { name: "Pages" }));
    const list = await within(dialog).findByRole("region", { name: "Pages list" });
    await expect(within(list).getByRole("combobox", { name: "Order" })).toBeVisible();
    await expect(within(list).queryByRole("combobox", { name: "Folders" })).toBeNull();
    const mode = await within(dialog).findByRole("region", { name: "Page mode" });
    await expect(within(mode).getByRole("spinbutton", { name: "Warning limit" })).toHaveValue(2000);
    await expect(within(mode).getByRole("combobox", { name: "Property layout" })).toHaveTextContent(
      "Full",
    );
    await expect(within(mode).getByRole("switch", { name: "Check spelling" })).toBeChecked();
    const names = await within(dialog).findByRole("region", { name: "Folder names" });
    await expect(within(names).getByRole("combobox", { name: "Word separator" })).toHaveTextContent(
      "Dash (trip-plan)",
    );
    const nameCase = within(names).getByRole("radiogroup", { name: "Capitalization" });
    await expect(within(nameCase).getByRole("radio", { name: "Lowercase (iphone)" })).toBeChecked();
    await expect(within(dialog).getAllByText(saveNote)).toHaveLength(1);
  },
};

/**
 * In Chats → Conversation, both scrolling switches are on, and the defaults are “Morphing mark” for
 * Activity indicator, “Answer only” for Finished replies, “In the reply” for To-do list placement
 * and 5 steps for To-do list length.
 */
export const Chats: Story = {
  decorators: Features.decorators,
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    const nav = within(dialog).getByRole("navigation", { name: "Settings categories" });
    await waitFor(() => expect(within(nav).getByRole("list", { name: "Features" })).toBeVisible());
    await userEvent.click(within(nav).getByRole("button", { name: "Chats" }));
    const conversation = await within(dialog).findByRole("region", { name: "Conversation" });
    for (const key of ["chats.conversation.sentToTop", "chats.conversation.followReplies"] as const)
      await expect(
        within(conversation).getByRole("switch", { name: SETTING_TEXT[key].title }),
      ).toBeChecked();
    const indicator = within(conversation).getByRole("radiogroup", { name: "Activity indicator" });
    await expect(within(indicator).getByRole("radio", { name: "Morphing mark" })).toBeChecked();
    await expect(within(indicator).getByRole("radio", { name: "Dot" })).not.toBeChecked();
    await expect(
      within(conversation).getByText("Choose how agent activity is displayed."),
    ).toBeVisible();
    const finished = within(conversation).getByRole("radiogroup", { name: "Finished replies" });
    await expect(within(finished).getByRole("radio", { name: "Answer only" })).toBeChecked();
    await expect(
      within(finished).getByRole("radio", { name: "Answer and notes" }),
    ).not.toBeChecked();
    await expect(
      within(conversation).getByText(
        "Choose which sections stay expanded after an agent finishes.",
      ),
    ).toBeVisible();
    const placement = within(conversation).getByRole("radiogroup", {
      name: "To-do list placement",
    });
    await expect(within(placement).getByRole("radio", { name: "In the reply" })).toBeChecked();
    await expect(
      within(placement).getByRole("radio", { name: "Above the message box" }),
    ).not.toBeChecked();
    await expect(
      within(placement).getByRole("radio", {
        name: "In the reply, with a strip above the message box",
      }),
    ).not.toBeChecked();
    await expect(
      within(conversation).getByText("Where the agent's to-do list shows while it works."),
    ).toBeVisible();
    const length = within(conversation).getByRole("radiogroup", { name: "To-do list length" });
    await expect(
      within(length).getByRole("radio", { name: "5 steps around the current one" }),
    ).toBeChecked();
    await expect(within(length).getByRole("radio", { name: "Full list" })).not.toBeChecked();
    await expect(within(length).getByRole("radio", { name: "One line" })).not.toBeChecked();
    await expect(
      within(conversation).getByText("How much of a long to-do list shows."),
    ).toBeVisible();
  },
};

/**
 * One About page under Help: the Nido lockup, its version and what Nido is at the top, then
 * Credits, listed in the sidebar, with Icons, then Agent logos, then PDF reader, then Video and
 * audio under it.
 */
export const About: Story = {
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    const nav = within(dialog).getByRole("navigation", { name: "Settings categories" });
    // The dialog fades in, so wait for it before checking what's visible.
    await waitFor(() => expect(within(nav).getByRole("list", { name: "Help" })).toBeVisible());
    await userEvent.click(within(nav).getByRole("button", { name: "About" }));
    await waitFor(() =>
      expect(within(dialog).getByText(/Solar Icons Set by 480 Design/)).toBeVisible(),
    );
    await expect(within(dialog).getByRole("img", { name: "Nido" })).toBeVisible();
    await expect(within(dialog).getByText(`Version ${version}`)).toBeVisible();
    const tagline = within(dialog).getByText("Your private context layer and workspace.");
    const intro = within(dialog).getByText(
      "Own your context once and use it everywhere, with any AI assistant, agent, or app you trust.",
    );
    await expect(tagline).toBeVisible();
    await expect(intro).toBeVisible();
    // The tagline is a row title and the description is a description, before the Credits section.
    await expect(fontSize(tagline)).toBe(fontSize(within(dialog).getByText("Solar icons")));
    await expect(fontSize(intro)).toBe(
      fontSize(within(dialog).getByText("Icon libraries Nido uses.")),
    );
    await expect(
      intro.compareDocumentPosition(within(dialog).getByRole("heading", { name: "Credits" })),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await expect(within(dialog).getByRole("heading", { name: "Credits" })).toBeVisible();
    await expect(within(dialog).getByRole("heading", { name: "Icons" })).toBeVisible();
    await expect(within(dialog).getByText("Icon libraries Nido uses.")).toBeVisible();
    // About has no settings, so it has no save note.
    await expect(within(dialog).queryByText(saveNote)).toBeNull();
    // A library's name is a row title; its credit line is a description under it.
    const libraryName = within(dialog).getByText("Solar icons");
    const creditLine = within(dialog).getByText(/Solar Icons Set by 480 Design/);
    await expect(
      fontSize(within(dialog).getByRole("heading", { name: "Credits" })),
    ).toBeGreaterThan(fontSize(libraryName));
    await expect(fontSize(libraryName)).toBeGreaterThan(fontSize(creditLine));
    await expect(fontSize(creditLine)).toBe(
      fontSize(within(dialog).getByText("Icon libraries Nido uses.")),
    );
    await expect(getComputedStyle(creditLine).color).toBe(
      getComputedStyle(within(dialog).getByText("Icon libraries Nido uses.")).color,
    );
    await expect(within(dialog).queryByText(saveNote)).toBeNull();
    // About, chosen, lists Credits in the sidebar; choosing Credits jumps there.
    await userEvent.click(within(nav).getByRole("button", { name: "Credits" }));
    await expect(within(dialog).getByText("Credits", { selector: "h4 span" })).toHaveFocus();
    await expect(within(dialog).getByRole("link", { name: "CC BY 4.0 notice" })).toHaveAttribute(
      "href",
      "/licenses/solar-icons/LICENSE-THIRD-PARTY",
    );
    // Agent logos follow Icons: whose trademark each logo is, with no license to link.
    const agentLogos = within(dialog).getByRole("heading", { name: "Agent logos" });
    await expect(
      within(dialog).getByRole("heading", { name: "Icons" }).compareDocumentPosition(agentLogos),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const logoCredits = within(dialog).getByRole("list", { name: "Agent logos" });
    await expect(
      within(logoCredits).getByText(/^The Claude logo is a trademark of Anthropic, PBC/),
    ).toBeVisible();
    await expect(within(logoCredits).queryAllByRole("link")).toEqual([]);
    // PDF reader follows Agent logos, with pdf.js and what it ships with.
    const pdfReader = within(dialog).getByRole("heading", { name: "PDF reader" });
    await expect(agentLogos.compareDocumentPosition(pdfReader)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    await expect(
      within(dialog).getByText("Libraries and fonts Nido uses to show PDFs."),
    ).toBeVisible();
    const pdfCredits = within(dialog).getByRole("list", { name: "PDF reader" });
    for (const name of ["PDF.js", "PDF.js image decoders", "Adobe CMaps", "Standard fonts"]) {
      await expect(within(pdfCredits).getByText(name, { exact: true })).toBeVisible();
    }
    await expect(
      within(pdfCredits).getByRole("link", { name: "Liberation license" }),
    ).toHaveAttribute("href", "/licenses/pdfjs/standard_fonts/LICENSE_LIBERATION");
    const media = within(dialog).getByRole("list", { name: "Video and audio" });
    await expect(
      within(dialog).getByText("Libraries Nido uses to play video and audio."),
    ).toBeVisible();
    await expect(
      within(media).getByText("© 2025-present Video.js contributors, Apache License 2.0."),
    ).toBeVisible();
    await expect(
      within(media).getByText("© Meta Platforms, Inc. and affiliates, MIT License."),
    ).toBeVisible();
    await expect(
      within(media)
        .getAllByRole("link", { name: "License" })
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/licenses/videojs/LICENSE", "/licenses/react-compiler-runtime/LICENSE"]);
  },
};

/**
 * Only the selected category lists its sections, in page order. Choosing one scrolls to it and
 * moves focus to its heading.
 */
export const SectionNavigation: Story = {
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    const nav = within(dialog).getByRole("navigation", { name: "Settings categories" });
    // General, where it opens, has no sections, and Appearance isn't chosen yet.
    await expect(within(nav).queryByRole("button", { name: "Theme" })).not.toBeInTheDocument();
    await userEvent.click(within(nav).getByRole("button", { name: "Appearance" }));
    await userEvent.click(await within(nav).findByRole("button", { name: "Theme" }));
    await waitFor(() =>
      expect(within(dialog).getByRole("heading", { name: "Appearance" })).toBeVisible(),
    );
    await expect(within(dialog).getByText("Theme", { selector: "h4 span" })).toHaveFocus();

    // Another category takes the section links with it.
    await userEvent.click(within(nav).getByRole("button", { name: "Files" }));
    await expect(within(nav).queryByRole("button", { name: "Theme" })).not.toBeInTheDocument();
    await expect(within(nav).getByRole("button", { name: "Hidden files" })).toBeVisible();
  },
};

/**
 * Appearance has Theme, Style, Surfaces, Icons, Notifications, Maximize, and Layout. Style
 * has a card for each style template, then Size. Icons has a group per icon pack, each with its pack row and its icon overrides; the interface icon overrides
 * list starts collapsed. Notifications has the Notification position choice.
 */
export const AppearanceStructure: Story = {
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    const nav = within(dialog).getByRole("navigation", { name: "Settings categories" });
    await userEvent.click(within(nav).getByRole("button", { name: "Appearance" }));
    await waitFor(() => expect(within(nav).getByRole("button", { name: "Icons" })).toBeVisible());
    const style = await within(dialog).findByRole("region", { name: "Style" });
    await expect(within(style).getByRole("radiogroup", { name: "Style template" })).toBeVisible();
    await expect(within(style).getByRole("radio", { name: "Soft" })).toBeChecked();
    await expect(within(style).getByRole("radio", { name: "Compact" })).not.toBeChecked();
    // Size sits under the cards.
    await expect(within(style).getByRole("radiogroup", { name: "Size" })).toBeVisible();
    const icons = await within(dialog).findByRole("region", { name: "Icons" });
    // Each pack's row heads its group; there are no separate group headings.
    await expect(within(icons).queryByRole("heading", { name: "File icon pack" })).toBeNull();
    await expect(within(icons).getByRole("combobox", { name: "File icon pack" })).toBeVisible();
    await expect(within(icons).getByText("File icon overrides are coming later.")).toBeVisible();
    await expect(
      within(icons).getByRole("combobox", { name: "Interface icon pack" }),
    ).toBeVisible();
    const overrides = within(icons).getByRole("button", {
      name: "Icon overrides",
      expanded: false,
    });
    await expect(within(dialog).queryByRole("group", { name: "Icon overrides" })).toBeNull();

    // One type hierarchy: page title, then section heading, then row title, then description.
    const pageTitle = within(dialog).getByRole("heading", { name: "Appearance" });
    const sectionHeading = within(dialog).getByRole("heading", { name: "Icons" });
    const rowTitle = within(dialog).getByText("Color theme", { selector: "p" });
    const description = within(dialog).getByText("Light or dark colors for everything in Nido.");
    await expect(fontSize(pageTitle)).toBeGreaterThan(fontSize(sectionHeading));
    await expect(fontSize(sectionHeading)).toBeGreaterThan(fontSize(rowTitle));
    await expect(fontSize(rowTitle)).toBeGreaterThan(fontSize(description));
    await expect(fontSize(within(icons).getByText("Icon overrides", { selector: "button" }))).toBe(
      fontSize(rowTitle),
    );

    await userEvent.click(within(nav).getByRole("button", { name: "Icons" }));
    await expect(within(dialog).getByText("Icons", { selector: "h4 span" })).toHaveFocus();
    await userEvent.click(overrides);
    await expect(within(dialog).getByRole("group", { name: "Icon overrides" })).toBeVisible();

    await userEvent.click(within(nav).getByRole("button", { name: "Notifications" }));
    const notifications = within(dialog).getByRole("region", { name: "Notifications" });
    const position = within(notifications).getByRole("combobox", {
      name: "Notification position",
    });
    await expect(position).toHaveTextContent("Bottom right");
    const positionText = within(notifications).getByText(
      "Choose where notifications appear on the screen.",
    );
    await expect(positionText).toBeVisible();
    await expect(position.getAttribute("aria-describedby")?.split(" ")).toContain(positionText.id);
  },
};

export const ChoosingACategory: Story = {
  play: async ({ args }) => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    await userEvent.click(within(dialog).getByRole("button", { name: "About" }));
    await waitFor(() =>
      expect(within(dialog).getByRole("heading", { name: "About" })).toBeVisible(),
    );
    await expect(within(dialog).getByRole("button", { name: "About" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Close settings" }));
    await expect(args.onClose).toHaveBeenCalledOnce();
  },
};

/** The groups are plain labels in the order App, Workspace, Content, Features, Help. */
export const GroupLabels: Story = {
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    const nav = within(dialog).getByRole("navigation", { name: "Settings categories" });
    const labels = ["App", "Workspace", "Content", "Features", "Help"];
    // The dialog fades in, so wait for it before checking what's visible.
    await waitFor(() => expect(within(nav).getByRole("list", { name: "App" })).toBeVisible());
    for (const name of labels) {
      await expect(within(nav).getByRole("list", { name })).toBeVisible();
      await expect(within(nav).queryByRole("button", { name })).toBeNull();
    }
    const order = within(nav)
      .getAllByRole("list")
      .map(
        (list) => document.getElementById(list.getAttribute("aria-labelledby") ?? "")?.textContent,
      )
      .filter((label) => label !== undefined);
    await expect(order).toEqual(labels);
  },
};

/** Opened from an entry: Esc and Close close it and focus returns; the shortcut opens it again. */
export const OpenAndClose: Story = {
  render: () => (
    <SettingsWindowProvider>
      <div className="p-6">
        <OpenSettingsButton />
      </div>
    </SettingsWindowProvider>
  ),
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    const opener = within(canvasElement).getByRole("button", { name: "Open settings" });
    await userEvent.click(opener);
    const dialog = body.getByRole("dialog", { name: "Settings" });
    await expect(within(dialog).getByRole("button", { name: "General" })).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());

    await userEvent.keyboard("{Control>},{/Control}");
    await waitFor(() => expect(body.getByRole("dialog", { name: "Settings" })).toBeVisible());
    await userEvent.click(body.getByRole("button", { name: "Close settings" }));
    await waitFor(() => expect(opener).toHaveFocus());
  },
};

const phone = { viewport: { value: "phone" } };
const settingsDialog = () => within(document.body).getByRole("dialog", { name: "Settings" });

/** Whether `dialog` fills the window, with no corners or border. */
async function fillsTheScreen(dialog: HTMLElement) {
  const box = dialog.getBoundingClientRect();
  await expect([box.left, box.top, box.width, box.height]).toEqual([
    0,
    0,
    window.innerWidth,
    window.innerHeight,
  ]);
  const style = getComputedStyle(dialog);
  await expect(style.borderTopLeftRadius).toBe("0px");
  await expect(style.borderTopWidth).toBe("0px");
}

/**
 * Waits for the window to finish opening on a phone. It fades in from fully clear while it grows
 * from 95% to the screen's size, so once it fills the screen it has faded in too. Until the
 * browser draws a frame nothing in it counts as visible, which can take over a second on a busy
 * machine.
 */
async function openOnAPhone(dialog: HTMLElement) {
  await waitFor(() => fillsTheScreen(dialog), { timeout: 5_000 });
}

/**
 * On a phone the window fills the screen and opens on the list of categories, under their group
 * labels, with focus on the category it showed last. No page shows beside it.
 */
export const PhoneList: Story = {
  globals: phone,
  play: async () => {
    const dialog = settingsDialog();
    await waitFor(() => fillsTheScreen(dialog));
    const list = within(dialog).getByRole("navigation", { name: "Settings categories" });
    await expect(within(list).getByRole("heading", { name: "Settings" })).toBeVisible();
    for (const name of ["App", "Workspace", "Content", "Features", "Help"]) {
      await expect(within(list).getByRole("list", { name })).toBeVisible();
    }
    await expect(within(list).getByRole("button", { name: "General" })).toHaveFocus();
    await expect(within(dialog).queryByRole("region")).toBeNull();
    await expect(within(dialog).getByRole("button", { name: "Close settings" })).toBeVisible();
  },
};
export const PhoneListDark: Story = { ...PhoneList, globals: { ...phone, theme: "dark" } };

/**
 * Choosing a category shows its page full width, with a back arrow and the close button beside
 * its title, and focus on the back arrow. The back arrow shows the list again, with focus on the
 * category's row. The window keeps its name, and the page's title is the size of the list's.
 */
export const PhoneSection: Story = {
  globals: phone,
  play: async () => {
    const dialog = settingsDialog();
    await openOnAPhone(dialog);
    const listTitle = fontSize(within(dialog).getByRole("heading", { name: "Settings" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Pages" }));
    const page = within(dialog).getByRole("region", { name: "Pages" });
    await expect(within(dialog).queryByRole("navigation")).toBeNull();
    const back = within(page).getByRole("button", { name: "All settings" });
    await expect(back).toHaveFocus();
    await expect(within(page).getByRole("button", { name: "Close settings" })).toBeVisible();
    await expect(within(page).getByText("Warning limit", { selector: "p" })).toBeVisible();
    await expect(within(page).getByText(saveNote)).toBeVisible();
    // The page's title is the size of the list's, and of its section headings.
    const title = fontSize(within(page).getByRole("heading", { name: "Pages", level: 3 }));
    await expect(title).toBe(listTitle);
    await expect(title).toBe(fontSize(within(page).getByRole("heading", { name: "Page mode" })));
    await expect(settingsDialog()).toBe(dialog);
    await fillsTheScreen(dialog);

    await userEvent.click(back);
    const list = within(dialog).getByRole("navigation", { name: "Settings categories" });
    await expect(within(list).getByRole("button", { name: "Pages" })).toHaveFocus();
    await expect(within(dialog).queryByRole("region")).toBeNull();
  },
};
export const PhoneSectionDark: Story = { ...PhoneSection, globals: { ...phone, theme: "dark" } };

/**
 * From the keyboard: Enter opens a category's page and Enter on the back arrow comes back; Escape
 * closes the window from the list and from a page.
 */
export const PhoneKeyboard: Story = {
  globals: phone,
  play: async ({ args }) => {
    const dialog = settingsDialog();
    await openOnAPhone(dialog);
    await expect(within(dialog).getByRole("button", { name: "General" })).toHaveFocus();
    await userEvent.tab();
    await expect(within(dialog).getByRole("button", { name: "Devices" })).toHaveFocus();
    await userEvent.tab();
    await expect(within(dialog).getByRole("button", { name: "Connected apps" })).toHaveFocus();
    await userEvent.tab();
    await expect(within(dialog).getByRole("button", { name: "Appearance" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(within(dialog).getByRole("heading", { name: "Appearance" })).toBeVisible();
    await expect(within(dialog).getByRole("button", { name: "All settings" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(within(dialog).getByRole("button", { name: "Appearance" })).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Escape}");
    await expect(args.onClose).toHaveBeenCalledOnce();
  },
};

/** Escape closes the window from the list too. */
export const PhoneEscapeOnList: Story = {
  globals: phone,
  play: async ({ args }) => {
    await waitFor(() => expect(settingsDialog()).toBeVisible());
    await userEvent.keyboard("{Escape}");
    await expect(args.onClose).toHaveBeenCalledOnce();
  },
};

/**
 * From a tablet's width up nothing changes: the window floats over the dimmed app, with its
 * corners, and the sidebar is beside the page.
 */
export const SideBySideOnATablet: Story = {
  globals: { viewport: { value: "tablet" } },
  play: async () => {
    const dialog = settingsDialog();
    const nav = within(dialog).getByRole("navigation", { name: "Settings categories" });
    const page = within(dialog).getByRole("region", { name: "General" });
    await waitFor(() =>
      expect(nav.getBoundingClientRect().right).toBeLessThanOrEqual(
        page.getBoundingClientRect().left,
      ),
    );
    await expect(dialog.getBoundingClientRect().width).toBeLessThan(window.innerWidth);
    await expect(getComputedStyle(dialog).borderTopLeftRadius).not.toBe("0px");
    await expect(within(nav).getByRole("button", { name: "General" })).toHaveFocus();
  },
};

/** A click on the dimmed backdrop closes the window. */
export const BackdropClick: Story = {
  play: async ({ args }) => {
    const overlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]');
    await expect(overlay).not.toBeNull();
    if (overlay) await userEvent.click(overlay);
    await expect(args.onClose).toHaveBeenCalledOnce();
  },
};

/**
 * settings.json can't be used: one banner above the page says why, with the disabled Open
 * settings.json, on every page. The controls are disabled and point to it; none repeats it.
 */
export const BrokenFile: Story = {
  decorators: [
    (Story) => (
      <SettingsContext.Provider
        value={{
          connection: "live",
          ready: true,
          snapshot: {
            status: "invalid",
            revision: null,
            client: null,
            values: {
              ...DEFAULT_SETTING_VALUES,
            },
            sources: {
              ...DEFAULT_SETTING_SOURCES,
            },
            issues: [
              {
                severity: "error",
                code: "syntax-error",
                line: 3,
                column: 1,
                message: "Missing comma on line 3, column 1.",
              },
            ],
          },
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    const reason =
      "Fix “settings.json” first: Missing comma on line 3, column 1. Run nido settings validate to check it.";
    await waitFor(() => expect(within(dialog).getByRole("alert")).toBeVisible());
    await expect(within(dialog).getByRole("alert")).toHaveTextContent(reason);
    const nav = within(dialog).getByRole("navigation", { name: "Settings categories" });
    await userEvent.click(within(nav).getByRole("button", { name: "Appearance" }));
    await userEvent.click(await within(dialog).findByRole("button", { name: "Icon overrides" }));
    await within(dialog).findByRole("group", { name: "Icon overrides" });
    await expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
    await expect(
      within(dialog).getAllByRole("button", { name: "Open settings.json" }),
    ).toHaveLength(1);
    await expect(within(dialog).getByRole("radio", { name: "Dark" })).toBeDisabled();
    await expect(
      within(dialog).getByRole("radiogroup", { name: "Color theme" }),
    ).toHaveAccessibleDescription(`Light or dark colors for everything in Nido. ${reason}`);
    await expect(
      within(dialog).getByRole("group", { name: "Icon overrides" }),
    ).toHaveAccessibleDescription(reason);
  },
};

/**
 * Without the API (the default in these stories), with the page's connection notice showing: no
 * banner of the window's own. The disabled controls still give the reason to screen readers.
 */
export const Offline: Story = {
  beforeEach: withConnection("unreachable"),
  play: async () => {
    const dialog = within(document.body).getByRole("dialog", { name: "Settings" });
    await waitFor(() =>
      expect(within(dialog).getByText("Unable to connect to the server.")).toHaveClass("sr-only"),
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Appearance" }));
    await within(dialog).findByRole("radiogroup", { name: "Color theme" });
    await expect(within(dialog).getByRole("alert")).toHaveClass("sr-only");
    await expect(within(dialog).queryByRole("button", { name: "Open settings.json" })).toBeNull();
    await expect(
      within(dialog).getByRole("radiogroup", { name: "Color theme" }),
    ).toHaveAccessibleDescription(
      "Light or dark colors for everything in Nido. Unable to connect to the server.",
    );
  },
};
