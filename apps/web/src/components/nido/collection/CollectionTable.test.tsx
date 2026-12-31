import type {
  CollectionItem,
  FieldDefinition,
  FieldValue,
  PageField,
} from "@nido/core/fields-contract";
import { Toaster } from "@nido/ui";
import { QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectionKeys, type CollectionRun, type ViewItem } from "@/api/collection-queries";
import { createNidoQueryClient } from "@/api/query-client";
import { refreshAfterMove } from "@/api/title-queries";
import { stubElementSize } from "@/test/element-size";
import { movesSoFar, readNow, titleMoved } from "@/test/move-labels";
import { server } from "@/test/msw-server";
import { pageIsAt, summaryAt } from "@/test/page-lookup";
import { ItemIcon } from "../ItemIcon";
import { StoryRouter, storyWorkspace } from "../../../../.storybook/story-router";
import type { PageStart } from "../page/page-save";
import { pageSaveQueues } from "../page/use-page-saving";
import { SaveQueue } from "../save-queue";
import { pressUndoKey } from "../undo/undo-keys";
import { forgetSteps, newestStep } from "../undo/undo-list";
import { WorkspaceContext } from "../workspace-context";
import { CollectionTable } from "./CollectionTable";

const field = (name: string, type: FieldDefinition["type"], choices: string[] = []) => ({
  name,
  type,
  choices: choices.map((choice) => ({ name: choice, group: null, color: "blue" })),
  show: null,
});
const FIELDS: FieldDefinition[] = [
  field("Status", "status", ["To do", "Done"]),
  field("Notes", "text"),
  field("Cost", "number"),
  field("Booked", "checkbox"),
];
const NOTES = (text: string) => item("Plan the garden", { Notes: { kind: "text", text } });

function item(title: string, values: Record<string, FieldValue> = {}): CollectionItem {
  const name = title.toLowerCase().replaceAll(" ", "-");
  return {
    path: `tasks/${name}`,
    title,
    name,
    id: null,
    representation: "page-container",
    fields: FIELDS.map((definition) => ({
      name: definition.name,
      definition,
      value: values[definition.name] ?? { kind: "empty" },
    })),
    issues: [],
  };
}

function runOf(items: ViewItem[], fields: FieldDefinition[], names: string[]): CollectionRun {
  const view: CollectionRun["view"] = {
    name: "All",
    layout: "table",
    filter: null,
    sort: [],
    group: null,
    show: names,
  };
  return {
    collection: { fields, views: [view], issues: [] },
    views: [view],
    view,
    run: { items, group: null, needsGroupField: false, dates: null, needsDateField: false },
    issues: [],
  };
}

const GARDEN = item("Plan the garden", {
  Status: { kind: "choice", choice: "Done" },
  Notes: { kind: "text", text: "Roses" },
});

function show(
  items: ViewItem[] = [GARDEN],
  fields = FIELDS,
  names = fields.map(({ name }) => name),
) {
  const client = createNidoQueryClient();
  const scrollRef = { current: document.body };
  const table = (shown: ViewItem[]) => (
    <QueryClientProvider client={client}>
      <StoryRouter address="/">
        <WorkspaceContext value={storyWorkspace}>
          <CollectionTable
            id={null}
            path="tasks"
            title="Tasks"
            writable
            run={readNow(runOf(structuredClone(shown), fields, names))}
            scrollRef={scrollRef}
          />
          <Toaster />
        </WorkspaceContext>
      </StoryRouter>
    </QueryClientProvider>
  );
  const view = render(table(items));
  return {
    client,
    unmount: view.unmount,
    showItems: (shown: ViewItem[]) => view.rerender(table(shown)),
  };
}

/** Answers a POST at `path` and keeps each body it was sent. */
function answer(path: string, body: object, status = 200) {
  const sent: unknown[] = [];
  server.use(
    http.post(`*/v1/nests/:nestId${path}`, async ({ request }) => {
      sent.push(await request.json());
      const { headers } = path === "/items/title" && status === 200 ? titleMoved() : movesSoFar();
      return HttpResponse.json(body, { status, headers });
    }),
  );
  return sent;
}

/** What the page's file holds when a save reads it. Keeps each path it was read at. */
function fileHas(now: CollectionItem) {
  const read: (string | null)[] = [];
  server.use(
    http.get("*/v1/nests/:nestId/items/fields", ({ request }) => {
      read.push(new URL(request.url).searchParams.get("path"));
      return HttpResponse.json({
        revision: "r1",
        fields: now.fields,
        collection: null,
        issues: [],
        cut: false,
      });
    }),
  );
  return read;
}

