import type { NidoSettings, SettingsSnapshot } from "@nido/core/settings-contract";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import { ChosenIconsProvider } from "@/components/icons/ChosenIconsProvider";
import { SettingsContext } from "@/settings/settings-context";
import { type IconIndex, type IconIndexEntry, Dialog, DialogContent, DialogTitle } from "@nido/ui";
import { IconPicker } from "./IconPicker";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

const line = [["path", { d: "M4 12h16" }]];
const house = [["path", { d: "M3 10l9-7 9 7v11H3z" }]];

function entry(
  library: IconIndexEntry["library"],
  name: string,
  names: string[],
  tags?: string[],
): IconIndexEntry {
  return {
    library,
    name,
    names,
    words: [...new Set(names.flatMap((n) => n.split(" ")))],
    ...(tags && { tags }),
  };
}

// Three house-like icons, one per library, and 300 arrows to scroll through.
const arrows = Array.from({ length: 300 }, (_, n) => entry("lucide", `Arrow${n}`, [`arrow ${n}`]));
const index: IconIndex = {
  libraries: {},
  synonyms: [["home", "house", "building"]],
  icons: [
    entry("hugeicons", "Home01Icon", ["home"]),
    // Lucide's `Home` is an old name for `House`.
    entry("lucide", "House", ["house", "home"], ["living", "residence"]),
    entry("solar", "home", ["home"]),
    ...arrows,
  ],
};
const drawings: Record<string, { name: string; drawing: unknown }[]> = {
  hugeicons: [{ name: "Home01Icon", drawing: house }],
  lucide: [
    { name: "House", drawing: house },
    ...arrows.map(({ name }) => ({ name, drawing: line })),
  ],
  solar: [{ name: "home", drawing: { linear: house, bold: house } }],
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

type Catalog = "ok" | "loading" | "failing";

/** Serves the catalog from fixtures and answers saves, so nothing reaches a real API. */
function withFetch(catalog: Catalog = "ok") {
  return () => {
    const original = globalThis.fetch;
    globalThis.fetch = fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/v1/settings") return json({});
      if (catalog === "loading") return new Promise<Response>(() => {});
      if (catalog === "failing") return new Response("", { status: 503 });
      if (url.endsWith("/index.json")) return json(index);
      const library = /\/(hugeicons|lucide|solar)\/icons\.json$/.exec(url)?.[1];
      return library ? json({ library, icons: drawings[library] }) : json({}, 404);
    });
    return () => {
      globalThis.fetch = original;
    };
  };
}

function snapshotWith(overrides: NidoSettings["appearance.iconOverrides"]): SettingsSnapshot {
  return {
    status: "ok",
    revision: "0".repeat(64),
    client: null,
    values: {
      ...DEFAULT_SETTING_VALUES,
      "appearance.iconOverrides": overrides,
    },
    sources: {
      ...DEFAULT_SETTING_SOURCES,
      "appearance.iconOverrides": "file",
    },
    issues: [],
  };
}

function withOverrides(overrides: NidoSettings["appearance.iconOverrides"] = {}): Decorator {
  return (Story) => (
    <SettingsContext.Provider
      value={{ connection: "live", snapshot: snapshotWith(overrides), ready: true }}
    >
      <ChosenIconsProvider>
        <Story />
      </ChosenIconsProvider>
    </SettingsContext.Provider>
  );
}

const savedBody = (role: string, icon: { library: string; name: string } | null) => ({
  method: "PATCH",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ iconOverride: { theme: "nido-default", role, icon }, client: "web" }),
});

/** The picker once its open animation has started, so `toBeVisible` sees past opacity 0. */
async function shownPicker(title = "Home destination") {
  const picker = await screen.findByRole("dialog", { name: `Choose icon: ${title}` });
  await waitFor(() => expect(picker).toBeVisible());
  return picker;
}

async function openPicker(canvasElement: HTMLElement, title = "Home destination") {
  await userEvent.click(within(canvasElement).getByRole("button", { name: `Change ${title}` }));
  const picker = await shownPicker(title);
  await waitFor(() =>
    expect(within(picker).queryByRole("status", { name: "Loading icons" })).not.toBeInTheDocument(),
  );
  return within(picker);
}

const tiles = (picker: ReturnType<typeof within>) =>
  within(picker.getByRole("group", { name: "Icons" })).queryAllByRole("button");

