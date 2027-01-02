import type { CollectionViewRun, FieldDefinition } from "@nido/core/fields-contract";
import { isRecord, Toaster } from "@nido/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCollectionView } from "@/api/collection-queries";
import { createNidoQueryClient } from "@/api/query-client";
import { stubElementSize } from "@/test/element-size";
import { movesSoFar } from "@/test/move-labels";
import { server } from "@/test/msw-server";
import { pageIsAt } from "@/test/page-lookup";
import { StoryRouter, storyWorkspace } from "../../../../.storybook/story-router";
import { WorkspaceContext } from "../workspace-context";
import { CollectionTable } from "./CollectionTable";

const field = (name: string, type: FieldDefinition["type"]): FieldDefinition => ({
  name,
  type,
  choices: [],
  show: null,
});

/** The Collection as its file has it: its properties, and the columns of its view, if it has one. */
let fields: FieldDefinition[];
let columns: string[] | null;
let revision: number;
let phone: boolean;
const sent: unknown[] = [];

function runNow(): CollectionViewRun {
  const view: CollectionViewRun["view"] = {
    name: "All tasks",
    layout: "table",
    filter: null,
    sort: [],
    group: null,
    show: columns ?? fields.map(({ name }) => name),
  };
  return {
    collection: { fields, views: columns === null ? [] : [view], issues: [] },
    views: [view],
    view,
    run: { items: [], group: null, needsGroupField: false, dates: null, needsDateField: false },
    issues: [],
  };
}

type Refusal = { status: string; reason?: string };
/** The server fails without a reason. */
const FAILS: Refusal = { status: "failed" };
/**
 * Saves each change to the Collection, unless `refuse` answers it. Each waits
 * for `held`.
 */
function serve(
  refuse: (change: Record<string, unknown>) => Refusal | null = () => null,
  held: Promise<void> = Promise.resolve(),
) {
  server.use(
    http.get("*/v1/nests/:nestId/items/collection", () =>
      HttpResponse.json(runNow(), movesSoFar()),
    ),
    http.get("*/v1/nests/:nestId/items/fields", () =>
      HttpResponse.json({
        revision: `r${revision}`,
        fields: [],
        collection: null,
        issues: [],
        cut: false,
      }),
    ),
    http.post("*/v1/nests/:nestId/items/collection/change", async ({ request }) => {
      const body: unknown = await request.json();
      if (!isRecord(body) || !isRecord(body.change)) return HttpResponse.error();
      const { change } = body;
      sent.push(change);
      await held;
      const refusal = refuse(change);
      if (refusal === FAILS) return HttpResponse.json({}, { status: 500 });
      if (refusal) return HttpResponse.json(refusal, { status: 409 });
      revision += 1;
      if (isRecord(change.change)) {
        fields = [...fields, field(String(change.change.name), "number")];
      } else if (isRecord(change.settings) && Array.isArray(change.settings.show)) {
        columns = change.settings.show.map(String);
      }
      return HttpResponse.json({
        status: "saved",
        text: "",
        revision: `r${revision}`,
        issues: [],
        view: null,
        skipped: [],
        blocks: null,
      });
    }),
  );
}

function LiveTable({ writable }: { writable: boolean }) {
  const asked = { view: null, today: "2027-01-01" };
  const { data } = useCollectionView(storyWorkspace.nest.id, "tasks", asked);
  return data ? (
    <CollectionTable
      id={null}
      path="tasks"
      title="Tasks"
      writable={writable}
      run={data}
      scrollRef={{ current: document.body }}
    />
  ) : null;
}

function show({ writable = true } = {}) {
  render(
    <QueryClientProvider client={createNidoQueryClient()}>
      <StoryRouter address="/">
        <WorkspaceContext value={storyWorkspace}>
          <LiveTable writable={writable} />
          <input aria-label="Elsewhere" />
          <Toaster />
        </WorkspaceContext>
      </StoryRouter>
    </QueryClientProvider>,
  );
}

const plus = () => screen.findByRole("button", { name: "Add property" });
const headers = () => screen.getAllByRole("columnheader").map(({ textContent }) => textContent);
const nameField = () => screen.findByRole("textbox", { name: "Property name" });
async function pick(row: string | RegExp) {
  await userEvent.click(await plus());
  await userEvent.click(await screen.findByRole("menuitem", { name: row }));
}
function hold() {
  let letGo = () => {};
  const held = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  return { held, letGo: () => letGo() };
}
const ADD_FEE = { kind: "field", change: { kind: "add", name: "Fee", type: "number" } };