const SAVED = { status: "saved", text: "", revision: "r2", added: [] };

/** A start holding only a revision, all a queue reads of it. */
function pageStart(revision: string): PageStart {
  const value: unknown = { revision };
  if (!isStart(value)) throw new Error("not a start");
  return value;
}
const isStart = (value: unknown): value is PageStart =>
  typeof value === "object" && value !== null && "revision" in value;
/** A text for a queue whose saves don't look at it. */
function pageText(): ProseMirrorNode {
  const value: unknown = {};
  if (!isText(value)) throw new Error("not a text");
  return value;
}
const isText = (value: unknown): value is ProseMirrorNode => typeof value === "object";

/** Whether the screen is a phone's or a touch screen's. */
let touch = false;
beforeEach(() => {
  touch = false;
  stubElementSize();
  pageIsAt();
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    Object.assign(new EventTarget(), {
      matches: touch,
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

describe("CollectionTable", () => {
  it("has a Title column, then the view's properties in order", async () => {
    show();
    const headers = await screen.findAllByRole("columnheader");
    expect(headers.map((header) => header.textContent)).toEqual([
      "Title",
      "Status",
      "Notes",
      "Cost",
      "Booked",
      "",
    ]);
    expect(screen.getByText("Done")).toBeVisible();
  });

  it("says when there are no items, and still offers New", async () => {
    show([]);
    expect(await screen.findByText("No items in this view")).toBeVisible();
    expect(screen.getByRole("button", { name: "New" })).toBeVisible();
  });

  it("saves a title from its cell on Enter, and shows it at once", async () => {
    const sent = answer("/items/title", { path: "tasks/roses", moved: true, changeId: "c1" });
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Title: Plan the garden" }));
    const input = screen.getByRole("textbox", { name: "Title" });
    await userEvent.clear(input);
    await userEvent.type(input, "Roses{Enter}");
    expect(await screen.findByRole("button", { name: "Title: Roses" })).toHaveFocus();
    await waitFor(() =>
      expect(sent).toMatchObject([{ path: "tasks/plan-the-garden", title: "Roses" }]),
    );
  });

  it("undoes a saved title from its cell before the view refreshes and ignores Undo in a property cell", async () => {
    answer("/items/title", { path: "tasks/roses", moved: true, changeId: "c1" });
    const undone: unknown[] = [];
    server.use(
      http.post("/v1/nests/:nestId/undos", async ({ request }) => {
        undone.push(await request.json());
        return HttpResponse.json({ id: "undo-1" }, { status: 202 });
      }),
      http.get("/v1/nests/:nestId/undos/:id", () =>
        HttpResponse.json({ id: "undo-1", state: "complete", undid: "", steps: [] }),
      ),
    );
    const { client } = show();
    const nestId = storyWorkspace.nest.id;
    const undo = () => pressUndoKey(client, nestId, "Undo", document.activeElement);
    await userEvent.click(await screen.findByRole("button", { name: "Title: Plan the garden" }));
    const input = screen.getByRole("textbox", { name: "Title" });
    await userEvent.clear(input);
    await userEvent.type(input, "Roses{Enter}");
    const title = await screen.findByRole("button", { name: "Title: Roses" });
    await waitFor(() => expect(newestStep(nestId, "Undo")?.changeId).toBe("c1"));

    screen.getByRole("button", { name: "Notes: Roses" }).focus();
    expect(undo()).toBe(false);
    title.focus();
    expect(undo()).toBe(true);
    expect(await screen.findByText("Renamed “Roses” to “Plan the garden”")).toBeInTheDocument();
    expect(undone).toMatchObject([{ changeId: "c1" }]);
    expect(screen.getByRole("button", { name: "Title: Plan the garden" })).toHaveFocus();
    forgetSteps();
  });

  it("sends what its rows were read at, so the API finds a title or a folder that moved", async () => {
    const titles = answer("/items/title", { path: "errands/roses", moved: true, changeId: "c1" });
    const made = answer("/items/create", { path: "errands/buy-boxes" }, 201);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "New" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Title" }), "Buy boxes{Enter}");
    await waitFor(() => expect(made).toMatchObject([{ folder: "tasks", folderSeen: "demo.0" }]));
    await userEvent.click(screen.getByRole("button", { name: "Title: Plan the garden" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Title" }), "!{Enter}");
    await waitFor(() =>
      expect(titles).toMatchObject([{ path: "tasks/plan-the-garden", seen: "demo.0" }]),
    );
  });

  it("saves a value where its page is now", async () => {
    const asked = pageIsAt("errands/plan-the-garden");
    const read = fileHas(GARDEN);
    const sent = answer("/items/fields/value", SAVED);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Notes: Roses" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Notes" }), "!{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ path: "errands/plan-the-garden" }]));
    expect(asked).toEqual([{ path: "tasks/plan-the-garden", seen: "demo.0" }]);
    expect(read).toEqual(["errands/plan-the-garden"]);
  });

  it("changes no page when it can't tell where the value's page went", async () => {
    server.use(
      http.get("*/v1/nests/:nestId/items/by-path", ({ request }) =>
        new URL(request.url).searchParams.has("seen")
          ? HttpResponse.json(
              { error: { code: "reading-stale", message: "The item may have moved." } },
              { status: 409 },
            )
          : HttpResponse.json(summaryAt("tasks/plan-the-garden"), movesSoFar()),
      ),
    );
    const read = fileHas(GARDEN);
    const sent = answer("/items/fields/value", SAVED);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Notes: Roses" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Notes" }), "!{Enter}");
    expect(await screen.findByRole("textbox", { name: "Notes" })).toHaveValue("Roses!");
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(sent).toEqual([]);
    expect(read).toEqual([]);
  });

  it("keeps the old title on Escape, or when it's left blank", async () => {
    const sent = answer("/items/title", {});
    show();
    const title = { name: "Title: Plan the garden" };
    await userEvent.click(await screen.findByRole("button", title));
    await userEvent.type(screen.getByRole("textbox"), "x{Escape}");
    await userEvent.click(screen.getByRole("button", title));
    await userEvent.clear(screen.getByRole("textbox"));
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("button", title)).toBeVisible();
    expect(sent).toEqual([]);
  });

  it("opens a refused title again, with why under it", async () => {
    answer("/items/title", { error: { code: "reserved-name", message: "Reserved" } }, 409);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Title: Plan the garden" }));
    await userEvent.type(screen.getByRole("textbox"), " 2{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This name is reserved on Windows. Try a different title.",
    );
    expect(screen.getByRole("textbox")).toHaveValue("Plan the garden 2");
  });

  it("sends an open edit when the table goes away, but not one already refused", async () => {
    const sent = answer(
      "/items/title",
      { error: { code: "reserved-name", message: "Reserved" } },
      409,
    );
    const { unmount } = show();
    await userEvent.click(await screen.findByRole("button", { name: "Title: Plan the garden" }));
    await userEvent.type(screen.getByRole("textbox"), " 2{Enter}");
    await screen.findByRole("alert");
    await userEvent.click(document.body);
    unmount();
    expect(sent).toHaveLength(1);

    const again = show();
    await userEvent.click(await screen.findByRole("button", { name: "Title: Plan the garden" }));
    await userEvent.type(screen.getByRole("textbox"), " 3");
    again.unmount();
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ title: "Plan the garden 3" });
  });

  it("opens the page from the title on a touch screen, and edits it nowhere", async () => {
    touch = true;
    show();
    expect(await screen.findByRole("link", { name: "Plan the garden" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Title/u })).toBeNull();
  });

  it("saves a value against the file as it is now", async () => {
    fileHas(GARDEN);
    const sent = answer("/items/fields/value", SAVED);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Notes: Roses" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Notes" }), " by the fence{Enter}");
    await waitFor(() =>
      expect(sent).toEqual([
        {
          path: "tasks/plan-the-garden",
          seen: "demo.0",
          revision: "r1",
          name: "Notes",
          value: "Roses by the fence",
        },
      ]),
    );
    expect(screen.getByRole("button", { name: "Notes: Roses by the fence" })).toBeVisible();
  });

  it("clears a value left blank, and ticks a checkbox with one click", async () => {
    fileHas(GARDEN);
    const sent = answer("/items/fields/value", SAVED);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Notes: Roses" }));
    await userEvent.clear(screen.getByRole("textbox"));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(sent).toHaveLength(1));
    await userEvent.click(screen.getByRole("checkbox", { name: "Booked" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toMatchObject([
      { name: "Notes", value: null },
      { name: "Booked", value: true },
    ]);
    expect(screen.getByRole("checkbox", { name: "Booked" })).toBeChecked();
  });

  it("doesn't save over a value that changed elsewhere", async () => {
    fileHas(item("Plan the garden", { Notes: { kind: "text", text: "Tulips" } }));
    const sent = answer("/items/fields/value", SAVED);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Notes: Roses" }));
    await userEvent.type(screen.getByRole("textbox"), "!{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("“Notes” was changed elsewhere.");
    expect(sent).toEqual([]);
  });

  it("saves a second change made before the view shows the first, even back to the old value", async () => {
    let notes = "Roses";
    const sent: unknown[] = [];
    server.use(
      http.get("*/v1/nests/:nestId/items/fields", () => {
        const { fields } = item("Plan the garden", { Notes: { kind: "text", text: notes } });
        return HttpResponse.json({
          revision: notes,
          fields,
          collection: null,
          issues: [],
          cut: false,
        });
      }),
      http.post<never, { value: string }>(
        "*/v1/nests/:nestId/items/fields/value",
        async ({ request }) => {
          notes = (await request.json()).value;
          sent.push(notes);
          return HttpResponse.json(SAVED);
        },
      ),
    );
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Notes: Roses" }));
    await userEvent.type(screen.getByRole("textbox"), "!{Enter}");
    await userEvent.click(screen.getByRole("button", { name: "Notes: Roses!" }));
    await userEvent.type(screen.getByRole("textbox"), "{Backspace}{Enter}");
    await waitFor(() => expect(sent).toEqual(["Roses!", "Roses"]));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Notes: Roses" })).toBeVisible();
  });

  it("asks for a number where one is needed, and sends nothing", async () => {
    const sent = answer("/items/fields/value", SAVED);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Cost: Empty" }));
    await userEvent.type(screen.getByRole("textbox"), "a lot{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a number, such as 1200.");
    expect(sent).toEqual([]);
  });

  it("shows an item that's a Collection with its first view's icon", async () => {
    show([item("Plan the garden"), { ...item("Books"), collectionLayout: "board" }]);
    const picture = async (title: string) =>
      (await screen.findByRole("button", { name: `Title: ${title}` }))
        .closest("td")
        ?.querySelector("svg")?.innerHTML;
    render(<ItemIcon kind="page" layout="board" className="expected" />);
    const board = document.querySelector("svg.expected, .expected svg")?.innerHTML;
    expect(board).toBeTruthy();
    expect(await picture("Books")).toBe(board);
    expect(await picture("Plan the garden")).not.toBe(board);
  });

  it("doesn't let a value be changed that was too large to come in full", async () => {
    const garden = item("Plan the garden", {
      Notes: { kind: "written", written: null },
      Cost: { kind: "number", number: 1200 },
    });
    const done: FieldValue = { kind: "choices", choices: ["Done"] };
    const fields = garden.fields.map((own) =>
      own.name === "Status" ? { ...own, definition: null, value: done } : own,
    );
    show([{ ...garden, fields, cut: true }]);
    expect(await screen.findByRole("button", { name: "Cost: 1200" })).toBeVisible();
    // Its value is missing, and so is what kind of property Status is.
    expect(screen.getAllByText("This value can't be shown or edited here.")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /^(Notes|Status)/u })).toBeNull();
  });

  it("makes a page in the Collection from New's title", async () => {
    const sent = answer("/items/create", { path: "tasks/buy-boxes" }, 201);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "New" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Title" }), "Buy boxes{Enter}");
    await waitFor(() => expect(screen.getByRole("button", { name: "New" })).toHaveFocus());
    expect(sent).toMatchObject([{ kind: "page", folder: "tasks", name: "Buy boxes" }]);
  });

  it("makes nothing from a blank title, and says why a title was refused", async () => {
    const sent = answer(
      "/items/create",
      { error: { code: "reserved-name", message: "This name is reserved." } },
      409,
    );
    show();
    await userEvent.click(await screen.findByRole("button", { name: "New" }));
    await userEvent.keyboard("{Enter}");
    expect(sent).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "New" }));
    await userEvent.keyboard("Plan the garden{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("This name is reserved.");
    expect(screen.getByRole("textbox")).toHaveValue("Plan the garden");
  });

  it("follows a value changed elsewhere", async () => {
    const { showItems } = show();
    const row = (await screen.findByText("Roses")).closest("tr");
    showItems([item("Plan the garden", { Notes: { kind: "text", text: "Tulips" } })]);
    expect(row && within(row).getByText("Tulips")).toBeVisible();
  });

  it("doesn't save over a value changed elsewhere since its cell was opened", async () => {
    const sent = answer("/items/fields/value", SAVED);
    const { showItems } = show();
    await userEvent.click(await screen.findByRole("button", { name: "Notes: Roses" }));
    await userEvent.type(screen.getByRole("textbox"), "!");
    fileHas(NOTES("Tulips"));
    showItems([NOTES("Tulips")]);
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("“Notes” was changed elsewhere.");
    expect(sent).toEqual([]);
    // Said once: Enter again saves it.
    await userEvent.type(screen.getByRole("textbox"), "{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ value: "Roses!" }]));
  });

  it("still checks a retry after a failed save against the value the cell opened with", async () => {
    server.use(http.get("*/v1/nests/:nestId/items/fields", () => HttpResponse.error()));
    const sent = answer("/items/fields/value", SAVED);
    const { showItems } = show();
    await userEvent.click(await screen.findByRole("button", { name: "Notes: Roses" }));
    await userEvent.type(screen.getByRole("textbox"), "!{Enter}");
    const input = await screen.findByRole("textbox");
    fileHas(NOTES("Tulips"));
    showItems([NOTES("Tulips")]);
    await userEvent.type(input, "{Enter}");
    expect(await screen.findByText("“Notes” was changed elsewhere.")).toBeVisible();
    expect(sent).toEqual([]);
    await userEvent.type(screen.getByRole("textbox"), "{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ value: "Roses!" }]));
  });

  it("shows a value changed back elsewhere", async () => {
    fileHas(GARDEN);
    answer("/items/fields/value", SAVED);
    const { showItems } = show();
    await userEvent.click(await screen.findByRole("button", { name: "Notes: Roses" }));
    await userEvent.clear(screen.getByRole("textbox"));
    await userEvent.keyboard("Tulips{Enter}");
    await userEvent.click(screen.getByRole("checkbox", { name: "Booked" }));
    const booked = { Booked: { kind: "checkbox", checked: true } } satisfies Record<
      string,
      FieldValue
    >;
    showItems([item("Plan the garden", { Notes: { kind: "text", text: "Tulips" }, ...booked })]);
    showItems([GARDEN]);
    expect(screen.getByRole("button", { name: "Notes: Roses" })).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Booked" })).not.toBeChecked();
  });

  it("keeps the line breaks of a text with several lines", async () => {
    const lines = NOTES("Call first\nThen visit");
    fileHas(lines);
    const sent = answer("/items/fields/value", SAVED);
    show([lines]);
    await userEvent.click(await screen.findByRole("button", { name: /^Notes: Call first/u }));
    await userEvent.type(screen.getByRole("textbox", { name: "Notes" }), "!{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ value: "Call first\nThen visit!" }]));
  });

  it("keeps a saved date while its new one is half typed, and clears it once it's empty", async () => {
    const due: FieldDefinition = field("Due", "date");
    const dated: CollectionItem = {
      ...GARDEN,
      fields: [{ name: "Due", definition: due, value: { kind: "date", date: "2027-01-15" } }],
    };
    fileHas(dated);
    const sent = answer("/items/fields/value", SAVED);
    show([dated], [due]);
    await userEvent.click(await screen.findByRole("button", { name: "Due: Jan 15, 2027" }));
    const input = screen.getByLabelText("Due");
    // Backspace on one part of the date leaves no value. The browser reports none after it.
    Object.defineProperty(input, "validity", { configurable: true, value: { badInput: true } });
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a date, such as 2027-01-15.");
    expect(sent).toEqual([]);
    Object.defineProperty(input, "validity", { configurable: true, value: { badInput: false } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(sent).toMatchObject([{ name: "Due", value: null }]));
  });

  it("keeps what's typed when the cell's last save is refused meanwhile", async () => {
    let refuse = () => {};
    const waits = new Promise<void>((resolve) => (refuse = resolve));
    fileHas(GARDEN);
    server.use(
      http.post("*/v1/nests/:nestId/items/fields/value", async () => {
        await waits;
        return HttpResponse.json(
          { status: "read-only", paths: ["tasks/plan-the-garden/page.md"] },
          { status: 409, ...movesSoFar() },
        );
      }),
    );
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Notes: Roses" }));
    await userEvent.type(screen.getByRole("textbox"), " one{Enter}");
    await userEvent.click(screen.getByRole("button", { name: "Notes: Roses one" }));
    await userEvent.type(screen.getByRole("textbox"), " and two");
    refuse();
    expect(await screen.findByText("This page is read-only.")).toBeVisible();
    expect(screen.getByRole("textbox")).toHaveValue("Roses one and two");
    await userEvent.keyboard("{Escape}");
  });

  it("says why when text that doesn't fit goes away with its row", async () => {
    const { showItems } = show();
    await userEvent.click(await screen.findByRole("button", { name: "Cost: Empty" }));
    await userEvent.type(screen.getByRole("textbox"), "about 900");
    showItems([]);
    expect(await screen.findByText("Enter a number, such as 1200.")).toBeVisible();
    expect(screen.getByText("The change to “Plan the garden” wasn't saved.")).toBeVisible();
  });

  it("says why when a half-typed date goes away with its row", async () => {
    const due: FieldDefinition = field("Due", "date");
    const { showItems } = show([GARDEN], [due]);
    await userEvent.click(await screen.findByRole("button", { name: "Due: Empty" }));
    const input = screen.getByLabelText("Due");
    Object.defineProperty(input, "validity", { configurable: true, value: { badInput: true } });
    fireEvent.keyUp(input, { key: "1" });
    showItems([]);
    expect(await screen.findByText("Enter a date, such as 2027-01-15.")).toBeVisible();
  });

  it("leaves the focus in a cell opened while New's page is made", async () => {
    let made = () => {};
    const waits = new Promise<void>((resolve) => (made = resolve));
    server.use(
      http.post("*/v1/nests/:nestId/items/create", async () => {
        await waits;
        return HttpResponse.json({ path: "tasks/buy-boxes" }, { status: 201, ...movesSoFar() });
      }),
    );
    show();
    await userEvent.click(await screen.findByRole("button", { name: "New" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Title" }), "Buy boxes{Enter}");
    await userEvent.click(screen.getByRole("button", { name: "Notes: Roses" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Notes" }), " by the f");
    made();
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull());
    expect(screen.getByRole("textbox", { name: "Notes" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
  });

  it("changes a value without a type only to its own kind", async () => {
    const untyped = (name: string, written: unknown): PageField => ({
      name,
      definition: null,
      value: { kind: "written", written },
    });
    const old: CollectionItem = {
      ...GARDEN,
      fields: [untyped("count", 5), untyped("where", { city: "Rome" })],
    };
    fileHas(old);
    const sent = answer("/items/fields/value", SAVED);
    show([old], [], ["count", "where"]);
    await userEvent.click(await screen.findByRole("button", { name: "count: 5" }));
    await userEvent.clear(screen.getByRole("textbox"));
    await userEvent.keyboard("6{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ value: 6 }]));
    expect(screen.getByText('{"city":"Rome"}')).toBeVisible();
    expect(screen.queryByRole("button", { name: /^where/u })).toBeNull();
  });

  it("saves a value though a title saved meanwhile cancels its read", async () => {
    const sent = answer("/items/fields/value", SAVED);
    const { client } = show();
    let reads = 0;
    server.use(
      http.get("*/v1/nests/:nestId/items/fields", () => {
        reads += 1;
        if (reads === 1) refreshAfterMove(client, storyWorkspace.nest.id);
        return HttpResponse.json({
          revision: "r1",
          fields: GARDEN.fields,
          collection: null,
          issues: [],
          cut: false,
        });
      }),
    );
    await userEvent.click(await screen.findByRole("checkbox", { name: "Booked" }));
    await waitFor(() => expect(sent).toMatchObject([{ name: "Booked", value: true }]));
    expect(screen.getByRole("checkbox", { name: "Booked" })).toBeChecked();
  });

  it("doesn't open a refused text again once a later one was sent", async () => {
    fileHas(GARDEN);
    const refusals: (() => void)[] = [];
    server.use(
      http.post("*/v1/nests/:nestId/items/fields/value", async () => {
        await new Promise<void>((resolve) => refusals.push(resolve));
        return HttpResponse.json(
          { status: "read-only", paths: ["tasks/plan-the-garden/page.md"] },
          { status: 409, ...movesSoFar() },
        );
      }),
    );
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Notes: Roses" }));
    await userEvent.type(screen.getByRole("textbox"), " one{Enter}");
    await userEvent.click(screen.getByRole("button", { name: "Notes: Roses one" }));
    await userEvent.type(screen.getByRole("textbox"), " and two{Enter}");
    await waitFor(() => expect(refusals).toHaveLength(1));
    refusals[0]?.();
    // The second waits its turn, so the first was answered by now.
    await waitFor(() => expect(refusals).toHaveLength(2));
    expect(screen.getByRole("button", { name: "Notes: Roses one and two" })).toBeVisible();
    refusals[1]?.();
    expect(await screen.findByRole("textbox")).toHaveValue("Roses one and two");
  });

  it("puts a refused checkbox back, and says why", async () => {
    fileHas(GARDEN);
    answer("/items/fields/value", { status: "refused", reason: "reserved" }, 422);
    show();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Booked" }));
    expect(await screen.findByText("The change to “Plan the garden” wasn't saved.")).toBeVisible();
    // Nothing more is known, and trying again wouldn't help.
    expect(screen.queryByText(/This property|try again/iu)).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Booked" })).not.toBeChecked();
  });

  it("says under a cell that its value may not have been saved when the server fails", async () => {
    fileHas(GARDEN);
    answer("/items/fields/value", {}, 500);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Notes: Roses" }));
    await userEvent.type(screen.getByRole("textbox"), "!{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The change to “Notes” may not have been saved.",
    );
  });

  it("says under an open title that it may not have been saved when the server fails", async () => {
    answer("/items/title", {}, 500);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Title: Plan the garden" }));
    await userEvent.type(screen.getByRole("textbox"), "!{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The new title may not have been saved.",
    );
  });

  it.each([
    ["Notes: Roses", "/items/fields/value"],
    ["Title: Plan the garden", "/items/title"],
  ])("says once that %s may not have been saved after its row goes", async (cell, path) => {
    fileHas(GARDEN);
    answer(path, {}, 500);
    const { showItems } = show();
    await userEvent.click(await screen.findByRole("button", { name: cell }));
    await userEvent.type(screen.getByRole("textbox"), "!");
    showItems([]);
    expect(
      await screen.findByText("The change to “Plan the garden” may not have been saved."),
    ).toBeVisible();
    expect(screen.queryByText(/wasn't saved|try again/iu)).toBeNull();
  });

  it("keeps New's row until the view has the page, even after Escape", async () => {
    answer("/items/create", { path: "tasks/buy-boxes" }, 201);
    const { client } = show();
    const reads: (() => void)[] = [];
    const view = new QueryObserver(client, {
      queryKey: collectionKeys.view(storyWorkspace.nest.id, "tasks", {
        view: null,
        today: "2027-01-14",
      }),
      queryFn: () => new Promise((resolve) => reads.push(() => resolve(null))),
      initialData: null,
      staleTime: Infinity,
    });
    const stop = view.subscribe(() => undefined);
    await userEvent.click(await screen.findByRole("button", { name: "New" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Title" }), "Buy boxes{Enter}");
    await waitFor(() => expect(reads.length).toBeGreaterThan(0));
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Buy boxes");
    await waitFor(() => {
      for (const done of reads) done();
      expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
    });
    stop();
  });

  it("saves a value after the page text that's being saved", async () => {
    const id = "0190c1a2-0000-7000-8000-000000000001";
    const garden = { ...GARDEN, id };
    fileHas(garden);
    server.use(
      http.get("*/v1/items/:id", () =>
        HttpResponse.json(
          {
            nestId: storyWorkspace.nest.id,
            summary: { ...summaryAt(garden.path), id },
            ancestorPaths: [],
          },
          movesSoFar(),
        ),
      ),
    );
    const sent = answer("/items/fields/value", SAVED);
    const target = { nestId: storyWorkspace.nest.id, id, path: garden.path };
    let textSaved = () => {};
    const start = pageStart("r1");
    const queue = pageSaveQueues.open(
      target,
      () =>
        new SaveQueue(start, () => new Promise((resolve) => (textSaved = () => resolve(start)))),
    );
    queue.change(pageText());
    queue.saveNow();
    show([garden]);
    const between = vi.spyOn(queue, "between");
    await userEvent.click(await screen.findByRole("checkbox", { name: "Booked" }));
    await waitFor(() => expect(between).toHaveBeenCalled());
    expect(sent).toEqual([]);
    textSaved();
    await waitFor(() => expect(sent).toHaveLength(1));
  });
});
