import type {
  CollectionItem,
  CollectionViewRun,
  FieldDefinition,
  FieldValue,
} from "@nido/core/fields-contract";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isRecord, Toaster } from "@nido/ui";
import { useCollectionView } from "@/api/collection-queries";
import { createNidoQueryClient } from "@/api/query-client";
import { stubElementSize } from "@/test/element-size";
import { movesSoFar } from "@/test/move-labels";
import { server } from "@/test/msw-server";
import { pageIsAt } from "@/test/page-lookup";
import { demoItem } from "../../../../.storybook/demo-items";
import { StoryRouter, storyWorkspace } from "../../../../.storybook/story-router";
import { WorkspaceContext } from "../workspace-context";
import { CollectionTable } from "./CollectionTable";

const STATUS: FieldDefinition = {
  name: "Status",
  type: "status",
  choices: [
    { name: "To do", group: "to-do", color: null },
    { name: "In progress", group: "in-progress", color: "blue" },
    { name: "Done", group: "done", color: "green" },
  ],
  show: null,
};
const AREA: FieldDefinition = {
  name: "Area",
  type: "single-choice",
  choices: [
    { name: "Home", group: null, color: "orange" },
    { name: "Admin", group: null, color: "purple" },
    { name: "Health", group: null, color: "pink" },
  ],
  show: null,
};
const TAGS: FieldDefinition = {
  name: "Tags",
  type: "multi-choice",
  choices: [
    { name: "errands", group: null, color: "brown" },
    { name: "forms", group: null, color: "blue" },
  ],
  show: null,
};

/** The one item's value, which a save changes and the next read gives. */
let value: FieldValue;
let definition: FieldDefinition;
/** Whether the Collection defines the property, or only the item's own page. */
let shared = true;
/** The revision the next read of the page's fields gives. */
let revision = "r1";
/** The path and reading of each read of a page's fields. */
let fieldReads: { path: string | null; seen: string | null }[] = [];

const itemNow = (): CollectionItem & { cut: boolean } => ({
  path: "tasks/renew-passport",
  title: "Renew passport",
  name: "renew-passport",
  id: null,
  representation: "page-container",
  fields: [{ name: definition.name, definition, value }],
  issues: [],
  cut: false,
});
function runNow(): CollectionViewRun {
  const view: CollectionViewRun["view"] = {
    name: "All",
    layout: "table",
    filter: null,
    sort: [],
    group: null,
    show: [definition.name],
  };
  return {
    collection: { fields: shared ? [definition] : [], views: [view], issues: [] },
    views: [view],
    view,
    run: {
      items: [itemNow()],
      group: null,
      needsGroupField: false,
      dates: null,
      needsDateField: false,
    },
    issues: [],
  };
}

const SAVED = { status: "saved", text: "", revision: "r2", added: [] };

/** Answers each value save, and keeps what it sent. */
function answerValues(answer: object = SAVED, status = 200) {
  const sent: unknown[] = [];
  server.use(
    http.post("*/v1/nests/:nestId/items/fields/value", async ({ request }) => {
      const body: unknown = await request.json();
      sent.push(body);
      if (status === 200 && isRecord(body)) {
        value = Array.isArray(body.value)
          ? several(...body.value.map(String))
          : body.value === null
            ? { kind: "empty" }
            : one(String(body.value));
      }
      return HttpResponse.json(answer, { status });
    }),
  );
  return sent;
}
const CHANGED = {
  status: "saved",
  text: "",
  revision: "r2",
  issues: [],
  view: null,
  skipped: [],
  blocks: null,
};
/** Record each request to change a choice and return the simulated response. */
function answerChoices(answer: (body: Record<string, unknown>) => object = () => CHANGED) {
  const sent: Record<string, unknown>[] = [];
  server.use(
    http.post("*/v1/nests/:nestId/items/collection/change", async ({ request }) => {
      const body: unknown = await request.json();
      if (!isRecord(body) || !isRecord(body.change) || !isRecord(body.change.change)) {
        throw new Error("Not a change to a property.");
      }
      sent.push(body);
      const given = answer(body);
      const { kind, choice, to } = body.change.change;
      if ("text" in given && kind !== "choices") {
        const choices = definition.choices.flatMap((known) =>
          known.name !== choice
            ? [known]
            : kind === "rename-choice"
              ? [{ ...known, name: String(to) }]
              : [],
        );
        definition = { ...definition, choices };
        if (value.kind === "choice" && value.choice === choice) {
          value = kind === "rename-choice" ? one(String(to)) : { kind: "empty" };
        }
      }
      return HttpResponse.json(given, { status: "text" in given ? 200 : 409 });
    }),
  );
  return sent;
}
async function openChoice(panel: HTMLElement, name: string) {
  await userEvent.click(within(panel).getByRole("button", { name: `Change ${name}` }));
  return within(await screen.findByRole("dialog", { name }));
}
const answerChanges = () => {
  const sent: unknown[] = [];
  server.use(
    http.post("*/v1/nests/:nestId/items/collection/change", async ({ request }) => {
      sent.push(await request.json());
      return HttpResponse.json({
        status: "saved",
        text: "",
        revision: "r2",
        issues: [],
        view: null,
        skipped: [],
        blocks: null,
      });
    }),
  );
  return sent;
};