beforeEach(() => {
  fields = [field("Status", "status"), field("Due", "date"), field("Notes", "text")];
  columns = ["Status", "Due"];
  revision = 1;
  phone = false;
  sent.length = 0;
  stubElementSize();
  pageIsAt();
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    Object.assign(new EventTarget(), {
      matches: phone,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("a table's Add property", () => {
  it("lists the properties the view hides, then the types", async () => {
    serve();
    show();
    await userEvent.click(await plus());
    const rows = (await screen.findAllByRole("menuitem")).map(({ textContent }) => textContent);
    expect(rows.slice(0, 3)).toEqual(["NotesHidden", "Text", "Number"]);
    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("Hidden", { ignore: ".sr-only" })).toBeVisible();
    expect(within(menu).queryByText(/every page/u)).toBeNull();
  });

  it("shows a hidden property as the view's last column", async () => {
    serve();
    show();
    await pick(/^Notes/u);
    await waitFor(() => expect(headers()).toEqual(["Title", "Status", "Due", "Notes", ""]));
    expect(sent).toEqual([
      { kind: "view", name: "All tasks", settings: { show: ["Status", "Due", "Notes"] } },
    ]);
    expect(await plus()).toHaveFocus();
  });

  it("adds a property named in the header, and shows it in this view", async () => {
    serve();
    show();
    await pick("Number");
    expect(await nameField()).toHaveFocus();
    await userEvent.keyboard(" Fee {Enter}");
    await waitFor(() => expect(headers()).toEqual(["Title", "Status", "Due", "Fee", ""]));
    expect(sent).toEqual([
      ADD_FEE,
      { kind: "view", name: "All tasks", settings: { show: ["Status", "Due", "Fee"] } },
    ]);
    await waitFor(async () => expect(await plus()).toHaveFocus());
    expect(screen.queryByRole("textbox", { name: "Property name" })).toBeNull();
  });

  it("leaves the focus where it went while the name was saved", async () => {
    const { held, letGo } = hold();
    serve(undefined, held);
    show();
    await pick("Number");
    await userEvent.type(await nameField(), "Fee{Enter}");
    const elsewhere = screen.getByRole("textbox", { name: "Elsewhere" });
    await userEvent.click(elsewhere);
    letGo();
    await waitFor(() => expect(headers()).toEqual(["Title", "Status", "Due", "Fee", ""]));
    await waitFor(() => expect(screen.queryByLabelText("Property name")).toBeNull());
    expect(elsewhere).toHaveFocus();
  });

  it("names another property while the first saves", async () => {
    const { held, letGo } = hold();
    serve(undefined, held);
    show();
    await pick("Number");
    await userEvent.type(await nameField(), "Fee{Enter}");
    await pick("Number");
    const field = await nameField();
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
    await userEvent.keyboard("Cost");
    letGo();
    await waitFor(() => expect(headers().slice(0, 4)).toEqual(["Title", "Status", "Due", "Fee"]));
    expect(await nameField()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(headers()).toEqual(["Title", "Status", "Due", "Fee", "Cost", ""]));
  });

  it("starts empty for another type after a taken name", async () => {
    serve(() => ({ status: "refused", reason: "name-taken" }));
    show();
    await pick("Number");
    await userEvent.type(await nameField(), "Due{Enter}");
    await screen.findByRole("alert");
    await pick("Text");
    expect(await nameField()).toHaveValue("");
    expect(await nameField()).toHaveFocus();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when a name was refused after its field closed", async () => {
    const { held, letGo } = hold();
    serve(() => ({ status: "refused", reason: "name-taken" }), held);
    show();
    await pick("Number");
    await userEvent.type(await nameField(), "Due{Enter}");
    await userEvent.keyboard("{Escape}");
    letGo();
    expect(await screen.findByText("“Due” couldn't be added.")).toBeVisible();
    expect(screen.getByText("A property named “Due” already exists in “Tasks”.")).toBeVisible();
  });

  it("says a new property may not have been saved when the server fails", async () => {
    serve(() => FAILS);
    show();
    await pick("Number");
    await userEvent.type(await nameField(), "Fee{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "“Fee” may not have been added.The server didn't confirm the save.",
    );
  });

  it("says a property was added when its column may not have been saved", async () => {
    columns = ["Status", "Due"];
    serve(({ kind }) => (kind === "view" ? FAILS : null));
    show();
    await pick("Number");
    await userEvent.type(await nameField(), "Fee{Enter}");
    expect(await screen.findByText("“Fee” was added to the Collection.")).toBeVisible();
    expect(screen.getByText("The column may still be hidden in “All tasks”.")).toBeVisible();
  });

  it("says a hidden column may still be hidden when the server fails", async () => {
    columns = ["Status"];
    serve(() => FAILS);
    show();
    await pick(/^Due/u);
    expect(await screen.findByText("“Due” may still be hidden in “All tasks”.")).toBeVisible();
    expect(screen.getByText("The server didn't confirm the save.")).toBeVisible();
    expect(screen.queryByText(/couldn't|try again/iu)).toBeNull();
  });

  it("says why a hidden column isn't shown", async () => {
    columns = ["Status"];
    serve(() => ({ status: "changed-again" }));
    show();
    await pick(/^Due/u);
    expect(await screen.findByText("“Due” couldn't be shown in “All tasks”.")).toBeVisible();
    expect(screen.getByText("Try again.")).toBeVisible();
  });

  it("names the view when it changed meanwhile", async () => {
    columns = ["Status"];
    serve(() => ({ status: "field-changed" }));
    show();
    await pick(/^Due/u);
    expect(await screen.findByText("“Due” couldn't be shown in “All tasks”.")).toBeVisible();
    expect(screen.getByText("“All tasks” changed elsewhere.")).toBeVisible();
  });

  it("leaves a lost connection to its notice", async () => {
    serve();
    server.use(http.post("*/v1/nests/:nestId/items/collection/change", () => HttpResponse.error()));
    show();
    await pick("Number");
    await userEvent.type(await nameField(), "Fee{Enter}");
    await waitFor(async () => expect(await nameField()).not.toHaveAttribute("readonly"));
    expect(screen.queryByText(/couldn't|may not/iu)).toBeNull();
  });

  it("doesn't open the menu while Enter is held on its button", async () => {
    serve();
    show();
    (await plus()).focus();
    fireEvent.keyDown(await plus(), { key: "Enter", repeat: true });
    expect(fireEvent.keyDown(await plus(), { key: "Enter", repeat: true })).toBe(false);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps columns the view got elsewhere since it was read", async () => {
    serve();
    show();
    await pick("Number");
    await nameField();
    columns = ["Due", "Status", "Notes"];
    await userEvent.keyboard("Fee{Enter}");
    await waitFor(() => expect(columns).toEqual(["Due", "Status", "Notes", "Fee"]));
  });

  it("only adds the property where no view is saved, since all of them show", async () => {
    columns = null;
    serve();
    show();
    await pick("Number");
    await userEvent.type(await nameField(), "Fee{Enter}");
    await waitFor(() => expect(headers()).toEqual(["Title", "Status", "Due", "Notes", "Fee", ""]));
    expect(sent).toEqual([ADD_FEE]);
  });

  it("adds nothing on Escape or with no name", async () => {
    serve();
    show();
    await pick("Number");
    await userEvent.type(await nameField(), "Fee{Escape}");
    expect(await plus()).toHaveFocus();
    await pick("Number");
    await userEvent.type(await nameField(), "  {Enter}");
    expect(await plus()).toHaveFocus();
    expect(headers()).toEqual(["Title", "Status", "Due", ""]);
    expect(sent).toEqual([]);
  });

  it("keeps a taken name to be changed, with why under it", async () => {
    serve(() => ({ status: "refused", reason: "name-taken" }));
    show();
    await pick("Number");
    await userEvent.type(await nameField(), "Due{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A property named “Due” already exists in “Tasks”.",
    );
    expect(await nameField()).toHaveValue("Due");
    // Leaving the field doesn't ask again.
    await userEvent.click(document.body);
    expect(sent).toHaveLength(1);
  });

  it("says so when the property is added but the view can't show it", async () => {
    serve(({ kind }) => (kind === "view" ? { status: "read-only" } : null));
    show();
    await pick("Number");
    await userEvent.type(await nameField(), "Fee{Enter}");
    expect(await screen.findByText("“Fee” was added, but the column is hidden.")).toBeVisible();
    expect(screen.getByText("The file for “Tasks” is set to read-only.")).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Property name" })).toBeNull();
    await userEvent.click(await plus());
    expect(await screen.findByRole("menuitem", { name: /^Fee/u })).toBeVisible();
  });

  it("opens in a panel on a phone", async () => {
    phone = true;
    serve();
    show();
    await userEvent.click(await plus());
    const panel = await screen.findByRole("dialog", { name: "Add property" });
    await userEvent.click(within(panel).getByRole("button", { name: "Number" }));
    expect(await nameField()).toHaveFocus();
  });

  it("isn't there when Nido can't write the Collection's page", async () => {
    serve();
    show({ writable: false });
    await screen.findByText("No items in this view");
    expect(screen.queryByRole("button", { name: "Add property" })).toBeNull();
  });
});
