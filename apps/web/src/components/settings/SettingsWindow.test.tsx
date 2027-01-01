import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsContext } from "@/settings/settings-context";
import { SettingsWindow } from "./SettingsWindow";
import type { SettingsPlace } from "./settings-window-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

const snapshot: SettingsSnapshot = {
  status: "ok",
  revision: "0".repeat(64),
  client: null,
  values: {
    ...DEFAULT_SETTING_VALUES,
  },
  sources: {
    ...DEFAULT_SETTING_SOURCES,
  },
  issues: [],
};

const saveNote = "Changes are saved automatically and applied instantly.";

function renderWindow(place?: SettingsPlace) {
  return render(
    <SettingsContext.Provider value={{ connection: "live", snapshot, ready: true }}>
      <SettingsWindow place={place} onClose={() => {}} />
    </SettingsContext.Provider>,
  );
}

function jumpToTheme() {
  const scrollIntoView = vi.fn();
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(scrollIntoView);
  renderWindow();
  const nav = screen.getByRole("navigation", { name: "Settings categories" });
  fireEvent.click(within(nav).getByRole("button", { name: "Appearance" }));
  fireEvent.click(within(nav).getByRole("button", { name: "Theme" }));
  return scrollIntoView;
}

describe("SettingsWindow", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  // The page's CSS chooses smooth or instant, so the shared reduced-motion policy applies.
  it("scrolls to a chosen section and leaves the motion to CSS", () => {
    expect(jumpToTheme()).toHaveBeenLastCalledWith({ block: "start" });
    const heading = screen.getByRole("heading", { name: "Theme" });
    expect(heading.closest(".overflow-y-auto")).toHaveClass("scroll-smooth");
  });

  it.each([false, true])("opens at the given section (phone: %s)", async (phone) => {
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    vi.stubGlobal("matchMedia", (media: string) => ({
      matches: phone,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    renderWindow({ category: "appearance", section: "appearance.theme" });
    const heading = screen.getByRole("heading", { name: "Theme" });
    await waitFor(() => expect(heading.contains(document.activeElement)).toBe(true));
  });

  it("shows the save note once, under a page with settings and not under the sidebar", () => {
    jumpToTheme();
    const note = screen.getAllByText(saveNote);
    expect(note).toHaveLength(1);
    const nav = screen.getByRole("navigation", { name: "Settings categories" });
    expect(screen.getByRole("region", { name: "Appearance" })).toContainElement(note[0]!);
    expect(nav).not.toContainElement(note[0]!);
    // Outside the scrolling page, so it stays in view.
    expect(note[0]!.closest(".overflow-y-auto")).toBeNull();
  });

  it("hides the save note on pages without settings", () => {
    jumpToTheme();
    const nav = screen.getByRole("navigation", { name: "Settings categories" });
    fireEvent.click(within(nav).getByRole("button", { name: "About" }));
    expect(screen.getByRole("region", { name: "About" })).toBeInTheDocument();
    expect(screen.queryByText(saveNote)).toBeNull();
  });

  it("lists the groups in order as plain labels, App first", () => {
    renderWindow();
    const nav = screen.getByRole("navigation", { name: "Settings categories" });
    const labelOf = (list: HTMLElement) =>
      document.getElementById(list.getAttribute("aria-labelledby") ?? "")?.textContent;
    const lists = within(nav).getAllByRole("list", {
      name: /^(App|Workspace|Content|Features|Help)$/,
    });
    expect(lists.map(labelOf)).toEqual(["App", "Workspace", "Content", "Features", "Help"]);
    // A label, not a control: nothing in the sidebar expands or collapses.
    expect(within(nav).queryByRole("button", { name: "Workspace" })).toBeNull();
    expect(within(nav).queryAllByRole("button", { expanded: true })).toEqual([]);
    expect(within(nav).queryAllByRole("button", { expanded: false })).toEqual([]);
    expect(within(nav).getByRole("list", { name: "Workspace" })).toContainElement(
      within(nav).getByRole("button", { name: "Editor" }),
    );
    expect(within(nav).getByRole("list", { name: "Features" })).toContainElement(
      within(nav).getByRole("button", { name: "Pages" }),
    );
  });

  it("lists section links only under the selected category", () => {
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    renderWindow();
    const nav = screen.getByRole("navigation", { name: "Settings categories" });
    const sectionLinks = () =>
      [
        "Theme",
        "Icons",
        "Tabs",
        "Contents mode",
        "Source mode",
        "Hidden files",
        "Trash",
        "Sorting",
        "Pages list",
        "Page mode",
      ].filter((name) => within(nav).queryByRole("button", { name }) !== null);
    // General, where it opens, has no sections.
    expect(sectionLinks()).toEqual([]);
    fireEvent.click(within(nav).getByRole("button", { name: "Editor" }));
    expect(sectionLinks()).toEqual(["Tabs", "Contents mode", "Source mode"]);
    fireEvent.click(within(nav).getByRole("button", { name: "Files" }));
    expect(sectionLinks()).toEqual(["Hidden files", "Trash"]);
    fireEvent.click(within(nav).getByRole("button", { name: "Pages" }));
    expect(sectionLinks()).toEqual(["Pages list", "Page mode"]);
  });

  it("shows the Hidden files settings on the Files page, saved as the Web's values", () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    renderWindow();
    const nav = screen.getByRole("navigation", { name: "Settings categories" });
    fireEvent.click(within(nav).getByRole("button", { name: "Files" }));
    const page = screen.getByRole("region", { name: "Files" });
    expect(within(page).getByRole("heading", { name: "Hidden files" })).toBeInTheDocument();
    expect(within(page).getByRole("switch", { name: "Hide dotfiles" })).toBeChecked();
    expect(within(page).getByRole("switch", { name: "Hide Git-ignored files" })).not.toBeChecked();
    expect(within(page).getByRole("group", { name: "Other hidden files" })).toBeInTheDocument();
    expect(within(page).getByText(saveNote)).toBeInTheDocument();

    fireEvent.click(within(page).getByRole("switch", { name: "Hide dotfiles" }));
    expect(fetch).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"files.hideDotfiles":false},"client":"web"}',
    });
  });

  function openEditor() {
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    renderWindow();
    const nav = screen.getByRole("navigation", { name: "Settings categories" });
    fireEvent.click(within(nav).getByRole("button", { name: "Editor" }));
    const page = screen.getByRole("region", { name: "Editor" });
    return { fetch, page };
  }

  it("shows Layout and its note on the Editor page, and saves List as the setting", () => {
    const { fetch, page } = openEditor();
    const section = within(page).getByRole("region", { name: "Contents mode" });
    const layout = within(section).getByRole("radiogroup", { name: "Layout" });
    expect(layout).toHaveAccessibleDescription(
      "Show files and folders in Contents mode as a grid or a list. Changing the default layout won't affect layouts you chose for individual folders.",
    );
    const note = within(section).getByText(
      "Changing the default layout won't affect layouts you chose for individual folders.",
    );
    expect(note).toHaveClass("nido-settings-note");
    // No folder has its own layout, so there's nothing to reset.
    expect(within(section).queryByRole("button", { name: "Reset selections" })).toBeNull();
    expect(within(layout).getByRole("radio", { name: "Grid" })).toBeChecked();
    fireEvent.click(within(layout).getByRole("radio", { name: "List" }));
    expect(fetch).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"contents.layout":"list"},"client":"web"}',
    });
  });

  const warn = { name: "Warning limit" };
  const downloadOnly = { name: "Download-only limit" };

  it("shows the Source mode limits on the Editor page and saves one when the field is left", () => {
    const { fetch, page } = openEditor();
    expect(within(page).getByRole("heading", { name: "Source mode" })).toBeInTheDocument();
    expect(within(page).getByRole("spinbutton", downloadOnly)).toHaveValue(50);
    expect(within(page).getByText(saveNote)).toBeInTheDocument();

    const field = within(page).getByRole("spinbutton", warn);
    expect(field).toHaveValue(5);
    fireEvent.change(field, { target: { value: "8" } });
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.blur(field);
    // Sent as the Web; the API keeps shared keys at the top level of settings.json.
    expect(fetch).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"source.warnAboveMB":8},"client":"web"}',
    });
  });

  it("saves on Enter, and not at all when the value didn't change", () => {
    const { fetch, page } = openEditor();
    const field = within(page).getByRole("spinbutton", downloadOnly);
    fireEvent.change(field, { target: { value: "50" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "120" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(fetch).toHaveBeenCalledWith(
      "/v1/settings",
      expect.objectContaining({
        body: '{"set":{"source.downloadOnlyAboveMB":120},"client":"web"}',
      }),
    );
  });

  it("keeps an invalid value in the field, says why and saves nothing", () => {
    const { fetch, page } = openEditor();
    const field = within(page).getByRole("spinbutton", warn);
    fireEvent.change(field, { target: { value: "0" } });
    fireEvent.blur(field);
    expect(within(page).getByRole("alert")).toHaveTextContent("Enter a number greater than 0.");
    expect(field).toHaveValue(0);
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription(
      expect.stringContaining("Enter a number greater than 0."),
    );

    fireEvent.change(field, { target: { value: "" } });
    expect(within(page).queryByRole("alert")).toBeNull();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(within(page).getByRole("alert")).toHaveTextContent("Enter a number greater than 0.");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the Download-only limit from going below the warning limit, in one plain sentence", async () => {
    const { fetch, page } = openEditor();
    const field = within(page).getByRole("spinbutton", downloadOnly);
    fireEvent.change(field, { target: { value: "3" } });
    fireEvent.blur(field);
    expect(within(page).getByRole("alert")).toHaveTextContent(
      "Download-only limit too low.Warning limit: 5 MBEnter 5 MB or more.",
    );
    expect(field).toHaveValue(3);
    expect(field).toHaveAttribute("aria-invalid", "true");
    // A valid value clears the error and is sent.
    fireEvent.change(field, { target: { value: "60" } });
    fireEvent.blur(field);
    expect(within(page).queryByRole("alert")).toBeNull();
    expect(field).toHaveAttribute("aria-invalid", "false");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      "/v1/settings",
      expect.objectContaining({
        body: '{"set":{"source.downloadOnlyAboveMB":60},"client":"web"}',
      }),
    );
    fetch.mockClear();
    // 60 is now the Download-only limit, though this test's snapshot never moves on.
    const warnField = within(page).getByRole("spinbutton", warn);
    fireEvent.change(warnField, { target: { value: "70" } });
    fireEvent.blur(warnField);
    // Checked once the Download-only save before it has finished.
    await waitFor(() =>
      expect(warnField).toHaveAccessibleDescription(
        expect.stringContaining("Enter more than 0 MB and no more than 60 MB."),
      ),
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  describe("the two limits, checked together", () => {
    /** Every limit pair the requests sent would leave, from the window's 5 and 50 MB. */
    function pairsSent(fetch: ReturnType<typeof vi.fn>) {
      const pair = { warn: 5, downloadOnly: 50 };
      return fetch.mock.calls.map((call: unknown[]) => {
        const init = call[1] as { body: string };
        const { set } = JSON.parse(init.body) as { set: Record<string, number> };
        pair.warn = set["source.warnAboveMB"] ?? pair.warn;
        pair.downloadOnly = set["source.downloadOnlyAboveMB"] ?? pair.downloadOnly;
        return { ...pair };
      });
    }
    const leave = (field: HTMLElement, value: string) => {
      fireEvent.change(field, { target: { value } });
      fireEvent.blur(field);
    };

    it("puts the error on the field just edited, then saves both once they fit", async () => {
      const { fetch, page } = openEditor();
      const warnField = within(page).getByRole("spinbutton", warn);
      const downloadField = within(page).getByRole("spinbutton", downloadOnly);
      leave(warnField, "60");
      expect(warnField).toHaveAttribute("aria-invalid", "true");
      expect(warnField).toHaveAccessibleDescription(
        expect.stringContaining("Enter more than 0 MB and no more than 50 MB."),
      );
      expect(downloadField).toHaveAttribute("aria-invalid", "false");
      expect(fetch).not.toHaveBeenCalled();

      leave(downloadField, "70");
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      expect(pairsSent(fetch)).toEqual([{ warn: 60, downloadOnly: 70 }]);
      expect(warnField).toHaveAttribute("aria-invalid", "false");
      expect(downloadField).toHaveAttribute("aria-invalid", "false");
      expect(within(page).queryByRole("alert")).toBeNull();
    });

    it("does the same the other way around", async () => {
      const { fetch, page } = openEditor();
      const warnField = within(page).getByRole("spinbutton", warn);
      const downloadField = within(page).getByRole("spinbutton", downloadOnly);
      leave(downloadField, "3");
      expect(downloadField).toHaveAttribute("aria-invalid", "true");
      leave(warnField, "2");
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      expect(pairsSent(fetch)).toEqual([{ warn: 2, downloadOnly: 3 }]);
      expect(downloadField).toHaveAttribute("aria-invalid", "false");
    });

    it("never sends a crossed pair, whatever order the fields are left in", async () => {
      const { fetch, page } = openEditor();
      const warnField = within(page).getByRole("spinbutton", warn);
      const downloadField = within(page).getByRole("spinbutton", downloadOnly);
      // This test's snapshot never moves on, so each save counts from what the page saved.
      for (const [field, value] of [
        [warnField, "30"],
        [downloadField, "40"],
        [downloadField, "20"],
        [warnField, "60"],
        [downloadField, ""],
        [downloadField, "70"],
        [warnField, "90"],
        [downloadField, "25"],
        [warnField, "10"],
      ] as const) {
        leave(field, value);
        // Let any request this sent finish, and its answer land, before the next field.
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      }
      const pairs = pairsSent(fetch);
      expect(pairs.length).toBeGreaterThan(2);
      for (const pair of pairs) expect(pair.downloadOnly).toBeGreaterThanOrEqual(pair.warn);
      expect(warnField).toHaveValue(10);
    });

    it("sends one request for Enter, then leaving the field", async () => {
      const { fetch, page } = openEditor();
      const warnField = within(page).getByRole("spinbutton", warn);
      fireEvent.change(warnField, { target: { value: "12" } });
      fireEvent.keyDown(warnField, { key: "Enter" });
      fireEvent.blur(warnField);
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      expect(pairsSent(fetch)).toEqual([{ warn: 12, downloadOnly: 50 }]);
    });

    it("keeps the other field's error while the edited field's own value isn't valid", () => {
      const { page } = openEditor();
      const warnField = within(page).getByRole("spinbutton", warn);
      const downloadField = within(page).getByRole("spinbutton", downloadOnly);
      leave(warnField, "60");
      leave(downloadField, "");
      expect(downloadField).toHaveAttribute("aria-invalid", "true");
      expect(warnField).toHaveAttribute("aria-invalid", "true");
    });
  });

  it("keeps what was typed next to the reason when a save fails", async () => {
    const { fetch, page } = openEditor();
    fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const field = within(page).getByRole("spinbutton", warn);
    fireEvent.change(field, { target: { value: "8" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await within(page).findByRole("alert")).toHaveTextContent(
      "Unable to connect to the server. Your change may not have been saved.",
    );
    expect(field).toHaveValue(8);
    expect(field).toHaveAttribute("aria-invalid", "true");
    // Saving again sends it again.
    fireEvent.blur(field);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  function openFeature(category: "Explorer" | "Pages") {
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    renderWindow();
    const nav = screen.getByRole("navigation", { name: "Settings categories" });
    fireEvent.click(within(nav).getByRole("button", { name: category }));
    return { fetch, page: screen.getByRole("region", { name: category }) };
  }

  function chooseOption(page: HTMLElement, field: string, option: string) {
    const trigger = within(page).getByRole("combobox", { name: field });
    // A click with no pointer, as from the keyboard, opens a dropdown. The option is picked as a
    // mouse picks it: pressed on, then clicked.
    fireEvent.click(trigger);
    const item = within(document.body).getByRole("option", { name: option });
    fireEvent.pointerDown(item);
    fireEvent.click(item, { detail: 1 });
  }

  it("shows New items under General and saves only the changed list", () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    renderWindow();
    const page = screen.getByRole("region", { name: "General" });
    const section = within(page).getByRole("region", { name: "New items" });
    expect(
      within(section).getByText('What the "+" button on a page, folder, or project creates.'),
    ).toBeInTheDocument();
    for (const name of ["Pages", "Explorer", "Projects"]) {
      expect(within(section).getByRole("combobox", { name })).toHaveTextContent("Page");
    }
    chooseOption(section, "Explorer", "File");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"explorer.plusClick":"file"},"client":"web"}',
    });
    expect(within(section).getByRole("combobox", { name: "Pages" })).toHaveTextContent("Page");
    expect(within(section).getByRole("combobox", { name: "Projects" })).toHaveTextContent("Page");
  });

  it("shows the Sorting section on the Explorer page and saves each field's change", () => {
    const { fetch, page } = openFeature("Explorer");
    expect(within(page).getByRole("heading", { name: "Sorting" })).toBeInTheDocument();
    // One setting row per part, each with its own title and description.
    expect(within(page).getByText("Sort by", { selector: "p" })).toBeInTheDocument();
    expect(
      within(page).getByText("Show folders before files, after them, or mixed in with them."),
    ).toBeInTheDocument();
    expect(within(page).getByRole("combobox", { name: "Sort by" })).toHaveTextContent("Name");
    expect(within(page).getByRole("combobox", { name: "Order" })).toHaveTextContent("A to Z");
    expect(within(page).getByRole("combobox", { name: "Folders" })).toHaveTextContent("First");
    expect(within(page).getByText(saveNote)).toBeInTheDocument();

    const saved = (order: object) => ({
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ set: { "explorer.sortOrder": order }, client: "web" }),
    });
    chooseOption(page, "Sort by", "Size");
    expect(fetch).toHaveBeenLastCalledWith(
      "/v1/settings",
      saved({ by: "size", direction: "ascending", folders: "first" }),
    );
    // The snapshot in this test never changes, so each choice builds on the one before it.
    chooseOption(page, "Order", "Largest first");
    expect(fetch).toHaveBeenLastCalledWith(
      "/v1/settings",
      saved({ by: "size", direction: "descending", folders: "first" }),
    );
    chooseOption(page, "Folders", "Last");
    expect(fetch).toHaveBeenLastCalledWith(
      "/v1/settings",
      saved({ by: "size", direction: "descending", folders: "last" }),
    );
  });

  it("labels the Order choices after the Sort by choice", async () => {
    const { page } = openFeature("Explorer");
    // Opens the Order dropdown once the one before is gone, reads its options, then picks one so
    // the dropdown closes.
    const orderOptions = async (pick: string) => {
      await waitFor(() => expect(within(document.body).queryAllByRole("listbox")).toHaveLength(0));
      fireEvent.click(within(page).getByRole("combobox", { name: "Order" }));
      const names = within(document.body)
        .getAllByRole("option")
        .map((option) => option.textContent);
      const item = within(document.body).getByRole("option", { name: pick });
      fireEvent.pointerDown(item);
      fireEvent.click(item, { detail: 1 });
      return names;
    };
    expect(await orderOptions("A to Z")).toEqual(["A to Z", "Z to A"]);
    chooseOption(page, "Sort by", "Date modified");
    expect(within(page).getByRole("combobox", { name: "Order" })).toHaveTextContent("Oldest first");
    expect(await orderOptions("Oldest first")).toEqual(["Newest first", "Oldest first"]);
    chooseOption(page, "Sort by", "Size");
    expect(within(page).getByRole("combobox", { name: "Order" })).toHaveTextContent(
      "Smallest first",
    );
    expect(await orderOptions("Smallest first")).toEqual(["Smallest first", "Largest first"]);
  });

  it("shows the Pages list and Page mode sections on the Pages page", () => {
    const { fetch, page } = openFeature("Pages");
    expect(within(page).getByRole("heading", { name: "Pages list" })).toBeInTheDocument();
    expect(within(page).getByRole("heading", { name: "Page mode" })).toBeInTheDocument();
    // Sort by and Order, without Folders.
    expect(within(page).getByRole("combobox", { name: "Order" })).toBeInTheDocument();
    expect(within(page).queryByRole("combobox", { name: "Folders" })).toBeNull();
    const field = within(page).getByRole("spinbutton", {
      name: "Warning limit",
    });
    expect(field).toHaveValue(2000);
    expect(within(page).getByText("blocks")).toBeInTheDocument();

    chooseOption(page, "Sort by", "Date modified");
    expect(fetch).toHaveBeenLastCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"pages.sortOrder":{"by":"modified","direction":"ascending"}},"client":"web"}',
    });
    fireEvent.change(field, { target: { value: "200" } });
    fireEvent.blur(field);
    expect(fetch).toHaveBeenLastCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"pages.warnAboveBlocks":200},"client":"web"}',
    });
  });

  it("says why a sort order couldn't be saved", async () => {
    const { page } = openFeature("Explorer");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    chooseOption(page, "Folders", "Mixed with files");
    expect(await within(page).findByRole("alert")).toHaveTextContent(
      "Unable to connect to the server. Your change may not have been saved.",
    );
  });

  it("opens on General the first time, then on the category chosen last", () => {
    const { unmount } = renderWindow();
    const nav = screen.getByRole("navigation", { name: "Settings categories" });
    expect(within(nav).getByRole("button", { name: "General" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    fireEvent.click(within(nav).getByRole("button", { name: "Files" }));
    unmount();

    renderWindow();
    const reopened = screen.getByRole("navigation", { name: "Settings categories" });
    expect(within(reopened).getByRole("button", { name: "Files" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("region", { name: "Files" })).toBeInTheDocument();
  });

  it("remembers the category of a chosen section", () => {
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const { unmount } = renderWindow();
    const nav = screen.getByRole("navigation", { name: "Settings categories" });
    fireEvent.click(within(nav).getByRole("button", { name: "Explorer" }));
    fireEvent.click(within(nav).getByRole("button", { name: "Sorting" }));
    unmount();

    renderWindow();
    const reopened = screen.getByRole("navigation", { name: "Settings categories" });
    expect(within(reopened).getByRole("button", { name: "Explorer" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(reopened).getByRole("button", { name: "Explorer" })).toHaveFocus();
  });

  it("falls back to General when the category it showed last is gone", () => {
    window.localStorage.setItem("nido.settings.lastCategory", JSON.stringify("layout"));
    renderWindow();
    const nav = screen.getByRole("navigation", { name: "Settings categories" });
    expect(within(nav).getByRole("button", { name: "General" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});