/** The table over its view as it's read, as on a Collection's page. */
function LiveTable({ id }: { id: string | null }) {
  const asked = { view: null, today: "2027-01-01" };
  const { data } = useCollectionView(storyWorkspace.nest.id, "tasks", asked, { id });
  return data ? (
    <CollectionTable
      id={id}
      path="tasks"
      title="Tasks"
      writable
      run={data}
      scrollRef={{ current: document.body }}
    />
  ) : null;
}

function show(shown: FieldDefinition, now: FieldValue, id: string | null = null) {
  definition = shown;
  value = now;
  server.use(
    http.get("*/v1/nests/:nestId/items/fields", ({ request }) => {
      const { searchParams } = new URL(request.url);
      fieldReads.push({ path: searchParams.get("path"), seen: searchParams.get("seen") });
      return HttpResponse.json({
        revision,
        fields: request.url.includes("renew-passport") ? itemNow().fields : [],
        collection: null,
        issues: [],
        cut: false,
      });
    }),
    http.get("*/v1/nests/:nestId/items/collection", () =>
      HttpResponse.json(runNow(), movesSoFar()),
    ),
  );
  render(
    <QueryClientProvider client={createNidoQueryClient()}>
      <StoryRouter address="/">
        <WorkspaceContext value={storyWorkspace}>
          <LiveTable id={id} />
          <textarea aria-label="Page text" />
          <Toaster />
        </WorkspaceContext>
      </StoryRouter>
    </QueryClientProvider>,
  );
}