const meta = {
  title: "Settings/IconPicker",
  tags: ["autodocs"],
  component: IconPicker,
  args: { role: "ui.home", disabled: false },
  decorators: [withOverrides()],
  beforeEach: withFetch(),
  parameters: {
    docs: {
      description: {
        component:
          "Opened by Change in Settings → Appearance → Icons → Interface icon pack → Icon overrides. It loads the icon index and every library's drawings when it opens, showing skeleton tiles meanwhile, and drops them when it closes. Without a search it suggests icons for the role's keywords. A search matches name words, old names, Lucide tags and synonyms, ranked exact name, name words, whole tags, tag prefixes, then synonyms, and shows the count; tiles render 120 at a time as the grid scrolls. An old name finds its main icon once, and picking saves the main name for the current interface icon theme.",
      },
    },
  },
} satisfies Meta<typeof IconPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Suggestions: Story = {
  play: async ({ canvasElement }) => {
    const picker = await openPicker(canvasElement);
    await expect(picker.getByRole("searchbox", { name: "Search icons" })).toHaveFocus();
    await expect(picker.getByText("Suggestions")).toBeVisible();
    await expect(picker.getByRole("button", { name: "home, Solar" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(picker.getByRole("button", { name: "House, Lucide" })).toBeVisible();
  },
};

/** Each tile shows one icon in the role's resting look, also for a role with an active look. */
export const OneIconPerTile: Story = {
  args: { role: "ui.navigation.projects" },
  play: async ({ canvasElement }) => {
    const picker = await openPicker(canvasElement, "Projects destination");
    await userEvent.type(picker.getByRole("searchbox", { name: "Search icons" }), "home");
    const tiles = await picker.findAllByRole("listitem");
    await expect(tiles.length).toBeGreaterThan(0);
    for (const tile of tiles) await expect(tile.querySelectorAll("svg")).toHaveLength(1);
  },
};

/** "home" finds a house in every library; Lucide's old name `Home` is one House tile. */
export const Searching: Story = {
  play: async ({ canvasElement }) => {
    const picker = await openPicker(canvasElement);
    await userEvent.type(picker.getByRole("searchbox"), "home");
    await expect(picker.getByText("3 icons")).toBeVisible();
    await expect(tiles(picker).map((tile) => tile.getAttribute("aria-label"))).toEqual([
      "Home01Icon, Hugeicons",
      "House, Lucide",
      "home, Solar",
    ]);
    await userEvent.click(picker.getByRole("button", { name: "Lucide" }));
    await expect(picker.getByRole("button", { name: "Lucide" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(picker.getByText("1 icon")).toBeVisible();
  },
};

export const ScrollingAddsABatch: Story = {
  play: async ({ canvasElement }) => {
    const picker = await openPicker(canvasElement);
    // Paste the whole query. "arr" and "arro" also match all 300 arrows, so the checks below
    // could pass on a grid that the last letter replaces, losing the scroll position.
    await userEvent.click(picker.getByRole("searchbox"));
    await userEvent.paste("arrow");
    await expect(picker.getByText("300 icons")).toBeVisible();
    await expect(tiles(picker)).toHaveLength(120);
    const grid = picker.getByRole("group", { name: "Icons" });
    // The first scroll can reach the bottom while the grid still has its placeholder height.
    // Scroll again as the grid grows so the marker that loads the next batch comes into view.
    await waitFor(() => {
      grid.scrollTop = grid.scrollHeight;
      expect(tiles(picker)).toHaveLength(240);
    });
    // A new search starts over at the first batch.
    await userEvent.type(picker.getByRole("searchbox"), " 1");
    await waitFor(() => expect(tiles(picker).length).toBeLessThanOrEqual(120));
    await expect(picker.getByText("111 icons")).toBeVisible();
  },
};

export const PickingSavesTheMainName: Story = {
  play: async ({ canvasElement }) => {
    const picker = await openPicker(canvasElement);
    await userEvent.type(picker.getByRole("searchbox"), "home");
    await userEvent.click(picker.getByRole("button", { name: "House, Lucide" }));
    await expect(globalThis.fetch).toHaveBeenCalledWith(
      "/v1/settings",
      savedBody("ui.home", { library: "lucide", name: "House" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  },
};

export const ResettingInThePicker: Story = {
  decorators: [
    withOverrides({
      "nido-default": {
        "ui.home": { library: "lucide", name: "House" },
        "ui.search": { library: "solar", name: "home" },
      },
    }),
  ],
  play: async ({ canvasElement }) => {
    const picker = await openPicker(canvasElement);
    await expect(picker.getByText("Now: Lucide House")).toBeVisible();
    await userEvent.click(picker.getByRole("button", { name: "Reset" }));
    await expect(globalThis.fetch).toHaveBeenCalledWith("/v1/settings", savedBody("ui.home", null));
  },
};

/** Inside the Settings window, `Esc` closes only the picker. */
export const EscapeClosesOnlyThePicker: Story = {
  decorators: [
    (Story) => (
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Settings</DialogTitle>
          <Story />
        </DialogContent>
      </Dialog>
    ),
  ],
  play: async () => {
    await userEvent.click(screen.getByRole("button", { name: "Change Home destination" }));
    await screen.findByRole("dialog", { name: "Choose icon: Home destination" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /Choose icon/ })).not.toBeInTheDocument(),
    );
    await expect(screen.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await expect(screen.getByRole("button", { name: "Change Home destination" })).toHaveFocus();
  },
};

/**
 * settings.json breaks while the picker is open (Change itself waits while it's broken): the tiles
 * are disabled, and the message names the first error next to a disabled Open settings.json.
 */
export const FileBreaksWhileOpen: Story = {
  decorators: [
    (Story) => (
      <SettingsContext.Provider
        value={{
          connection: "live",
          snapshot: {
            ...snapshotWith({}),
            status: "invalid",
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
          ready: true,
        }}
      >
        <Story />
      </SettingsContext.Provider>
    ),
  ],
  play: async ({ canvasElement }) => {
    const picker = await openPicker(canvasElement);
    await expect(picker.getByRole("group", { name: "Icons" })).toHaveAccessibleDescription(
      "Fix “settings.json” first: Missing comma on line 3, column 1. Run nido settings validate to check it.",
    );
    await expect(tiles(picker)[0]).toBeDisabled();
    await expect(picker.getByRole("button", { name: "Open settings.json" })).toBeDisabled();
  },
};

/** While the icons load: skeleton tiles, with no loading text. */
export const Loading: Story = {
  beforeEach: withFetch("loading"),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Change Home destination" }),
    );
    const picker = within(await shownPicker());
    await expect(picker.getByRole("status", { name: "Loading icons" })).toBeVisible();
    await expect(picker.queryByText(/Loading/)).not.toBeInTheDocument();
  },
};

export const LoadingFails: Story = {
  beforeEach: withFetch("failing"),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Change Home destination" }),
    );
    const picker = within(await shownPicker());
    await expect(await picker.findByRole("alert")).toHaveTextContent("Icons couldn't be loaded.");
    await expect(picker.getByRole("button", { name: "Retry" })).toBeVisible();
  },
};
