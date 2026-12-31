import { compactId } from "@nido/core/addresses";
import type { ItemSummary } from "@nido/core/content-contract";
import type { CollectionView, CollectionAnswer } from "@nido/core/fields-contract";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectionKeys } from "@/api/collection-queries";
import { demoAnswers } from "@/demo/demo-answers";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { canSearch } from "../source-search";
import { isMacPlatform } from "../use-show-hidden";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

const PATH = "resources/manual-page";
const page = demoAnswers.byPath[PATH];
const details = page?.id ? demoAnswers.byId[page.id] : undefined;
if (!page?.id || !details) throw new Error("The demo Nest has no manual page.");
const collection: ItemSummary = { ...page, modes: ["collection", ...page.modes] };
const address = `/n/Personal-${compactId(demoAnswers.nest.id)}/p/manual-page-${compactId(page.id)}`;

const view = (name: string, layout: CollectionView["layout"] = "table"): CollectionView => ({
  name,
  layout,
  filter: null,
  sort: [],
  group: null,
  show: [],
});

/** Answers the page as a Collection, and each view with an item named for it. Records each ask. */
function answerCollection(
  views: CollectionView[],
  issues: CollectionAnswer["issues"] = [],
  collectionLayout?: ItemSummary["collectionLayout"],
) {
  const asked: (string | null)[] = [];
  server.use(
    http.get("/v1/items/:itemId", () =>
      HttpResponse.json({ ...details, summary: { ...collection, collectionLayout } }),
    ),
    http.get("/v1/nests/:nestId/items/collection", ({ request }) => {
      const name = new URL(request.url).searchParams.get("view");
      asked.push(name);
      const shown = name === null ? views[0] : views.find((known) => known.name === name);
      if (!shown) {
        return HttpResponse.json(
          { error: { code: "unknown-view", message: "The Collection has no such view." } },
          { status: 404 },
        );
      }
      const title = `In ${shown.name}`;
      return HttpResponse.json<CollectionAnswer>({
        collection: { fields: [], views, issues: [] },
        views,
        view: shown,
        run: {
          items: [
            {
              path: `${PATH}/one`,
              name: "one",
              title,
              id: null,
              representation: "page-container",
              fields: [],
              issues: [],
              cut: false,
            },
          ],
          group: null,
          needsGroupField: false,
          dates: null,
          needsDateField: false,
        },
        issues,
      });
    }),
  );
  return asked;
}

beforeEach(() => stubElementSize());
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const tab = (name: string) =>
  within(screen.getByRole("tablist", { name: "Views" })).getByRole("tab", { name });