let phone = false;
beforeEach(() => {
  phone = false;
  shared = true;
  fieldReads = [];
  revision = "r1";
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

const one = (choice: string): FieldValue => ({ kind: "choice", choice });
const several = (...choices: string[]): FieldValue => ({ kind: "choices", choices });

async function openPicker(cell: string) {
  await userEvent.click(await screen.findByRole("button", { name: cell }));
  return screen.findByRole("dialog", { name: definition.name });
}
const optionsIn = (panel: HTMLElement) =>
  within(panel)
    .queryAllByRole("option")
    .map((option) => option.textContent);

describe("A choice cell", () => {
  it("opens the picker with the picked choice ticked, and saves another, closing it", async () => {
    const sent = answerValues();
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    expect(within(panel).getByRole("combobox")).toHaveFocus();
    expect(within(panel).getByRole("option", { selected: true })).toHaveTextContent("Admin");
    await userEvent.click(within(panel).getByRole("option", { name: "Health" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // Shown at once, with focus back on the cell.
    expect(screen.getByRole("button", { name: "Area: Health" })).toHaveFocus();
    const at = { path: "tasks/renew-passport", seen: "demo.0" };
    await waitFor(() =>
      expect(sent).toEqual([{ ...at, revision: "r1", name: "Area", value: "Health" }]),
    );
    expect(fieldReads).toEqual([at]);
  });

  it.each(["the ticked choice", "its ×"])("clears the value with %s", async (how) => {
    const sent = answerValues();
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    await userEvent.click(
      how === "its ×"
        ? within(panel).getByRole("button", { name: "Deselect Admin" })
        : within(panel).getByRole("option", { name: "Admin" }),
    );
    await waitFor(() => expect(sent).toMatchObject([{ name: "Area", value: null }]));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays open for several choices, and saves each tick with the ones before", async () => {
    const sent = answerValues();
    show(TAGS, several("forms"));
    const panel = await openPicker("Tags: forms");
    await userEvent.click(within(panel).getByRole("option", { name: "errands" }));
    await userEvent.click(within(panel).getByRole("option", { name: "forms" }));
    expect(panel).toBeInTheDocument();
    expect(within(panel).getByRole("option", { selected: true })).toHaveTextContent("errands");
    await waitFor(() =>
      expect(sent).toMatchObject([{ value: ["forms", "errands"] }, { value: ["errands"] }]),
    );
    expect(
      await screen.findByRole("button", { name: "Tags: errands", hidden: true }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/couldn't|may not/iu)).toBeNull();
  });

  it("names the new choice and the Collection when the Collection's file is read-only", async () => {
    answerValues({ status: "read-only", paths: ["tasks/page.md"] }, 409);
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    await userEvent.type(within(panel).getByRole("combobox"), "Garden{Enter}");
    expect(await screen.findByText("“Garden” couldn't be added.")).toBeVisible();
    expect(screen.getByText("The file for “Tasks” is set to read-only.")).toBeVisible();
  });

  it("keeps a list's other choices when it has an empty item", async () => {
    const sent = answerValues();
    show(TAGS, { kind: "written", written: ["travel", null, "", "summer"] });
    const panel = await openPicker('Tags: ["travel",null,"","summer"]');
    expect(within(panel).getByRole("button", { name: "Deselect travel" })).toBeVisible();
    await userEvent.click(within(panel).getByRole("option", { name: "forms" }));
    await waitFor(() => expect(sent).toMatchObject([{ value: ["travel", "summer", "forms"] }]));
  });

  it.each([
    ["a number", ["travel", 7, null]],
    ["a list", ["travel", ["summer"]]],
    ["a value that isn't a list", { trip: "travel" }],
  ])("is read-only when picking would lose %s", async (_, written) => {
    show(TAGS, { kind: "written", written });
    expect(await screen.findByText(JSON.stringify(written))).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Tags: / })).toBeNull();
  });

  it("closes with a second click, and keeps the focus", async () => {
    show(AREA, one("Admin"));
    await openPicker("Area: Admin");
    const cell = screen.getByRole("button", { name: "Area: Admin" });
    await userEvent.click(cell);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(cell).toHaveFocus();
    await userEvent.click(cell);
    expect(await screen.findByRole("combobox")).toHaveFocus();
  });

  it("picks once while Enter is held", async () => {
    const sent = answerValues();
    show(AREA, one("Admin"));
    const cell = await screen.findByRole("button", { name: "Area: Admin" });
    cell.focus();
    // The press that opens it, then its repeats in the picker's field.
    await userEvent.keyboard("{Enter>}");
    const field = await screen.findByRole("combobox");
    await waitFor(() => expect(field).toHaveFocus());
    for (let repeats = 0; repeats < 3; repeats += 1) {
      fireEvent.keyDown(field, { key: "Enter", repeat: true });
    }
    expect(field).toBeInTheDocument();
    expect(sent).toEqual([]);

    // A press that picks closes it, and its repeats on the cell don't open it again.
    await userEvent.keyboard("he{Enter>4/}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(sent).toMatchObject([{ value: "Health" }]));
  });

  it("removes the last choice with Backspace, once nothing is typed", async () => {
    const sent = answerValues();
    show(TAGS, several("forms", "errands"));
    const panel = await openPicker("Tags: forms, errands");
    // Held, it clears what's typed and stops there.
    await userEvent.keyboard("fo{Backspace>4/}");
    expect(within(panel).getByRole("combobox")).toHaveValue("");
    expect(sent).toEqual([]);
    await userEvent.keyboard("{Backspace}");
    await waitFor(() => expect(sent).toMatchObject([{ value: ["forms"] }]));
    expect(panel).toBeInTheDocument();
  });

  it("saves a second tick made while the first is still saving", async () => {
    const sent = answerValues();
    let letGo = () => {};
    const held = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    server.use(http.post("*/v1/nests/:nestId/items/fields/value", () => held, { once: true }));
    show(TAGS, several("forms"));
    const panel = await openPicker("Tags: forms");
    await userEvent.click(within(panel).getByRole("option", { name: "errands" }));
    await userEvent.click(within(panel).getByRole("option", { name: "forms" }));
    letGo();
    await waitFor(() =>
      expect(sent).toMatchObject([{ value: ["forms", "errands"] }, { value: ["errands"] }]),
    );
    expect(screen.queryByText(/changed elsewhere/u)).toBeNull();
  });

  it("finds a choice by typing, and Enter takes the first", async () => {
    const sent = answerValues();
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    await userEvent.keyboard("he");
    expect(optionsIn(panel)).toEqual(["Health", "Createhe"]);
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ value: "Health" }]));
  });

  it("adds a name that isn't there", async () => {
    const sent = answerValues();
    show(STATUS, one("To do"));
    const panel = await openPicker("Status: To do");
    await userEvent.keyboard("Someday");
    expect(optionsIn(panel)).toEqual(["CreateSomeday"]);
    expect(within(panel).getByText("New statuses go in To do.")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ value: "Someday" }]));
  });

  it("moves between choices with the arrow keys", async () => {
    const sent = answerValues();
    show(AREA, one("Admin"));
    await openPicker("Area: Admin");
    await userEvent.keyboard("{ArrowUp}{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ value: "Home" }]));
  });

  it("offers to add a value written in another app, and saves it again to do so", async () => {
    const sent = answerValues();
    show(STATUS, one("Waiting"));
    const panel = await openPicker("Status: Waiting");
    await userEvent.click(within(panel).getByRole("option", { name: "Create Waiting" }));
    await waitFor(() => expect(sent).toMatchObject([{ value: "Waiting" }]));
  });

  it("says when a property has no choices yet", async () => {
    show({ ...TAGS, choices: [] }, { kind: "empty" });
    const panel = await openPicker("Tags: Empty");
    expect(within(panel).getByText("Type a name to create a choice.")).toBeVisible();
  });

  it("closes with Escape, saving nothing", async () => {
    const sent = answerValues();
    show(AREA, one("Admin"));
    await openPicker("Area: Admin");
    await userEvent.keyboard("he{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Area: Admin" })).toHaveFocus();
    expect(sent).toEqual([]);
  });

  it("puts the value back and says why when a save is refused", async () => {
    answerValues({ status: "read-only", paths: ["tasks/renew-passport/page.md"] }, 403);
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    await userEvent.click(within(panel).getByRole("option", { name: "Home" }));
    expect(
      await screen.findByText("The file for “Renew passport” is set to read-only."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Area: Admin" })).toBeVisible();
  });

  it.each([
    [
      { status: "read-only", paths: ["tasks/renew-passport/page.md"] },
      409,
      "“Home” couldn't be changed.",
      "The file for “Renew passport” is set to read-only.",
    ],
    [
      { status: "changed-again" },
      409,
      "“Home” couldn't be changed on “Renew passport”.",
      "Try again.",
    ],
    [
      { error: { code: "invalid-request", message: "No." } },
      400,
      "“Home” couldn't be changed on “Renew passport”.",
      null,
    ],
  ])("names the page whose own choice wasn't changed: %j", async (answer, status, failed, why) => {
    shared = false;
    show(AREA, one("Admin"));
    server.use(
      http.post("*/v1/nests/:nestId/items/fields/change", () =>
        HttpResponse.json(answer, { status }),
      ),
    );
    const panel = await openPicker("Area: Admin");
    await userEvent.click(within(panel).getByRole("button", { name: "Change Home" }));
    await userEvent.click(await screen.findByRole("button", { name: "Red" }));
    expect(await screen.findByText(failed)).toBeVisible();
    if (why !== null) expect(screen.getByText(why)).toBeVisible();
    expect(screen.getAllByText(/couldn't be changed/u)).toHaveLength(1);
  });

  it("changes a choice's color in the Collection, keeping the other choices", async () => {
    const sent = answerChanges();
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    await userEvent.click(within(panel).getByRole("button", { name: "Change Home" }));
    const menu = await screen.findByRole("dialog", { name: "Home" });
    expect(within(menu).getByRole("button", { pressed: true })).toHaveTextContent("Orange");
    await userEvent.click(within(menu).getByRole("button", { name: "Red" }));
    await waitFor(() =>
      expect(sent).toEqual([
        {
          path: "tasks",
          seen: "demo.0",
          revision: "r1",
          change: {
            kind: "field",
            change: {
              kind: "choices",
              name: "Area",
              choices: [{ ...AREA.choices[0], color: "red" }, ...AREA.choices.slice(1)],
            },
          },
        },
      ]),
    );
    // The picker is still there behind it.
    expect(panel).toBeInTheDocument();
  });

  it.each(["the picker", "a choice's menu"])(
    "leaves the focus in a text clicked while %s is open",
    async (opened) => {
      const sent = answerValues();
      show(AREA, one("Admin"));
      const panel = await openPicker("Area: Admin");
      if (opened !== "the picker") {
        await userEvent.click(within(panel).getByRole("button", { name: "Change Home" }));
        await screen.findByRole("dialog", { name: "Home" });
      }
      const text = screen.getByRole("textbox", { name: "Page text" });
      await userEvent.click(text);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await userEvent.keyboard("hello world");
      expect(text).toHaveValue("hello world");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(sent).toEqual([]);
    },
  );

  it("keeps only the choice clicked when a status lists several, and clears an only one", async () => {
    const sent = answerValues();
    show(STATUS, { kind: "written", written: ["To do", "Done"] });
    let panel = await openPicker('Status: ["To do","Done"]');
    await userEvent.click(within(panel).getByRole("option", { name: "Done" }));
    await waitFor(() => expect(sent).toMatchObject([{ value: "Done" }]));
    panel = await openPicker("Status: Done");
    await userEvent.click(within(panel).getByRole("option", { name: "Done" }));
    await waitFor(() => expect(sent).toMatchObject([{ value: "Done" }, { value: null }]));
  });

  it("goes back to the search field when Escape or its button closes a choice's menu", async () => {
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    await userEvent.click(within(panel).getByRole("button", { name: "Change Home" }));
    await screen.findByRole("dialog", { name: "Home" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Home" })).toBeNull());
    expect(panel).toBeInTheDocument();
    expect(within(panel).getByRole("combobox")).toHaveFocus();
    await userEvent.click(within(panel).getByRole("button", { name: "Change Home" }));
    await screen.findByRole("dialog", { name: "Home" });
    await userEvent.click(within(panel).getByRole("button", { name: "Change Home" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Home" })).toBeNull());
    expect(within(panel).getByRole("combobox")).toHaveFocus();
    await userEvent.keyboard("he");
    expect(optionsIn(panel)).toEqual(["Health", "Createhe"]);
  });

  it("changes a choice again from a fresh read when the file changed in between", async () => {
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    const sent = answerChanges();
    server.use(
      http.post(
        "*/v1/nests/:nestId/items/collection/change",
        async ({ request }) => {
          sent.push(await request.json());
          // Another app added a choice after the read.
          revision = "r2";
          definition = {
            ...AREA,
            choices: [...AREA.choices, { name: "Garden", group: null, color: null }],
          };
          return HttpResponse.json({ status: "send-start-text" }, { status: 409 });
        },
        { once: true },
      ),
    );
    await userEvent.click(within(panel).getByRole("button", { name: "Change Home" }));
    const menu = await screen.findByRole("dialog", { name: "Home" });
    await userEvent.click(within(menu).getByRole("button", { name: "Red" }));
    await waitFor(() =>
      expect(sent).toMatchObject([
        { revision: "r1", change: { change: { choices: [{ color: "red" }, {}, {}] } } },
        {
          revision: "r2",
          change: { change: { choices: [{ color: "red" }, {}, {}, { name: "Garden" }] } },
        },
      ]),
    );
    expect(screen.queryByText(/couldn't|may not/iu)).toBeNull();
  });

  it("changes a choice where the Collection is now, when it moved since its view was read", async () => {
    const sent = answerChanges();
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    const asked = pageIsAt("errands");
    await userEvent.click(within(panel).getByRole("button", { name: "Change Home" }));
    const menu = await screen.findByRole("dialog", { name: "Home" });
    await userEvent.click(within(menu).getByRole("button", { name: "Red" }));
    await waitFor(() => expect(sent).toMatchObject([{ path: "errands", seen: "demo.0" }]));
    expect(asked).toEqual([{ path: "tasks", seen: "demo.0" }]);
    expect(fieldReads).toEqual([{ path: "errands", seen: "demo.0" }]);
  });

  it("finds a Collection with an ID by it, so another at its old path isn't changed", async () => {
    const sent = answerChanges();
    server.use(
      http.get("*/v1/items/tasks-id", () =>
        HttpResponse.json(
          {
            nestId: storyWorkspace.nest.id,
            summary: { ...demoItem("resources/samples"), id: "tasks-id", path: "errands" },
            ancestorPaths: [],
          },
          movesSoFar(),
        ),
      ),
    );
    show(AREA, one("Admin"), "tasks-id");
    const panel = await openPicker("Area: Admin");
    await userEvent.click(within(panel).getByRole("button", { name: "Change Home" }));
    const menu = await screen.findByRole("dialog", { name: "Home" });
    await userEvent.click(within(menu).getByRole("button", { name: "Red" }));
    await waitFor(() => expect(sent).toMatchObject([{ path: "errands" }]));
  });

  it("moves a status to another group", async () => {
    const sent = answerChanges();
    show(STATUS, one("To do"));
    const panel = await openPicker("Status: To do");
    await userEvent.click(within(panel).getByRole("button", { name: "Change In progress" }));
    const menu = await screen.findByRole("dialog", { name: "In progress" });
    await userEvent.click(
      within(within(menu).getByRole("group", { name: "Group" })).getByRole("button", {
        name: "Done",
      }),
    );
    await waitFor(() =>
      expect(sent).toMatchObject([
        { change: { change: { choices: [{}, { name: "In progress", group: "done" }, {}] } } },
      ]),
    );
  });

  it("renames the choice and returns to the picker", async () => {
    const sent = answerChoices();
    show(AREA, one("Home"));
    const panel = await openPicker("Area: Home");
    const menu = await openChoice(panel, "Home");
    const name = menu.getByRole("textbox", { name: "Choice name" });
    expect(name).toHaveFocus();
    await userEvent.clear(name);
    await userEvent.type(name, "House{Enter}");
    expect(await within(panel).findByRole("option", { name: "House" })).toBeVisible();
    expect(sent).toMatchObject([
      {
        path: "tasks",
        change: {
          kind: "field",
          change: { kind: "rename-choice", name: "Area", choice: "Home", to: "House" },
        },
      },
    ]);
    expect(screen.queryByRole("textbox", { name: "Choice name" })).toBeNull();
    expect(within(panel).getByRole("combobox")).toHaveFocus();
    expect(screen.getByRole("button", { name: "Area: House", hidden: true })).toBeInTheDocument();
  });

  it("keeps the duplicate name in the field and shows the error below it", async () => {
    answerChoices(() => ({ status: "refused", reason: "name-taken" }));
    show(AREA, one("Home"));
    const menu = await openChoice(await openPicker("Area: Home"), "Home");
    const name = menu.getByRole("textbox", { name: "Choice name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Admin{Enter}");
    expect(await menu.findByText("A choice named “Admin” already exists in “Area”.")).toBeVisible();
    expect(name).toHaveValue("Admin");
  });

  it("applies the selected color to the newly renamed choice", async () => {
    const sent = answerChoices();
    show(AREA, one("Admin"));
    const menu = await openChoice(await openPicker("Area: Admin"), "Home");
    await userEvent.type(menu.getByRole("textbox", { name: "Choice name" }), "s");
    await userEvent.click(menu.getByRole("button", { name: "Red" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toMatchObject([
      { change: { change: { kind: "rename-choice", choice: "Home", to: "Homes" } } },
      { change: { change: { choices: [{ name: "Homes", color: "red" }, {}, {}] } } },
    ]);
  });

  it("recolors a new choice that reuses a renamed choice's old name", async () => {
    const sent = answerChoices();
    answerValues({ ...SAVED, added: ["Home"] });
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    const name = (await openChoice(panel, "Home")).getByRole("textbox", { name: "Choice name" });
    await userEvent.clear(name);
    await userEvent.type(name, "House{Enter}");
    expect(await within(panel).findByRole("option", { name: "House" })).toBeVisible();

    const home = { name: "Home", group: null, color: null };
    definition = { ...definition, choices: [...definition.choices, home] };
    await userEvent.type(within(panel).getByRole("combobox"), "Home{Enter}");
    const menu = await openChoice(await openPicker("Area: Home"), "Home");
    await userEvent.click(menu.getByRole("button", { name: "Red" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    const choices = definition.choices.map((known) =>
      known.name === "Home" ? { ...known, color: "red" } : known,
    );
    expect(sent[1]).toMatchObject({ change: { change: { kind: "choices", choices } } });
  });

  /** Types "s" after "Home" in its menu. */
  async function typeHomes() {
    show(AREA, one("Home"));
    const panel = await openPicker("Area: Home");
    const menu = await openChoice(panel, "Home");
    await userEvent.type(menu.getByRole("textbox", { name: "Choice name" }), "s");
    return { panel, menu };
  }
  const renamesHome = {
    change: { change: { kind: "rename-choice", choice: "Home", to: "Homes" } },
  };

  it("returns to the picker on Escape without renaming the choice", async () => {
    const sent = answerChoices();
    const { panel } = await typeHomes();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Choice name" })).toBeNull());
    expect(within(panel).getByRole("combobox")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([]);
  });

  it.each([
    ["another choice's …", () => screen.getByRole("button", { name: "Change Admin" })],
    ["the search field", () => screen.getByRole("combobox")],
    ["the page's text", () => screen.getByRole("textbox", { name: "Page text", hidden: true })],
    ["the cell", () => screen.getByRole("button", { name: "Area: Home", hidden: true })],
  ])("saves the typed name once when %s is clicked", async (_, place) => {
    const sent = answerChoices();
    await typeHomes();
    await userEvent.click(place());
    expect(
      await screen.findByRole("button", { name: "Area: Homes", hidden: true }),
    ).toBeInTheDocument();
    expect(sent).toMatchObject([renamesHome]);
  });

  it("saves the typed name, then the other choice that was clicked", async () => {
    const sent = answerChoices();
    const values = answerValues();
    const { panel } = await typeHomes();
    await userEvent.click(within(panel).getByRole("option", { name: "Admin" }));
    await waitFor(() => expect(values).toMatchObject([{ name: "Area", value: "Admin" }]));
    expect(sent).toMatchObject([renamesHome]);
    expect(await screen.findByRole("button", { name: "Area: Admin" })).toBeVisible();
    expect(screen.queryByText(/couldn't|may not/iu)).toBeNull();
  });

  it("keeps the new name on the page when another choice is ticked", async () => {
    answerChoices(() => {
      value = several("trips");
      return CHANGED;
    });
    const values = answerValues();
    show(TAGS, several("errands"));
    const panel = await openPicker("Tags: errands");
    const name = (await openChoice(panel, "errands")).getByRole("textbox", { name: "Choice name" });
    await userEvent.clear(name);
    await userEvent.type(name, "trips");
    await userEvent.click(within(panel).getByRole("option", { name: "forms" }));
    await waitFor(() => expect(values).toMatchObject([{ value: ["trips", "forms"] }]));
    expect(screen.queryByText(/couldn't|may not/iu)).toBeNull();
  });

  it.each(["Tab", "a color"])(
    "keeps the menu and the focus after %s saves the name",
    async (how) => {
      const sent = answerChoices();
      const { menu } = await typeHomes();
      if (how === "Tab") await userEvent.tab();
      else await userEvent.click(menu.getByRole("button", { name: "Red" }));
      const open = within(await screen.findByRole("dialog", { name: "Homes" }));
      await waitFor(() => expect(sent).toHaveLength(how === "Tab" ? 1 : 2));
      const name = open.getByRole("textbox", { name: "Choice name" });
      await waitFor(() => expect(name).not.toHaveAttribute("aria-busy"));
      expect(name).toHaveValue("Homes");
      expect(open.getByRole("button", { name: how === "Tab" ? "Gray" : "Red" })).toHaveFocus();
    },
  );

  it("keeps the menu open when the new name no longer matches the search", async () => {
    answerChoices();
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    await userEvent.keyboard("ho");
    const name = (await openChoice(panel, "Home")).getByRole("textbox", { name: "Choice name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Garden");
    const button = within(panel).getByRole("button", { name: "Change Home" });
    await userEvent.tab();
    expect(await screen.findByRole("dialog", { name: "Garden" })).toBeVisible();
    // The menu stays at its button.
    expect(within(panel).getByRole("button", { name: "Change Garden" })).toBe(button);
  });

  it("says why a name sent with Enter wasn't saved after its menu closed", async () => {
    const answered = Promise.withResolvers<void>();
    server.use(
      http.post("*/v1/nests/:nestId/items/collection/change", async () => {
        await answered.promise;
        return HttpResponse.json({ status: "refused", reason: "name-taken" }, { status: 409 });
      }),
    );
    await typeHomes();
    const text = screen.getByRole("textbox", { name: "Page text", hidden: true });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Choice name" }), { key: "Enter" });
    await userEvent.click(text);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    answered.resolve();
    expect(await screen.findByText("“Home” couldn't be renamed.")).toBeVisible();
  });

  it("deletes an unused choice without asking", async () => {
    const sent = answerChoices();
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    await userEvent.click(
      (await openChoice(panel, "Home")).getByRole("button", { name: "Delete choice" }),
    );
    await waitFor(() => expect(within(panel).queryByRole("option", { name: "Home" })).toBeNull());
    expect(sent).toMatchObject([
      { change: { change: { kind: "remove-choice", name: "Area", choice: "Home" } } },
    ]);
    expect(within(panel).getByRole("combobox")).toHaveFocus();
  });

  it("asks before deleting a choice in use and keeps it on Cancel", async () => {
    const sent = answerChoices((body) =>
      body.removeFromItems
        ? CHANGED
        : { status: "items-have-choice", paths: ["tasks/a.md", "tasks/renew-passport"] },
    );
    show(AREA, one("Home"));
    const askToDelete = async () => {
      const menu = await openChoice(await openPicker("Area: Home"), "Home");
      await userEvent.click(menu.getByRole("button", { name: "Delete choice" }));
      return within(await screen.findByRole("dialog", { name: "Delete choice" }));
    };
    const question = await askToDelete();
    expect(question.getByText("This will remove “Home” from 2 pages in “Tasks”.")).toBeVisible();
    await userEvent.click(question.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Area: Home" })).toHaveFocus();
    expect(sent).toHaveLength(1);

    await userEvent.click((await askToDelete()).getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("button", { name: "Area: Empty" })).toBeVisible();
    expect(sent.at(-1)).toMatchObject({ removeFromItems: true });
  });

  it("reports how many pages deletion skipped", async () => {
    answerChoices(() => ({ ...CHANGED, skipped: [{ path: "tasks/a.md", reason: "unreadable" }] }));
    show(AREA, one("Admin"));
    const menu = await openChoice(await openPicker("Area: Admin"), "Home");
    await userEvent.click(menu.getByRole("button", { name: "Delete choice" }));
    expect(await screen.findByText("The choice “Home” was deleted.")).toBeVisible();
    expect(screen.getByText("One page skipped.")).toBeVisible();
    expect(screen.queryByText(/was saved/u)).toBeNull();
  });

  it("shows rename errors below the name and deletion errors in a notice", async () => {
    answerChoices(() => ({ status: "changed-again" }));
    show(AREA, one("Admin"));
    const menu = await openChoice(await openPicker("Area: Admin"), "Home");
    await userEvent.type(menu.getByRole("textbox", { name: "Choice name" }), "s{Enter}");
    expect(await menu.findByText("“Home” couldn't be renamed.")).toBeVisible();
    await userEvent.click(menu.getByRole("button", { name: "Delete choice" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Choice name" })).toBeNull());
    expect(await screen.findByText("“Home” couldn't be deleted.")).toBeVisible();
    expect(screen.getByText("Try again.")).toBeVisible();
  });

  it.each(["rename", "delete"])(
    "shows one warning when the server doesn't confirm a %s",
    async (change) => {
      server.use(
        http.post("*/v1/nests/:nestId/items/collection/change", () =>
          HttpResponse.json({}, { status: 500 }),
        ),
      );
      show(AREA, one("Admin"));
      const menu = await openChoice(await openPicker("Area: Admin"), "Home");
      if (change === "rename") {
        await userEvent.type(menu.getByRole("textbox", { name: "Choice name" }), "s{Enter}");
      } else {
        await userEvent.click(menu.getByRole("button", { name: "Delete choice" }));
      }
      expect(await screen.findByText(`“Home” may not have been ${change}d.`)).toBeVisible();
      expect(screen.getByText("The server didn't confirm the save.")).toBeVisible();
      expect(screen.queryByText(/couldn't|try again/iu)).toBeNull();
    },
  );

  it("explains why the choice couldn't be deleted", async () => {
    answerChoices(() => ({ status: "refused", reason: "choices" }));
    show({ ...STATUS, choices: STATUS.choices.slice(0, 1) }, one("To do"));
    const menu = await openChoice(await openPicker("Status: To do"), "To do");
    await userEvent.click(menu.getByRole("button", { name: "Delete choice" }));
    expect(await screen.findByText("“To do” couldn't be deleted.")).toBeVisible();
    expect(screen.getByText("Keep at least one choice for “Status”.")).toBeVisible();
  });

  it("opens a choice's menu in the same panel on a phone, and goes back", async () => {
    phone = true;
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    expect(within(panel).getByRole("combobox")).toHaveFocus();
    await userEvent.keyboard("ho");
    await userEvent.click(within(panel).getByRole("button", { name: "Change Home" }));
    expect(within(panel).queryByRole("listbox")).toBeNull();
    expect(within(panel).getByRole("group", { name: "Color" })).toBeVisible();
    await userEvent.click(within(panel).getByRole("button", { name: "Back to Area, from Home" }));
    expect(within(panel).getByRole("listbox")).toBeVisible();
    // What was typed is still there.
    expect(within(panel).getByRole("combobox")).toHaveValue("ho");
    expect(optionsIn(panel)).toEqual(["Home", "Createho"]);
  });

  it("returns to the picker on Escape without renaming the choice on a phone", async () => {
    phone = true;
    const sent = answerChoices();
    show(AREA, one("Admin"));
    const panel = await openPicker("Area: Admin");
    await userEvent.click(within(panel).getByRole("button", { name: "Change Home" }));
    await userEvent.type(within(panel).getByRole("textbox", { name: "Choice name" }), "s{Escape}");
    expect(within(panel).getByRole("listbox")).toBeVisible();
    await userEvent.click(within(panel).getByRole("button", { name: "Change Home" }));
    await userEvent.click(within(panel).getByRole("textbox", { name: "Choice name" }));
    act(() => within(panel).getByRole("textbox", { name: "Choice name" }).blur());
    await userEvent.keyboard("{Escape}");
    expect(within(panel).getByRole("listbox")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([]);
  });
});
