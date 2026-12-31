import { compactId } from "@nido/core/addresses";
import type { FieldDefinition, PageField } from "@nido/core/fields-contract";
import { act, cleanup, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { SettingsContext } from "@/settings/settings-context";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { demoItem } from "../../../../.storybook/demo-items";
import { propertyAnswers } from "../../../../.storybook/demo-properties";
import { storyWorkspace } from "../../../../.storybook/story-router";
import { WorkspaceContext } from "../workspace-context";
import { usePropertyLayout, type PropertyLayout } from "./use-property-layout";

const page = demoItem("resources/manual-page");
const pageId = page.id ?? "";
const address = `/n/Personal-${compactId(demoAnswers.nest.id)}/p/manual-page-${compactId(pageId)}`;
const definition: FieldDefinition = { name: "Budget", type: "number", choices: [], show: null };
const BUDGET: PageField = {
  name: "Budget",
  definition,
  value: { kind: "number", number: 1200 },
};

const settings = (
  layout: PropertyLayout,
  own: Record<string, PropertyLayout> = {},
): SettingsStreamState => ({
  connection: "live",
  ready: true,
  snapshot: {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: {
      ...DEFAULT_SETTING_VALUES,
      "pages.propertyLayout": layout,
      "pages.ownPropertyLayouts": own,
    },
    sources: DEFAULT_SETTING_SOURCES,
    issues: [],
  },
});

async function open(state: SettingsStreamState, fields: PageField[] = [BUDGET]) {
  const saves: unknown[] = [];
  server.use(
    ...propertyAnswers({ fields, collection: null }).handlers,
    http.patch("/v1/settings", async ({ request }) => {
      saves.push(await request.json());
      return HttpResponse.json({});
    }),
  );
  renderNido(address, state);
  await screen.findByRole("textbox", { name: "Title" }, firstPage);
  return saves;
}
const save = (layout: PropertyLayout | null) => ({
  propertyLayout: { id: pageId, layout },
  client: "web",
});
const arrow = () => screen.findByRole("button", { name: "Properties" }, firstPage);
const layoutButton = () => screen.findByRole("button", { name: "Property layout" }, firstPage);
const pick = async (name: string) => {
  await userEvent.click(await layoutButton());
  await userEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name }));
};

beforeEach(() => stubElementSize());
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("A page's property layout", firstPageTest, () => {
  it("follows the setting, or the page's own choice", async () => {
    await open(settings("minimized"));
    expect(await arrow()).toHaveAttribute("aria-expanded", "false");
    cleanup();
    await open(settings("minimized", { [pageId]: "full" }));
    expect(await arrow()).toHaveAttribute("aria-expanded", "true");
  });

  it("saves a choice for this page, and the arrow goes back to the closed one picked last", async () => {
    const saves = await open(settings("full"));
    await pick("Minimized");
    await userEvent.click(await arrow());
    expect(await arrow()).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(await arrow());
    expect(screen.queryByRole("button", { name: "Budget: 1200" })).toBeNull();
    // Full is the setting's layout, so the page keeps none of its own.
    await waitFor(() => expect(saves).toEqual([save("minimized"), save(null), save("minimized")]));
  });

  it("drops the page's own choice when the setting's layout is picked", async () => {
    const saves = await open(settings("compact", { [pageId]: "full" }));
    await userEvent.click(await arrow());
    await waitFor(() => expect(saves).toEqual([save(null)]));
    cleanup();
    // Also when the setting has changed to the page's own layout since.
    const later = await open(settings("minimized", { [pageId]: "minimized" }));
    await pick("Minimized");
    await waitFor(() => expect(later).toEqual([save(null)]));
  });

  it("saves nothing when the layout a page already follows is picked", async () => {
    const saves = await open(settings("minimized"));
    await pick("Minimized");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(saves).toEqual([]);
  });

  it("hides them all but for a button by the title, which brings them back", async () => {
    const saves = await open(settings("full"));
    const title = screen.getByRole("textbox", { name: "Title" });
    await pick("Hidden");
    await waitFor(() => expect(screen.queryByRole("group", { name: "Properties" })).toBeNull());
    // The title keeps its field, with whatever is typed in it.
    expect(screen.getByRole("textbox", { name: "Title" })).toBe(title);
    await waitFor(async () => expect(await layoutButton()).toHaveFocus());
    await pick("Compact");
    expect(await screen.findByRole("button", { name: "Budget: 1200" })).toBeVisible();
    await waitFor(async () => expect(await layoutButton()).toHaveFocus());
    expect(saves).toHaveLength(2);
  });

  it("puts the focus on Add property when a page with no properties stops hiding them", async () => {
    await open(settings("hidden"), []);
    await pick("Full");
    const add = await screen.findByRole("button", { name: "Add property" }, firstPage);
    await waitFor(() => expect(add).toHaveFocus());
  });

  it("moves no focus when a page drops its own Hidden for the setting's", async () => {
    const saves: unknown[] = [];
    server.use(
      http.patch("/v1/settings", async ({ request }) => {
        saves.push(await request.json());
        return HttpResponse.json({});
      }),
    );
    const { result } = renderHook(() => usePropertyLayout(page), {
      wrapper: ({ children }) => (
        <SettingsContext value={settings("hidden", { [pageId]: "hidden" })}>
          <WorkspaceContext value={storyWorkspace}>{children}</WorkspaceContext>
        </SettingsContext>
      ),
    });
    act(() => result.current.choose("hidden"));
    await waitFor(() => expect(saves).toEqual([save(null)]));
    expect(result.current.movesFocus.current).toBe(false);
  });
});