describe("A Collection full screen", () => {
  it("opens as one, with its title, text and first view", firstPageTest, async () => {
    answerCollection([view("All tasks"), view("By status", "board")]);
    renderNido(address);
    expect(
      await screen.findByRole("button", { name: "Title: In All tasks" }, firstPage),
    ).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Mode" })).toHaveTextContent("Collection");
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Manual Page");
    expect(tab("All tasks")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "All tasks" })).toContainElement(
      screen.getByRole("table"),
    );
  });

  it("gives its tab its first view's icon", firstPageTest, async () => {
    answerCollection([view("By status", "board")], [], "board");
    renderNido(address);
    await screen.findByRole("tablist", { name: "Views" }, firstPage);
    const picture = (of: HTMLElement) => of.querySelector("svg")?.innerHTML;
    const appTab = screen.getByRole("tab", { name: "Manual Page" });
    expect(picture(appTab)).toBeTruthy();
    expect(picture(appTab)).toBe(picture(tab("By status")));
  });

  it("shows all of its text after a click, and one line again", firstPageTest, async () => {
    answerCollection([view("All tasks")]);
    renderNido(address);
    await screen.findByRole("tablist", { name: "Views" }, firstPage);
    const article = screen.getByRole("table").closest("article");
    expect(article?.querySelector(".nido-markdown")).toBeNull();
    const line = article?.querySelector<HTMLElement>('button[aria-expanded="false"]');
    if (!line) throw new Error("No line of text.");
    fireEvent.click(line);
    await waitFor(() => expect(article?.querySelector(".nido-markdown")).not.toBeNull());
    const less = screen.getByRole("button", { name: "Show less" });
    expect(less).toHaveFocus();
    // Shown, not typed in: that's Page mode's.
    expect(article?.querySelector('[contenteditable="true"]')).toBeNull();
    // Leave Ctrl/Cmd+F and F3 to the browser so Find includes the Collection items.
    const primary = isMacPlatform() ? { metaKey: true } : { ctrlKey: true };
    expect(fireEvent.keyDown(document.body, { code: "KeyF", key: "f", ...primary })).toBe(true);
    expect(fireEvent.keyDown(document.body, { code: "F3", key: "F3" })).toBe(true);
    expect(screen.queryByRole("search")).toBeNull();
    expect(canSearch(null)).toBe(false);
    fireEvent.click(less);
    expect(article?.querySelector(".nido-markdown")).toBeNull();
  });

  it("switches views by click and arrow keys", firstPageTest, async () => {
    const asked = answerCollection([view("All tasks"), view("This week", "list")]);
    renderNido(address);
    await screen.findByRole("button", { name: "Title: In All tasks" }, firstPage);
    fireEvent.click(tab("This week"));
    // Picked at once; the last view's items stay until its own are in.
    expect(tab("This week")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("table")).toBeVisible();
    expect(await screen.findByRole("button", { name: "Title: In This week" })).toBeVisible();
    fireEvent.keyDown(tab("This week"), { key: "ArrowRight" });
    expect(tab("All tasks")).toHaveFocus();
    expect(await screen.findByRole("button", { name: "Title: In All tasks" })).toBeVisible();
    expect(asked.slice(0, 2)).toEqual([null, "This week"]);
  });

  it("goes back to the first view when the shown one is gone", firstPageTest, async () => {
    answerCollection([view("All tasks"), view("Old name")]);
    const app = renderNido(address);
    await screen.findByRole("button", { name: "Title: In All tasks" }, firstPage);
    fireEvent.click(tab("Old name"));
    await screen.findByRole("button", { name: "Title: In Old name" });
    // Renamed in the file: what's shown is read again, as after any change in the Nest.
    answerCollection([view("All tasks"), view("New name")]);
    void app.queryClient.invalidateQueries({
      queryKey: collectionKeys.views(demoAnswers.nest.id, PATH),
    });
    expect(await screen.findByRole("tab", { name: "New name" })).toBeVisible();
    expect(tab("All tasks")).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("button", { name: "Title: In All tasks" })).toBeVisible();
  });

  it("keeps the tabs and the text when a view can't load", firstPageTest, async () => {
    const asked = answerCollection([view("All tasks"), view("By status", "board")]);
    let broken = true;
    server.use(
      http.get("/v1/nests/:nestId/items/collection", ({ request }) =>
        broken && new URL(request.url).searchParams.get("view") === "By status"
          ? HttpResponse.json({ error: { code: "internal", message: "No." } }, { status: 500 })
          : undefined,
      ),
    );
    const app = renderNido(address);
    await screen.findByRole("button", { name: "Title: In All tasks" }, firstPage);
    fireEvent.click(tab("By status"));
    const panel = () => screen.getByRole("tabpanel", { name: "By status" });
    await waitFor(() => expect(within(panel()).getByRole("alert")).toBeVisible());
    expect(tab("By status")).toHaveAttribute("aria-selected", "true");
    expect(document.querySelector('article button[aria-expanded="false"]')).toBeVisible();

    // Clear the cache and check that the app reloads the first view to get the list of tabs.
    asked.length = 0;
    void app.queryClient.resetQueries({
      queryKey: collectionKeys.views(demoAnswers.nest.id, PATH),
    });
    await waitFor(() => expect(asked).toContain(null));
    await waitFor(() => expect(within(panel()).getByRole("alert")).toBeVisible());

    broken = false;
    fireEvent.click(within(panel()).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Title: In By status" })).toBeVisible();
    fireEvent.click(tab("All tasks"));
    expect(await screen.findByRole("button", { name: "Title: In All tasks" })).toBeVisible();
  });

  it("opens its text at the heading the address names", firstPageTest, async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    answerCollection([view("All tasks")]);
    renderNido(`${address}#written-by-hand`);
    const heading = await screen.findByRole("heading", { name: "Written by hand" }, firstPage);
    await waitFor(() => expect(scrolled.mock.contexts).toContain(heading));
    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(screen.queryByRole("heading", { name: "Written by hand" })).toBeNull();
  });

  it("asks before it opens a large page's text", firstPageTest, async () => {
    answerCollection([view("All tasks")]);
    const settings: SettingsStreamState = {
      connection: "live",
      ready: true,
      snapshot: {
        status: "ok",
        revision: "0".repeat(64),
        client: "web",
        values: { ...DEFAULT_SETTING_VALUES, "pages.warnAboveBlocks": 1 },
        sources: DEFAULT_SETTING_SOURCES,
        issues: [],
      },
    };
    renderNido(address, settings);
    await screen.findByRole("tablist", { name: "Views" }, firstPage);
    const line = document.querySelector('article button[aria-expanded="false"]');
    if (!line) throw new Error("No line of text.");
    fireEvent.click(line);
    expect(screen.getByText(/^This page has 2 blocks, over the warning limit/u)).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Written by hand" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open anyway" }));
    expect(await screen.findByRole("heading", { name: "Written by hand" })).toBeVisible();
  });

  it(
    "shows Collection errors and duplicate view names but hides warnings about skipped settings",
    firstPageTest,
    async () => {
      answerCollection(
        [view("All")],
        [
          {
            kind: "view",
            name: null,
            message: "The page's `collection` isn't a list of settings.",
          },
          { kind: "view", name: "All", message: "The view All is named twice; the first is kept." },
          {
            kind: "view",
            name: "All",
            message: "The view All sorts by `Deadline`, which the Collection doesn't have.",
            viewOpens: true,
          },
        ],
      );
      renderNido(address);
      await screen.findByRole("tablist", { name: "Views" }, firstPage);
      expect(screen.getByText(/isn't a list of settings/u)).toBeVisible();
      expect(screen.getByText("The view “All” is named twice; the first is kept.")).toBeVisible();
      // The view can open without the sort, so the app hides the warning about “Deadline”.
      expect(screen.queryByText(/Deadline/u)).toBeNull();
    },
  );

  it("offers Page before Collection in Mode, and shows its text there", firstPageTest, async () => {
    answerCollection([view("All tasks")]);
    renderNido(`${address}?mode=page`);
    const mode = await screen.findByRole("combobox", { name: "Mode" }, firstPage);
    await waitFor(() => expect(mode.closest("[inert]")).toBeNull());
    expect(mode).toHaveTextContent("Page");
    expect(screen.queryByRole("tablist", { name: "Views" })).toBeNull();
    fireEvent.click(mode);
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Page",
      "Collection",
      "Contents",
      "Source",
    ]);
  });
});
