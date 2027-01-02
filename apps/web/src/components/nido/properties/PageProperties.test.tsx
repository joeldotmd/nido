import type { FieldDefinition, FieldValue, PageField } from "@nido/core/fields-contract";
import { Toaster } from "@nido/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
  within,
  fireEvent,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { delay, http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNidoQueryClient } from "@/api/query-client";
import { seenPath, type SeenPath } from "@/api/readings";
import { readNow } from "@/test/move-labels";
import { server } from "@/test/msw-server";
import { pageIsAt } from "@/test/page-lookup";
import { propertyAnswers } from "../../../../.storybook/demo-properties";
import { StoryRouter, storyWorkspace } from "../../../../.storybook/story-router";
import { WorkspaceContext } from "../workspace-context";
import { PageProperties } from "./PageProperties";
import { usePageProperties } from "./use-page-properties";
import type { PropertyLayout } from "./use-property-layout";

const PAGE = { id: null, path: "tasks/renew-passport", title: "Renew passport" };
const EMPTY: FieldValue = { kind: "empty" };

function property(
  name: string,
  type: FieldDefinition["type"],
  value: FieldValue = EMPTY,
  more: Partial<FieldDefinition> = {},
): PageField {
  return { name, definition: { name, type, choices: [], show: null, ...more }, value };
}
const BUDGET = property("Budget", "number", { kind: "number", number: 1200 });
const BOOKED = property("Booked", "checkbox", { kind: "checkbox", checked: true });
const LEAVE = property("Leave", "date", { kind: "date", date: "2027-03-12" });
const ROOMS = property("Rooms", "url", { kind: "url", url: "https://example.com/rooms" });
const NOTES = property("Notes", "text");

function Area({
  editable,
  seen,
  start,
}: {
  editable: boolean;
  seen: SeenPath["seen"];
  start: PropertyLayout;
}) {
  const { data } = usePageProperties(storyWorkspace.nest.id, PAGE.id, PAGE.path);
  const [layout, setLayout] = useState(start);
  return data && layout !== "hidden" ? (
    <>
      <PageProperties
        page={{ ...PAGE, seen }}
        read={data}
        editable={editable}
        layout={layout}
        onLayout={setLayout}
        onToggle={() => setLayout(layout === "full" ? "compact" : "full")}
      />
      <textarea aria-label="Page text" />
    </>
  ) : null;
}

let client = createNidoQueryClient();
async function show(
  fields: PageField[],
  {
    shared = [],
    editable = true,
    cut = false,
    strict = false,
    layout = "full",
  }: {
    shared?: string[];
    editable?: boolean;
    cut?: boolean;
    strict?: boolean;
    layout?: PropertyLayout;
  } = {},
) {
  const collection = shared.length > 0 ? { path: "tasks", title: "Tasks", fields: shared } : null;
  const { handlers, sent } = propertyAnswers({ fields, collection, cut });
  server.use(...handlers);
  const { seen } = seenPath(readNow({ ...PAGE }));
  client = createNidoQueryClient();
  render(
    <QueryClientProvider client={client}>
      <StoryRouter address="/">
        <WorkspaceContext value={storyWorkspace}>
          <Area editable={editable} seen={seen} start={layout} />
          <Toaster />
        </WorkspaceContext>
      </StoryRouter>
    </QueryClientProvider>,
    { reactStrictMode: strict },
  );
  await screen.findByRole("group", { name: "Properties" });
  return sent;
}

/** Another app changes the page's values, and the page is read again. */
async function changedElsewhere(...fields: PageField[]) {
  const { handlers, sent } = propertyAnswers({ fields, collection: null });
  server.use(...handlers);
  await act(() => client.invalidateQueries());
  return sent;
}

const value = (name: string | RegExp) => screen.findByRole("button", { name });
const labels = () =>
  [...document.querySelectorAll<HTMLElement>("[data-property]")].map((row) => row.dataset.property);
async function openMenu(name: string) {
  await userEvent.pointer({
    keys: "[MouseRight]",
    target: screen.getByRole("button", { name }),
  });
  return screen.findByRole("menu", { name });
}

let phone = false;
beforeEach(() => {
  phone = false;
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

describe("PageProperties", () => {
  it("shows properties with a value, and those set to always show", async () => {
    await show([
      BUDGET,
      NOTES,
      property("Fee", "number", { kind: "number", number: 5 }, { show: "never" }),
      property("Place", "text", EMPTY, { show: "always" }),
    ]);
    expect(labels()).toEqual(["Budget", "Place"]);
    expect(screen.getByRole("button", { name: "Budget: 1200" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Place: Empty" })).toHaveTextContent("Empty");
    expect(screen.getByRole("button", { name: "Add property" })).toBeVisible();
  });

  it.each<PropertyLayout>(["full", "compact"])(
    "doesn't let a value be changed that was too large to come in full, in %s",
    async (layout) => {
      const lost: PageField = { name: "Plan", definition: null, value: BUDGET.value };
      await show([BUDGET, { ...ROOMS, value: { kind: "written", written: null } }, lost], {
        cut: true,
        layout,
      });
      expect(screen.getByRole("button", { name: "Budget: 1200" })).toBeVisible();
      expect(screen.getAllByText("Value unavailable.")).toHaveLength(2);
      expect(
        screen.queryByRole("button", { name: /^(Rooms|Plan): (?!Value unavailable)/u }),
      ).toBeNull();
    },
  );

  it("says that a value too large to show can't be edited, on focus and on a tap", async () => {
    await show([{ ...ROOMS, value: { kind: "written", written: null } }], {
      cut: true,
      layout: "compact",
    });
    const value = screen.getByRole("button", { name: "Rooms: Value unavailable." });
    expect(screen.queryByText("This value is too large to edit in the app.")).toBeNull();
    act(() => value.focus());
    expect(await screen.findByText("This value is too large to edit in the app.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByText("This value is too large to edit in the app.")).toBeNull(),
    );
    await userEvent.pointer([{ keys: "[TouchA]", target: value }]);
    expect(await screen.findByText("This value is too large to edit in the app.")).toBeVisible();
  });

  it("saves typed text with Enter, and keeps the old value with Escape", async () => {
    const sent = await show([BUDGET]);
    await userEvent.click(await value("Budget: 1200"));
    await userEvent.keyboard("0{Escape}");
    expect(await value("Budget: 1200")).toHaveFocus();
    expect(sent).toEqual([]);
    await userEvent.keyboard("{Enter}5{Enter}");
    expect(await value("Budget: 12005")).toHaveFocus();
    await waitFor(() => expect(sent).toMatchObject([{ body: { name: "Budget", value: 12005 } }]));
  });

  it("lets only Ctrl+F reach the page while editing a property value", async () => {
    await show([BUDGET]);
    await userEvent.click(await value("Budget: 1200"));
    const pressed: string[] = [];
    const listen = ({ code }: KeyboardEvent) => void pressed.push(code);
    window.addEventListener("keydown", listen);
    await userEvent.keyboard("{Control>}[KeyF][KeyB]{/Control}5");
    window.removeEventListener("keydown", listen);
    expect(pressed).toEqual(["KeyF"]);
  });

  it("keeps the line breaks of a text with several lines", async () => {
    const lines = "Call first\nThen visit";
    const sent = await show([property("Notes", "text", { kind: "text", text: lines })]);
    await userEvent.click(await screen.findByRole("button", { name: /^Notes: Call first/u }));
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}Pay{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ body: { value: `${lines}\nPay` } }]));
  });

  it("changes a value with no type only to the type it has", async () => {
    const count: FieldValue = { kind: "written", written: 5 };
    const sent = await show([{ name: "count", definition: null, value: count }]);
    await userEvent.click(await value("count: 5"));
    await userEvent.keyboard("x{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a number like 1200");
    await userEvent.keyboard("{Backspace}0{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ body: { name: "count", value: 50 } }]));
  });

  it("doesn't save over a text or a date changed elsewhere since it was opened", async () => {
    await show([BUDGET, LEAVE]);
    await userEvent.click(await value("Budget: 1200"));
    await userEvent.keyboard("0");
    const budget = property("Budget", "number", { kind: "number", number: 900 });
    let sent = await changedElsewhere(budget, LEAVE);
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("The property changed elsewhere.")).toBeVisible();
    expect(sent).toEqual([]);
    await userEvent.keyboard("{Escape}");

    await userEvent.click(await value("Leave: Mar 12, 2027"));
    const leave = property("Leave", "date", { kind: "date", date: "2027-04-02" });
    sent = await changedElsewhere(budget, leave);
    await userEvent.click(await screen.findByRole("button", { name: "Clear" }));
    expect(await screen.findByText("“Leave” couldn't be saved.")).toBeVisible();
    expect(sent).toEqual([]);
    expect(await value("Leave: Apr 2, 2027")).toBeVisible();
  });

  it("says under a number what's wrong with it, and doesn't save it", async () => {
    const sent = await show([BUDGET]);
    await userEvent.click(await value("Budget: 1200"));
    await userEvent.keyboard(" about{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a number like 1200");
    expect(screen.getByRole("textbox", { name: "Budget" })).toHaveValue("1200 about");
    expect(sent).toEqual([]);
  });

  it("hides a cleared property, leaving focus on Add property", async () => {
    await show([BUDGET, BOOKED]);
    await userEvent.click(await value("Budget: 1200"));
    await userEvent.clear(screen.getByRole("textbox", { name: "Budget" }));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(labels()).toEqual(["Booked"]));
    expect(screen.getByRole("button", { name: "Add property" })).toHaveFocus();
  });

  it("saves where the page is now, when its folder moved since it was read", async () => {
    const sent = await show([BOOKED]);
    const asked = pageIsAt("errands/renew-passport");
    await userEvent.click(screen.getByRole("checkbox", { name: "Booked" }));
    await waitFor(() =>
      expect(sent).toMatchObject([
        { body: { path: "errands/renew-passport", seen: "demo.0", value: false } },
      ]),
    );
    expect(asked).toEqual([{ path: "tasks/renew-passport", seen: "demo.0" }]);
  });

  it("changes a checkbox with one click", async () => {
    const sent = await show([BOOKED]);
    await userEvent.click(screen.getByRole("checkbox", { name: "Booked" }));
    await waitFor(() => expect(sent).toMatchObject([{ body: { value: false } }]));
  });

  it("takes a date typed or picked, and clears it", async () => {
    const sent = await show([LEAVE]);
    await userEvent.click(await value("Leave: Mar 12, 2027"));
    let picker = within(await screen.findByRole("dialog", { name: "Leave" }));
    const field = picker.getByRole("textbox", { name: "Leave" });
    expect(field).toHaveFocus();
    await userEvent.clear(field);
    await userEvent.type(field, "next week{Enter}");
    expect(picker.getByRole("alert")).toHaveTextContent("Enter a date like Jan 15, 2027");
    await userEvent.clear(field);
    await userEvent.type(field, "Apr 2, 2027");
    // The calendar follows what's typed.
    expect(picker.getByText("April 2027")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await userEvent.click(await value("Leave: Apr 2, 2027"));
    picker = within(await screen.findByRole("dialog", { name: "Leave" }));
    await userEvent.click(picker.getByRole("button", { name: "Tuesday, April 6, 2027" }));
    await userEvent.click(await value("Leave: Apr 6, 2027"));
    picker = within(await screen.findByRole("dialog", { name: "Leave" }));
    await userEvent.click(picker.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(labels()).toEqual([]));
    expect(sent).toMatchObject([
      { body: { value: "2027-04-02" } },
      { body: { value: "2027-04-06" } },
      { body: { value: null } },
    ]);
  });

  it("saves a typed date when you click away, but not with Escape", async () => {
    const sent = await show([LEAVE]);
    const type = async (typed: string) => {
      await userEvent.click(await value("Leave: Mar 12, 2027"));
      const field = await screen.findByRole("textbox", { name: "Leave" });
      await userEvent.clear(field);
      await userEvent.type(field, typed);
    };
    await type("Apr 2, 2027{Escape}");
    await type("Apr 2, 2027");
    await userEvent.click(screen.getByRole("textbox", { name: "Page text" }));
    await waitFor(() => expect(sent).toMatchObject([{ body: { value: "2027-04-02" } }]));
  });

  it.each(["Apr 2, 2027", ""])(
    "leaves the focus in the page's text when it's clicked with “%s” typed in a date",
    async (typed) => {
      await show([LEAVE]);
      await userEvent.click(await value("Leave: Mar 12, 2027"));
      const field = await screen.findByRole("textbox", { name: "Leave" });
      await userEvent.clear(field);
      if (typed !== "") await userEvent.type(field, typed);
      const text = screen.getByRole("textbox", { name: "Page text" });
      await userEvent.click(text);
      await userEvent.keyboard("hello world");
      expect(text).toHaveValue("hello world");
      expect(text).toHaveFocus();
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it.each<PropertyLayout>(["full", "compact"])(
    "keeps a day that can't be read, saying so, and drops it with the next click away in %s",
    async (layout) => {
      const sent = await show([LEAVE], { layout });
      await userEvent.click(await value("Leave: Mar 12, 2027"));
      const field = await screen.findByRole("textbox", { name: "Leave" });
      await userEvent.clear(field);
      await userEvent.type(field, "next week");
      const text = screen.getByRole("textbox", { name: "Page text" });
      await userEvent.click(text);
      expect(screen.getByRole("alert")).toHaveTextContent("Enter a date like Jan 15, 2027");
      expect(field).toHaveValue("next week");
      await userEvent.click(text);
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Leave" })).toBeNull());
      expect(await value("Leave: Mar 12, 2027")).toBeVisible();
      expect(sent).toEqual([]);
    },
  );

  it.each([
    ["saves a day typed when its row goes away", "Apr 2, 2027", "2027-04-02"],
    ["says so when a row goes away with a day that can't be read", "next week", null],
  ])("%s", async (_, typed, saved) => {
    const sent = await show([LEAVE]);
    await userEvent.click(await value("Leave: Mar 12, 2027"));
    const field = await screen.findByRole("textbox", { name: "Leave" });
    await userEvent.clear(field);
    await userEvent.type(field, typed);
    // Without a press elsewhere, which would save it first.
    fireEvent.click(screen.getByRole("button", { name: "Properties" }));
    if (saved === null)
      expect(await screen.findByText("Enter a date like Jan 15, 2027.")).toBeVisible();
    else await waitFor(() => expect(sent).toMatchObject([{ body: { value: saved } }]));
  });

  it.each<[PropertyLayout, FieldDefinition["type"], FieldValue, string, string]>(
    (["full", "compact"] as const).flatMap((layout) => [
      [
        layout,
        "url",
        { kind: "url", url: "https://example.com" },
        "example",
        "Enter a link like https://example.com",
      ],
      [
        layout,
        "email",
        { kind: "email", email: "sam@example.com" },
        "sam@",
        "Enter an email like a@b.com",
      ],
      [
        layout,
        "phone",
        { kind: "phone", phone: "+1 555 0100" },
        "call me",
        "Enter a number like +1 555 0100",
      ],
    ]),
  )(
    "in %s, keeps a %s that doesn't fit where it's typed and sends nothing",
    async (layout, type, saved, typed, reason) => {
      const sent = await show([property("Trip", type, saved)], { layout });
      await userEvent.click(await value(/^Trip: /u));
      const field = await screen.findByRole("textbox", { name: "Trip" });
      await userEvent.clear(field);
      await userEvent.type(field, `${typed}{Enter}`);
      expect(screen.getByRole("alert")).toHaveTextContent(reason);
      expect(field).toHaveValue(typed);
      expect(sent).toEqual([]);
    },
  );

  const START = property("Start", "date-time", {
    kind: "date-time",
    dateTime: "2027-01-15T14:30:45",
  });
  const STAY = property("Stay", "date-range", {
    kind: "date-range",
    start: "2027-01-15",
    end: "2027-01-20",
  });

  it.each<PropertyLayout>(["full", "compact"])(
    "changes a date and time in two fields, keeping its seconds, in %s",
    async (layout) => {
      const sent = await show([START], { layout });
      await userEvent.click(await value(/^Start: Jan 15, 2027, 2:30\sPM$/u));
      const time = await screen.findByRole("combobox", { name: "Time" });
      await userEvent.clear(time);
      await userEvent.type(time, "26:00{Enter}");
      expect(screen.getByRole("alert")).toHaveTextContent("Enter a time like 2:30 PM");
      expect(time).toBeInvalid();
      expect(time).toHaveFocus();
      expect(sent).toEqual([]);
      await userEvent.clear(time);
      await userEvent.type(time, "2:45 PM");
      // A day picked waits for Save, since the time may change too.
      await userEvent.click(screen.getByRole("button", { name: /January 16/u }));
      expect(screen.getByRole("textbox", { name: "Date" })).toHaveValue("Jan 16, 2027");
      expect(sent).toEqual([]);
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(sent).toMatchObject([{ body: { value: "2027-01-16T14:45:45" } }]));
    },
  );

  it("picks a time from a list that goes along with what's typed", async () => {
    const sent = await show([START]);
    await userEvent.click(await value(/^Start: /u));
    const time = await screen.findByRole("combobox", { name: "Time" });
    expect(screen.queryByRole("listbox")).toBeNull();
    await userEvent.click(time);
    expect(screen.getByRole("option", { selected: true }).textContent).toMatch(/^2:30\sPM$/u);
    const active = () =>
      document.getElementById(time.getAttribute("aria-activedescendant") ?? "")?.textContent;
    await userEvent.clear(time);
    await userEvent.type(time, "4");
    expect(active()).toMatch(/^4:00\sPM$/u);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(time).toHaveDisplayValue(/^4:30\sPM$/u);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(sent).toEqual([]);
    // Escape closes the list first, then the editor.
    await userEvent.click(time);
    await userEvent.click(screen.getByRole("option", { name: /^5:00\sPM$/u }));
    expect(time).toHaveFocus();
    await userEvent.click(time);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Start" })).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ body: { value: "2027-01-15T17:00:45" } }]));
  });

  it.each([
    ["Enter", () => userEvent.keyboard("{Enter}")],
    ["Save", () => userEvent.click(screen.getByRole("button", { name: "Save" }))],
    ["a click away", () => userEvent.click(screen.getByRole("textbox", { name: "Page text" }))],
  ])("saves a time that isn't in the list as it's typed, with %s", async (_, leave) => {
    const start: FieldValue = { kind: "date-time", dateTime: "2027-01-15T14:30" };
    const sent = await show([property("Start", "date-time", start)]);
    await userEvent.click(await value(/^Start: /u));
    const time = await screen.findByRole("combobox", { name: "Time" });
    await userEvent.clear(time);
    await userEvent.type(time, "4:03 PM");
    expect(screen.getByRole("listbox")).toBeVisible();
    await leave();
    await waitFor(() => expect(sent).toMatchObject([{ body: { value: "2027-01-15T16:03" } }]));
    expect(await value(/^Start: Jan 15, 2027, 4:03\sPM$/u)).toBeVisible();
  });

  it("changes a time in a range that holds times", async () => {
    const sent = await show([
      property("Stay", "date-range", {
        kind: "date-range",
        start: "2027-01-15T14:30",
        end: "2027-01-20T11:00",
      }),
    ]);
    await userEvent.click(await value(/^Stay: /u));
    const time = await screen.findByRole("combobox", { name: "End time" });
    await userEvent.clear(time);
    await userEvent.type(time, "4{Enter}");
    await waitFor(() =>
      expect(sent).toMatchObject([{ body: { value: "2027-01-15T14:30/2027-01-20T16:00" } }]),
    );
  });

  it.each([
    ["Save", () => userEvent.click(screen.getByRole("button", { name: "Save" }))],
    [
      "Enter in a date field",
      () => userEvent.type(screen.getByRole("textbox", { name: "Start" }), "{Enter}"),
    ],
  ])("keeps the missing time hint visible after %s", async (_, save) => {
    await show([
      property("Stay", "date-range", {
        kind: "date-range",
        start: "2027-01-15T14:30",
        end: "2027-01-20T11:00",
      }),
    ]);
    await userEvent.click(await value(/^Stay: /u));
    const time = await screen.findByRole("combobox", { name: "End time" });
    await userEvent.clear(time);
    await save();
    expect(await screen.findByText("Add a time to both dates or neither")).toBeVisible();
    expect(time).toHaveFocus();
    expect(screen.queryByRole("listbox", { name: "Times" })).toBeNull();
  });

  it("moves the calendar along with a date as it's typed, with no error", async () => {
    const sent = await show([LEAVE]);
    await userEvent.click(await value("Leave: Mar 12, 2027"));
    const field = await screen.findByRole("textbox", { name: "Leave" });
    const selected = () =>
      screen.queryByRole("gridcell", { selected: true })?.querySelector("button")?.dataset.day;
    await userEvent.clear(field);
    await userEvent.type(field, "11/");
    expect(screen.getByText(/^November \d{4}$/u)).toBeVisible();
    expect(selected()).toBeUndefined();
    await userEvent.type(field, "6");
    expect(selected()).toMatch(/-11-06$/u);
    await userEvent.type(field, "/2028");
    expect(selected()).toBe("2028-11-06");
    expect(screen.queryByRole("alert")).toBeNull();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ body: { value: "2028-11-06" } }]));
  });

  it("picks a range's days for the field typed in last", async () => {
    const sent = await show([STAY]);
    await userEvent.click(await value("Stay: Jan 15, 2027 – Jan 20, 2027"));
    await userEvent.click(await screen.findByRole("textbox", { name: "End" }));
    await userEvent.click(screen.getByRole("button", { name: /January 12/u }));
    expect(screen.getByRole("textbox", { name: "End" })).toHaveValue("Jan 12, 2027");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The end comes before the start");
    await userEvent.click(screen.getByRole("textbox", { name: "Start" }));
    await userEvent.click(screen.getByRole("button", { name: /January 11/u }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toMatchObject([{ body: { value: "2027-01-11/2027-01-12" } }]));
  });

  it("asks for the end once a new range has its start", async () => {
    const sent = await show([
      property("Stay", "date-range", { kind: "date-range", start: "2027-01-15", end: null }),
    ]);
    await userEvent.click(await value("Stay: Jan 15, 2027"));
    await userEvent.click(await screen.findByRole("button", { name: /January 12/u }));
    expect(screen.getByRole("textbox", { name: "End" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: /January 14/u }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toMatchObject([{ body: { value: "2027-01-12/2027-01-14" } }]));
  });

  it("opens a value that doesn't fit with how to correct it, and leaves it when nothing changed", async () => {
    const sent = await show([
      property("Due", "date", { kind: "written", written: "next week" }),
      property("Budget", "number", { kind: "written", written: "about 900" }),
    ]);
    await userEvent.click(await value("Due: next week"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a date like Jan 15, 2027");
    await userEvent.click(screen.getByRole("textbox", { name: "Page text" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(await value("Budget: about 900"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a number like 1200");
    await userEvent.keyboard("{Escape}");
    expect(sent).toEqual([]);
  });

  it("closes the calendar with a second click on the date, saving what was typed", async () => {
    const sent = await show([LEAVE]);
    const date = await value("Leave: Mar 12, 2027");
    await userEvent.click(date);
    await screen.findByRole("dialog", { name: "Leave" });
    await userEvent.click(date);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(date).toHaveFocus();
    expect(sent).toEqual([]);

    await userEvent.click(date);
    const field = await screen.findByRole("textbox", { name: "Leave" });
    await userEvent.clear(field);
    await userEvent.type(field, "Apr 2, 2027");
    await userEvent.click(date);
    await waitFor(() => expect(sent).toMatchObject([{ body: { value: "2027-04-02" } }]));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a link beside it, and changes it with a click", async () => {
    await show([ROOMS]);
    const link = screen.getByRole("link", { name: "Open example.com/rooms" });
    expect(link).toHaveAttribute("href", "https://example.com/rooms");
    await userEvent.click(await value("Rooms: https://example.com/rooms"));
    expect(screen.getByRole("textbox", { name: "Rooms" })).toHaveValue("https://example.com/rooms");
  });

  it("shows a value that doesn't fit as written, with what's wrong", async () => {
    await show([
      property("Due", "date", { kind: "written", written: "next week" }),
      property("Status", "status", { kind: "choice", choice: "Waiting" }),
    ]);
    expect((await value("Due: next week")).textContent).toBe("next weekInvalid date");
    expect((await value("Status: Waiting")).textContent).toBe("Waiting");
  });

  it("says in one line what's wrong with a range that ends first, and a list with an empty item", async () => {
    await show([
      property("Trip", "date-range", { kind: "written", written: "2027-01-20/2027-01-15" }),
      property("Tags", "multi-choice", { kind: "written", written: ["travel", null] }),
    ]);
    expect(screen.getByText("Trip").closest("[data-property]")).toHaveTextContent(
      "Jan 20, 2027 – Jan 15, 2027Invalid date range",
    );
    expect(screen.getByText("Tags").closest("[data-property]")).toHaveTextContent("Invalid choice");
  });

  it("shows a date with no type in words", async () => {
    const sent = await show([
      { name: "due", definition: null, value: { kind: "written", written: "2027-01-15" } },
    ]);
    await userEvent.click(await value("due: Jan 15, 2027"));
    const field = screen.getByRole("textbox", { name: "due" });
    await userEvent.clear(field);
    await userEvent.type(field, "Jan 16, 2027{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ body: { value: { date: "2027-01-16" } } }]));
  });

  it("only shows a list that has no kind, which text would replace", async () => {
    await show([
      {
        name: "aliases",
        definition: null,
        value: { kind: "written", written: ["Passport", "Travel papers"] },
      },
    ]);
    expect(screen.getByText("Passport, Travel papers")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^aliases:/u })).toBeNull();
  });

  it.each<PropertyLayout>(["full", "compact"])(
    "only shows choices when picking one would lose part of the value, in %s",
    async (layout) => {
      const tags: FieldValue = { kind: "written", written: ["travel", 7, null] };
      const topics: FieldValue = { kind: "written", written: ["travel", null] };
      await show(
        [property("Tags", "multi-choice", tags), property("Topics", "multi-choice", topics)],
        {
          layout,
        },
      );
      expect(await value('Topics: ["travel",null]')).toBeVisible();
      expect(screen.queryByRole("button", { name: /^Tags: /u })).toBeNull();
    },
  );

  it("brings back an empty property with its editor open", async () => {
    const sent = await show([BUDGET, NOTES], { shared: ["Budget", "Notes"] });
    await userEvent.click(screen.getByRole("button", { name: "Add property" }));
    const menu = within(await screen.findByRole("menu"));
    expect(menu.getByText("Existing properties")).toBeVisible();
    expect(menu.queryByText(/every page/u)).toBeNull();
    await userEvent.click(menu.getByRole("menuitem", { name: /Notes/u }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Notes" })).toHaveFocus());
    await userEvent.keyboard("Photo first{Enter}");
    await waitFor(() => expect(sent).toMatchObject([{ body: { value: "Photo first" } }]));
  });

  it("tells the hidden properties from the empty ones", async () => {
    const fee = property("Fee", "number", { kind: "number", number: 80 }, { show: "never" });
    await show([NOTES, fee]);
    await userEvent.click(screen.getByRole("button", { name: "Add property" }));
    const menu = within(await screen.findByRole("menu"));
    const crossedEye = (name: RegExp) =>
      menu.getByRole("menuitem", { name }).querySelector("svg:last-child:not(:first-child)");
    expect(menu.getByRole("menuitem", { name: /Fee/u })).toHaveTextContent("Hidden");
    expect(crossedEye(/Fee/u)).toBeInTheDocument();
    expect(menu.getByRole("menuitem", { name: /Notes/u })).toHaveTextContent("Empty");
    expect(crossedEye(/Notes/u)).toBeNull();
  });

  it("adds a property to the page, then takes its value", async () => {
    const sent = await show([BUDGET]);
    await userEvent.click(screen.getByRole("button", { name: "Add property" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Number" }));
    const name = await screen.findByRole("textbox", { name: "Property name" });
    await waitFor(() => expect(name).toHaveFocus());
    await userEvent.keyboard("Budget{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A property named “Budget” already exists on this page.",
    );
    await userEvent.clear(name);
    await userEvent.type(name, "Nights{Enter}");
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Nights" })).toHaveFocus());
    await userEvent.keyboard("4{Enter}");
    expect(await value("Nights: 4")).toBeVisible();
    expect(sent.map(({ route }) => route)).toEqual(["page", "page", "value"]);
    expect(sent[1]).toMatchObject({
      body: { seen: "demo.0", change: { kind: "add", name: "Nights" } },
    });
  });

  it("leaves the focus where it went while a new property's name was saved", async () => {
    await show([]);
    await userEvent.click(screen.getByRole("button", { name: "Add property" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Text" }));
    const name = await screen.findByRole("textbox", { name: "Property name" });
    await waitFor(() => expect(name).toHaveFocus());
    await userEvent.keyboard("Nights");
    const text = screen.getByRole("textbox", { name: "Page text" });
    await userEvent.click(text);
    await userEvent.keyboard("h");
    expect(await value("Nights: Empty")).toBeVisible();
    await userEvent.keyboard("ello world");
    expect(text).toHaveValue("hello world");
    expect(screen.queryByRole("textbox", { name: "Nights" })).toBeNull();
  });

  it("names another new property while the first saves, and says when the first is refused", async () => {
    const sent = await show([BUDGET]);
    const pick = async (kind: string) => {
      await userEvent.click(screen.getByRole("button", { name: "Add property" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: kind }));
      const field = await screen.findByRole("textbox", { name: "Property name" });
      await waitFor(() => expect(field).toHaveFocus());
      expect(field).toHaveValue("");
    };
    let letGo = () => {};
    const held = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    server.use(http.post("*/v1/nests/:nestId/items/fields/change", () => held, { once: true }));
    await pick("Number");
    await userEvent.keyboard("Budget");
    await pick("Text");
    await userEvent.keyboard("Mood");
    letGo();
    expect(await screen.findByText("“Budget” couldn't be added.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Property name" })).toHaveValue("Mood");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Mood" })).toHaveFocus());
    expect(sent).toHaveLength(2);
  });

  it("opens a new text property's editor in StrictMode too", async () => {
    await show([], { strict: true });
    await userEvent.click(screen.getByRole("button", { name: "Add property" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Text" }));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Property name" })).toHaveFocus(),
    );
    await userEvent.keyboard("Nights{Enter}");
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Nights" })).toHaveFocus());
  });

  it("puts the focus back on a property's name after its rename, also one that changes nothing", async () => {
    await show([BUDGET]);
    const rename = async (typed: string) => {
      await userEvent.click(
        within(await openMenu("Budget")).getByRole("menuitem", { name: "Rename" }),
      );
      const name = await screen.findByRole("textbox", { name: "Property name" });
      await waitFor(() => expect(name).toHaveFocus());
      await userEvent.keyboard(typed);
    };
    await rename("s{Escape}");
    expect(screen.getByRole("button", { name: "Budget" })).toHaveFocus();
    await rename("{Enter}");
    expect(screen.getByRole("button", { name: "Budget" })).toHaveFocus();
    // Holding Enter doesn't open the menu of the name that gets the focus.
    await rename("{Enter>4/}");
    expect(screen.queryByRole("menu")).toBeNull();
    await rename("s{Enter}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Budgets" })).toHaveFocus());
  });

  it("doesn't send a refused name again when the focus leaves it", async () => {
    const sent = await show([BUDGET]);
    await userEvent.click(screen.getByRole("button", { name: "Add property" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Number" }));
    const name = await screen.findByRole("textbox", { name: "Property name" });
    await waitFor(() => expect(name).toHaveFocus());
    await userEvent.keyboard("Budget{Enter}");
    expect(await screen.findByRole("alert")).toBeVisible();
    await userEvent.click(screen.getByRole("textbox", { name: "Page text" }));
    expect(screen.getByRole("alert")).toBeVisible();
    expect(sent).toHaveLength(1);
  });

  it("adds, renames and changes a Collection's property in the Collection", async () => {
    const sent = await show([BUDGET], { shared: ["Budget"] });
    let menu = within(await openMenu("Budget"));
    expect(menu.getByText("Changes apply to all pages in “Tasks”.")).toBeVisible();
    await userEvent.click(menu.getByRole("menuitem", { name: "Rename" }));
    const name = await screen.findByRole("textbox", { name: "Property name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Cost{Enter}");
    await waitFor(() => expect(labels()).toEqual(["Cost"]));
    menu = within(await openMenu("Cost"));
    await userEvent.click(menu.getByRole("menuitem", { name: /^Type /u }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Text" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toMatchObject([
      {
        route: "collection",
        body: { path: "tasks", change: { change: { kind: "rename", name: "Budget", to: "Cost" } } },
      },
      { route: "collection", body: { change: { change: { kind: "type", type: "text" } } } },
    ]);
    // Changing its type opens nothing.
    const area = within(screen.getByRole("group", { name: "Properties" }));
    expect(area.queryByRole("textbox")).toBeNull();
  });

  it("changes a Collection's property where the Collection is now", async () => {
    const sent = await show([BUDGET], { shared: ["Budget"] });
    const asked = pageIsAt("errands");
    const menu = within(await openMenu("Budget"));
    await userEvent.click(menu.getByRole("menuitem", { name: /^Type /u }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Text" }));
    await waitFor(() =>
      expect(sent).toMatchObject([
        { route: "collection", body: { path: "errands", seen: "demo.0" } },
      ]),
    );
    expect(asked).toEqual([{ path: "tasks", seen: "demo.0" }]);
  });

  it("opens a property's menu with a click, and says its type", async () => {
    await show([BUDGET]);
    const label = screen.getByRole("button", { name: "Budget" });
    await userEvent.click(label);
    const menu = within(await screen.findByRole("menu", { name: "Budget" }));
    expect(menu.getByRole("menuitem", { name: "Type Number" })).toBeVisible();
    // A click on the name of an open menu closes it.
    await userEvent.click(label);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await userEvent.click(label);
    expect(await screen.findByRole("menu", { name: "Budget" })).toBeVisible();
  });

  it("opens a property's menu with Enter after a press on its name that wasn't a click", async () => {
    await show([BUDGET]);
    const name = screen.getByRole("button", { name: "Budget" });
    await userEvent.click(name);
    await screen.findByRole("menu", { name: "Budget" });
    await userEvent.pointer({ keys: "[MouseRight]", target: name });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    name.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("menu", { name: "Budget" })).toBeVisible();
  });

  it("opens a property's panel with a tap on a phone", async () => {
    phone = true;
    await show([BUDGET]);
    await userEvent.click(screen.getByRole("button", { name: "Budget" }));
    const panel = within(await screen.findByRole("dialog", { name: "Budget" }));
    expect(panel.getByRole("button", { name: "Type Number" })).toBeVisible();
  });

  it("asks before it deletes a Collection's property from every page", async () => {
    const sent = await show([BUDGET], { shared: ["Budget"] });
    const menu = within(await openMenu("Budget"));
    await userEvent.click(menu.getByRole("menuitem", { name: "Delete property" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Delete property" }));
    expect(
      dialog.getByText("Deleting “Budget” will also delete its values from all pages in “Tasks”."),
    ).toBeVisible();
    expect(sent).toEqual([]);
    await userEvent.click(dialog.getByRole("button", { name: "Delete property" }));
    await waitFor(() => expect(labels()).toEqual([]));
    expect(sent).toMatchObject([{ route: "collection" }]);
  });

  it("goes back to the property's name when deleting it is canceled, and to Add property when it's gone", async () => {
    await show([BUDGET], { shared: ["Budget"] });
    const ask = async () => {
      const menu = within(await openMenu("Budget"));
      await userEvent.click(menu.getByRole("menuitem", { name: "Delete property" }));
      return within(await screen.findByRole("dialog", { name: "Delete property" }));
    };
    await userEvent.click((await ask()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Budget" })).toHaveFocus());
    await userEvent.click((await ask()).getByRole("button", { name: "Delete property" }));
    await waitFor(() => expect(labels()).toEqual([]));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add property" })).toHaveFocus());
  });

  it("leaves the focus on a checkbox just added or brought back", async () => {
    await show([BUDGET, property("Paid", "checkbox")]);
    await userEvent.click(screen.getByRole("button", { name: "Add property" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Paid/u }));
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Paid" })).toHaveFocus());
    await userEvent.click(screen.getByRole("button", { name: "Add property" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Checkbox" }));
    const name = await screen.findByRole("textbox", { name: "Property name" });
    await waitFor(() => expect(name).toHaveFocus());
    await userEvent.keyboard("Packed{Enter}");
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Packed" })).toHaveFocus());
  });

  it("deletes the page's own property at once, and one with no type by its value", async () => {
    const sent = await show([
      BUDGET,
      { name: "mood", definition: null, value: { kind: "written", written: "good" } },
    ]);
    await userEvent.click(
      within(await openMenu("Budget")).getByRole("menuitem", { name: "Delete property" }),
    );
    await waitFor(() => expect(labels()).toEqual(["mood"]));
    const menu = within(await openMenu("mood"));
    expect(menu.queryByRole("menuitem", { name: "Rename" })).toBeNull();
    await userEvent.click(menu.getByRole("menuitem", { name: "Delete property" }));
    await waitFor(() => expect(labels()).toEqual([]));
    expect(sent).toMatchObject([
      { route: "page", body: { change: { kind: "remove", name: "Budget" } } },
      { route: "value", body: { name: "mood", value: null } },
    ]);
  });

  it.each([
    [["a"], "The file for one page is set to read-only."],
    [["a", "b"], "The files for 2 pages are set to read-only."],
  ])("says why a change wasn't saved, with %j read-only", async (paths, why) => {
    await show([BUDGET], { shared: ["Budget"] });
    server.use(
      http.post("*/v1/nests/:nestId/items/collection/change", () =>
        HttpResponse.json({ status: "items-read-only", paths }, { status: 409 }),
      ),
    );
    await userEvent.click(
      within(await openMenu("Budget")).getByRole("menuitem", { name: "Rename" }),
    );
    await userEvent.type(await screen.findByRole("textbox", { name: "Property name" }), "s{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      `“Budget” couldn't be renamed.${why}`,
    );
  });

  it("doesn't repeat the page's name when a choice of its own property isn't changed", async () => {
    const choices = [{ name: "Home", group: null, color: null }];
    await show([
      property("Area", "single-choice", { kind: "choice", choice: "Home" }, { choices }),
    ]);
    server.use(
      http.post("*/v1/nests/:nestId/items/fields/change", () =>
        HttpResponse.json({ status: "read-only", paths: [PAGE.path] }, { status: 409 }),
      ),
    );
    await userEvent.click(await value("Area: Home"));
    await userEvent.click(await screen.findByRole("button", { name: "Change Home" }));
    await userEvent.click(await screen.findByRole("button", { name: "Red" }));
    expect(await screen.findByText("“Home” couldn't be changed.")).toBeVisible();
    expect(screen.getByText("This page's file is set to read-only.")).toBeVisible();
  });

  it("says which property a refused deletion was for", async () => {
    await show([BUDGET], { shared: ["Budget"] });
    server.use(
      http.post("*/v1/nests/:nestId/items/collection/change", () =>
        HttpResponse.json({ status: "read-only", paths: ["tasks/page.md"] }, { status: 409 }),
      ),
    );
    await userEvent.click(
      within(await openMenu("Budget")).getByRole("menuitem", { name: "Delete property" }),
    );
    await userEvent.click(
      within(await screen.findByRole("dialog", { name: "Delete property" })).getByRole("button", {
        name: "Delete property",
      }),
    );
    expect(await screen.findByText("“Budget” couldn't be deleted.")).toBeVisible();
    expect(screen.getByText("The file for “Tasks” is set to read-only.")).toBeVisible();
  });

  it("says once that a deletion may not have been saved when the server fails", async () => {
    await show([BUDGET], { shared: ["Budget"] });
    server.use(
      http.post("*/v1/nests/:nestId/items/collection/change", () =>
        HttpResponse.json({}, { status: 500 }),
      ),
    );
    await userEvent.click(
      within(await openMenu("Budget")).getByRole("menuitem", { name: "Delete property" }),
    );
    await userEvent.click(
      within(await screen.findByRole("dialog", { name: "Delete property" })).getByRole("button", {
        name: "Delete property",
      }),
    );
    expect(await screen.findByText("“Budget” may not have been deleted.")).toBeVisible();
    expect(screen.queryByText(/couldn't|try again/iu)).toBeNull();
  });

  it.each([
    [["a"], "One page skipped."],
    [["a", "b"], "2 pages skipped."],
  ])("says how many pages a saved change couldn't reach: %j", async (paths, reason) => {
    await show([BUDGET], { shared: ["Budget"] });
    server.use(
      http.post("*/v1/nests/:nestId/items/collection/change", () =>
        HttpResponse.json({
          status: "saved",
          text: "",
          revision: "r2",
          issues: [],
          view: null,
          skipped: paths.map((path) => ({ path, reason: "changed" })),
          blocks: null,
        }),
      ),
    );
    await userEvent.click(
      within(await openMenu("Budget")).getByRole("menuitem", { name: /^Type /u }),
    );
    await userEvent.click(await screen.findByRole("menuitem", { name: "Text" }));
    expect(await screen.findByText("The change to “Budget” was saved.")).toBeVisible();
    expect(screen.getByText(reason)).toBeVisible();
  });

  it("confirms property deletion and reports how many pages were skipped", async () => {
    await show([BUDGET], { shared: ["Budget"] });
    server.use(
      http.post("*/v1/nests/:nestId/items/collection/change", () =>
        HttpResponse.json({
          status: "saved",
          text: "",
          revision: "r2",
          issues: [],
          view: null,
          skipped: [{ path: "a", reason: "changed" }],
          blocks: null,
        }),
      ),
    );
    await userEvent.click(
      within(await openMenu("Budget")).getByRole("menuitem", { name: "Delete property" }),
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Delete property" }));
    await userEvent.click(dialog.getByRole("button", { name: "Delete property" }));
    expect(await screen.findByText("The property “Budget” was deleted.")).toBeVisible();
    expect(screen.getByText("One page skipped.")).toBeVisible();
    expect(screen.queryByText(/was saved/u)).toBeNull();
  });

  it("changes a property again from a fresh read when the file changed in between", async () => {
    const sent = await show([BUDGET]);
    let refused = 0;
    server.use(
      http.post(
        "*/v1/nests/:nestId/items/fields/change",
        () => {
          refused += 1;
          return HttpResponse.json({ status: "send-start-text" }, { status: 409 });
        },
        { once: true },
      ),
    );
    await userEvent.click(
      within(await openMenu("Budget")).getByRole("menuitem", { name: "Delete property" }),
    );
    await waitFor(() => expect(labels()).toEqual([]));
    expect(refused).toBe(1);
    expect(sent).toMatchObject([{ body: { change: { kind: "remove" } } }]);
  });

  it("changes nothing on a page Nido can't write", async () => {
    await show([BUDGET, BOOKED, ROOMS], { editable: false });
    expect(screen.getByText("1200")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Booked" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "example.com/rooms" })).toBeVisible();
    expect(
      screen
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label") ?? button.textContent),
    ).toEqual(["Properties", "Property layout"]);
  });

  it("goes back to what opened a panel on a phone when it closes", async () => {
    phone = true;
    const status = property("Status", "status", { kind: "choice", choice: "To do" });
    await show([BUDGET, LEAVE, status]);
    const openers: Record<string, string> = {
      Leave: "Leave: Mar 12, 2027",
      Status: "Status: To do",
    };
    for (const title of ["Budget", "Add property", "Leave", "Status"]) {
      const button = await value(openers[title] ?? title);
      button.focus();
      await userEvent.keyboard("{Enter}");
      const panel = await screen.findByRole("dialog", { name: title });
      await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(button).toHaveFocus());
    }
    await userEvent.click(await value("Leave: Mar 12, 2027"));
    const picker = within(await screen.findByRole("dialog", { name: "Leave" }));
    await userEvent.click(picker.getByRole("button", { name: "Today" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /^Leave: /u })).toHaveFocus());
  });

  it.each([
    ["date", LEAVE, "Leave", "textbox", "Leave", "Apr 2, 2027"],
    ["date with a time", START, "Start", "textbox", "Date", "Apr 2, 2027"],
  ] as const)(
    "cancels a typed %s with Escape on a phone",
    async (_, shown, name, role, at, typed) => {
      phone = true;
      const sent = await show([shown]);
      const button = await value(new RegExp(`^${name}: `, "u"));
      const before = button.getAttribute("aria-label");
      await userEvent.click(button);
      const field = await screen.findByRole(role, { name: at });
      await userEvent.clear(field);
      await userEvent.type(field, typed);
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(button).toHaveFocus());
      expect(button.getAttribute("aria-label")).toBe(before);
      expect(sent).toEqual([]);
    },
  );

  it("closes an open time list with the first Escape on a phone, then cancels", async () => {
    phone = true;
    const sent = await show([START]);
    await userEvent.click(await value(/^Start: /u));
    const time = await screen.findByRole("combobox", { name: "Time" });
    await userEvent.clear(time);
    await userEvent.type(time, "4p");
    expect(screen.getByRole("listbox")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Start" })).toBeVisible();
    expect(time).toHaveDisplayValue("4p");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([]);
  });

  it.each([
    ["an empty part of its menu", (menu: HTMLElement) => userEvent.click(menu)],
    [
      "the month's name",
      (menu: HTMLElement) => userEvent.click(within(menu).getByText("April 2027")),
    ],
  ])("cancels a typed date with Escape after a click on %s", async (_, click) => {
    const sent = await show([LEAVE]);
    await userEvent.click(await value("Leave: Mar 12, 2027"));
    const field = await screen.findByRole("textbox", { name: "Leave" });
    await userEvent.clear(field);
    await userEvent.type(field, "Apr 2, 2027");
    await click(screen.getByRole("dialog"));
    expect(field).not.toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await value("Leave: Mar 12, 2027")).toHaveFocus();
    expect(sent).toEqual([]);
  });

  it("cancels a typed date with Escape on a phone when nothing has the focus", async () => {
    phone = true;
    const sent = await show([LEAVE]);
    await userEvent.click(await value("Leave: Mar 12, 2027"));
    const field = await screen.findByRole("textbox", { name: "Leave" });
    await userEvent.clear(field);
    await userEvent.type(field, "Apr 2, 2027");
    act(() => field.blur());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([]);
  });

  it("shows its menus as panels on a phone", async () => {
    phone = true;
    const sent = await show([BUDGET]);
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("button", { name: "Budget" }),
    });
    const panel = within(await screen.findByRole("dialog", { name: "Budget" }));
    await userEvent.click(panel.getByRole("button", { name: "Type Number" }));
    await userEvent.click(panel.getByRole("button", { name: "Text" }));
    await waitFor(() => expect(sent).toMatchObject([{ body: { change: { type: "text" } } }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Add property" }));
    const add = within(await screen.findByRole("dialog", { name: "Add property" }));
    await userEvent.click(add.getByRole("button", { name: "Date" }));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Property name" })).toHaveFocus(),
    );
  });

  it("goes between Full and the closed layout with the arrow, and picks one from the menu", async () => {
    await show([BUDGET]);
    const arrow = screen.getByRole("button", { name: "Properties" });
    expect(arrow).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(arrow);
    expect(arrow).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Add property" })).toBeNull();
    expect(await value("Budget: 1200")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Property layout" }));
    const menu = within(await screen.findByRole("menu"));
    expect(menu.getAllByRole("menuitem").map((row) => row.textContent)).toEqual([
      "Full",
      "Compact",
      "Minimized",
      "Hidden",
    ]);
    await userEvent.click(menu.getByRole("menuitem", { name: "Minimized" }));
    await waitFor(() => expect(labels()).toEqual([]));
    expect(arrow).toHaveTextContent("Properties");
    await userEvent.click(arrow);
    expect(labels()).toEqual(["Budget"]);
  });

  it("shows only Add property on a page with none, whatever its layout", async () => {
    await show([NOTES], { layout: "minimized" });
    expect(screen.queryByRole("button", { name: "Properties" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Property layout" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Add property" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Notes/u }));
    // Asked for, it shows with its field open.
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Notes" })).toHaveFocus());
    expect(screen.getByRole("button", { name: "Properties" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  describe("in Compact", () => {
    const compact = { layout: "compact" } satisfies { layout: PropertyLayout };
    const menuOf = (name: string) => screen.findByRole("dialog", { name });

    it("puts each property's icon beside its value, and its name in a tooltip", async () => {
      await show(
        [property("Status", "status", { kind: "choice", choice: "To do" }), LEAVE, BUDGET, BOOKED],
        compact,
      );
      const row = await value("Status: To do");
      for (const button of [row, await value("Leave: Mar 12, 2027")]) {
        expect(button.querySelector("svg")).toBeInTheDocument();
      }
      // A number and a checkbox say nothing without their name.
      expect(await value("Budget: 1200")).toHaveTextContent("Budget1200");
      const booked = await value("Booked: Checked");
      expect(booked).toHaveTextContent("Booked");
      // Its box is enough, with no icon beside it.
      expect(booked.firstElementChild).toHaveAttribute("role", "checkbox");
      expect(row).not.toHaveTextContent("Status");
      await userEvent.hover(row);
      expect(await screen.findByRole("tooltip")).toHaveTextContent("Status");
    });

    it("changes text and numbers in a menu, saved with Save, Enter or a click outside", async () => {
      const sent = await show([BUDGET], compact);
      await userEvent.click(await value("Budget: 1200"));
      let menu = within(await menuOf("Budget"));
      expect(menu.getByText("Budget")).toBeVisible();
      const field = menu.getByRole("textbox", { name: "Budget" });
      await waitFor(() => expect(field).toHaveFocus());
      await userEvent.clear(field);
      await userEvent.type(field, "1300");
      await userEvent.click(menu.getByRole("button", { name: "Save" }));
      const changed = await value("Budget: 1300");
      expect(changed).toHaveFocus();
      expect(screen.queryByRole("dialog")).toBeNull();
      await userEvent.click(changed);
      await menuOf("Budget");
      await userEvent.keyboard("0{Enter}");
      await userEvent.click(await value("Budget: 13000"));
      menu = within(await menuOf("Budget"));
      await userEvent.type(menu.getByRole("textbox"), "1");
      await userEvent.click(document.body);
      expect(await value("Budget: 130001")).toBeVisible();
      await waitFor(() =>
        expect(sent).toMatchObject([
          { body: { value: 1300 } },
          { body: { value: 13000 } },
          { body: { value: 130001 } },
        ]),
      );
    });

    it("doesn't save over a value changed elsewhere since its menu was opened", async () => {
      const count: FieldValue = { kind: "written", written: 5 };
      const untyped = { name: "count", definition: null, value: count };
      await show([BUDGET, untyped], compact);
      await userEvent.click(await value("Budget: 1200"));
      await userEvent.type(within(await menuOf("Budget")).getByRole("textbox"), "0");
      const budget = property("Budget", "number", { kind: "number", number: 900 });
      const sent = await changedElsewhere(budget, untyped);
      await userEvent.keyboard("{Enter}");
      expect(await screen.findByText("The property changed elsewhere.")).toBeVisible();
      expect(await value("Budget: 900")).toBeVisible();
      expect(sent).toEqual([]);

      // One with no kind keeps the kind it has.
      await userEvent.click(await value("count: 5"));
      await userEvent.type(within(await menuOf("count")).getByRole("textbox"), "0{Enter}");
      await waitFor(() => expect(sent).toMatchObject([{ body: { name: "count", value: 50 } }]));
    });

    it("leaves the focus in the page's text when it's clicked with a menu open", async () => {
      const sent = await show([BUDGET, BOOKED, LEAVE], compact);
      const text = screen.getByRole("textbox", { name: "Page text" });
      let typed = "";
      const typeAway = async () => {
        await userEvent.click(text);
        await userEvent.keyboard("hello ");
        typed += "hello ";
        expect(text).toHaveValue(typed);
        expect(screen.queryByRole("dialog")).toBeNull();
      };
      for (const name of ["Budget: 1200", "Booked: Checked", "Leave: Mar 12, 2027"]) {
        await userEvent.click(await value(name));
        await screen.findByRole("dialog");
        await typeAway();
      }
      expect(sent).toEqual([]);

      await userEvent.click(await value("Budget: 1200"));
      await userEvent.type(within(await menuOf("Budget")).getByRole("textbox"), "0");
      await typeAway();
      await waitFor(() => expect(sent).toMatchObject([{ body: { value: 12000 } }]));
    });

    it("closes a menu with a second click on its value, saving what was typed", async () => {
      const sent = await show([BUDGET, BOOKED, LEAVE], compact);
      for (const name of ["Budget: 1200", "Booked: Checked", "Leave: Mar 12, 2027"]) {
        const button = await value(name);
        await userEvent.click(button);
        await screen.findByRole("dialog");
        await userEvent.click(button);
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(button).toHaveFocus();
      }
      expect(sent).toEqual([]);

      const budget = await value("Budget: 1200");
      await userEvent.click(budget);
      await userEvent.type(within(await menuOf("Budget")).getByRole("textbox"), "0");
      await userEvent.click(budget);
      expect(await value("Budget: 12000")).toHaveFocus();
      expect(screen.queryByRole("dialog")).toBeNull();
      await waitFor(() => expect(sent).toMatchObject([{ body: { value: 12000 } }]));
    });

    it("keeps the old value with Escape on a phone", async () => {
      phone = true;
      const sent = await show([BUDGET], compact);
      await userEvent.click(await value("Budget: 1200"));
      await userEvent.type(await screen.findByRole("textbox", { name: "Budget" }), "5{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(await value("Budget: 1200")).toHaveFocus();
      expect(sent).toEqual([]);
    });

    it("keeps the old value with Escape, and clears it with Clear", async () => {
      const sent = await show([BUDGET, BOOKED], compact);
      await userEvent.click(await value("Budget: 1200"));
      await userEvent.type(await screen.findByRole("textbox", { name: "Budget" }), "5{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(await value("Budget: 1200")).toHaveFocus();
      expect(sent).toEqual([]);
      await userEvent.click(await value("Budget: 1200"));
      await userEvent.click(await screen.findByRole("button", { name: "Clear" }));
      await waitFor(() => expect(labels()).toEqual(["Booked"]));
      expect(sent).toMatchObject([{ body: { name: "Budget", value: null } }]);
      expect(screen.getByRole("button", { name: "Properties" })).toHaveFocus();
    });

    it("says in the menu what's wrong with a number, and leaves it on a second click outside", async () => {
      const sent = await show([BUDGET], compact);
      await userEvent.click(await value("Budget: 1200"));
      const menu = within(await menuOf("Budget"));
      await userEvent.type(menu.getByRole("textbox"), " or so");
      await userEvent.click(document.body);
      expect(menu.getByRole("alert")).toHaveTextContent("Enter a number like 1200");
      await userEvent.click(document.body);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(await value("Budget: 1200")).toBeVisible();
      expect(sent).toEqual([]);
    });

    it("opens a link from its menu", async () => {
      await show([ROOMS], compact);
      await userEvent.click(await value("Rooms: https://example.com/rooms"));
      const menu = within(await menuOf("Rooms"));
      expect(menu.getByRole("textbox")).toHaveValue("https://example.com/rooms");
      expect(menu.getByRole("link", { name: "Open link" })).toHaveAttribute(
        "href",
        "https://example.com/rooms",
      );
    });

    it("picks Checked or Not checked", async () => {
      const sent = await show([BOOKED], compact);
      await userEvent.click(await value("Booked: Checked"));
      const menu = within(await menuOf("Booked"));
      expect(menu.queryByRole("button", { name: "Save" })).toBeNull();
      await userEvent.click(menu.getByRole("button", { name: "Not checked" }));
      expect(await value("Booked: Not checked")).toHaveFocus();
      await waitFor(() => expect(sent).toMatchObject([{ body: { value: false } }]));
    });

    it("opens and closes a menu once while Enter is held", async () => {
      const sent = await show([BUDGET, BOOKED], compact);
      const hold = (element: Element) => {
        for (let repeats = 0; repeats < 3; repeats += 1) {
          fireEvent.keyDown(element, { key: "Enter", repeat: true });
        }
      };
      (await value("Budget: 1200")).focus();
      await userEvent.keyboard("{Enter>}");
      const field = within(await menuOf("Budget")).getByRole("textbox", { name: "Budget" });
      await waitFor(() => expect(field).toHaveFocus());
      hold(field);
      expect(field).toBeInTheDocument();
      await userEvent.keyboard("{/Enter}{Backspace}5{Enter>4/}");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(await value("Budget: 1205")).toHaveFocus();

      (await value("Booked: Checked")).focus();
      await userEvent.keyboard("{Enter>4/}");
      const menu = within(await menuOf("Booked"));
      await waitFor(() => expect(menu.getByRole("button", { name: "Checked" })).toHaveFocus());
      menu.getByRole("button", { name: "Not checked" }).focus();
      await userEvent.keyboard("{Enter>4/}");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(await value("Booked: Not checked")).toHaveFocus();
      await waitFor(() =>
        expect(sent).toMatchObject([{ body: { value: 1205 } }, { body: { value: false } }]),
      );
    });

    it("keeps the date menu open while the Enter that opened it is held", async () => {
      await show([LEAVE], compact);
      (await value("Leave: Mar 12, 2027")).focus();
      await userEvent.keyboard("{Enter>}");
      const field = within(await menuOf("Leave")).getByRole("textbox", { name: "Leave" });
      await waitFor(() => expect(field).toHaveFocus());
      fireEvent.keyDown(field, { key: "Enter", repeat: true });
      expect(field).toBeInTheDocument();
      await userEvent.keyboard("{/Enter}{Enter}");
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("saves a typed date with Save", async () => {
      const sent = await show([LEAVE], compact);
      await userEvent.click(await value("Leave: Mar 12, 2027"));
      const menu = within(await menuOf("Leave"));
      expect(menu.getByText("Leave")).toBeVisible();
      const field = menu.getByRole("textbox", { name: "Leave" });
      await userEvent.clear(field);
      await userEvent.type(field, "Apr 2, 2027");
      await userEvent.click(menu.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(sent).toMatchObject([{ body: { value: "2027-04-02" } }]));
    });

    it("only shows the values of a page Nido can't write", async () => {
      await show([BUDGET, ROOMS], { ...compact, editable: false });
      expect(screen.getByText("1200")).toBeVisible();
      expect(screen.getByRole("link", { name: "example.com/rooms" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Budget: 1200" })).toBeNull();
    });

    it("counts the values that don't fit, and opens them all in full", async () => {
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(80);
      // 300 less the arrow and the menu leaves 128: one value and the count.
      await show([BUDGET, BOOKED, LEAVE, ROOMS], compact);
      await userEvent.click(screen.getByRole("button", { name: "3 more properties" }));
      expect(screen.getByRole("button", { name: "Properties" })).toHaveFocus();
      expect(screen.getByRole("button", { name: "Add property" })).toBeVisible();
    });
  });
});

it("keeps a page's properties on screen while they're read where it moved to", async () => {
  const { handlers } = propertyAnswers({ fields: [BUDGET], collection: null });
  server.use(...handlers);
  const own = createNidoQueryClient();
  const { result, rerender } = renderHook(
    ({ id, path }) => usePageProperties(storyWorkspace.nest.id, id, path),
    {
      initialProps: { id: "p1", path: "tasks/passport" },
      wrapper: ({ children }) => <QueryClientProvider client={own}>{children}</QueryClientProvider>,
    },
  );
  await waitFor(() => expect(result.current.data?.fields).toHaveLength(1));
  server.use(http.get("*/v1/nests/:nestId/items/fields", () => delay("infinite")));
  rerender({ id: "p1", path: "errands/passport" });
  expect(result.current.isPending).toBe(false);
  expect(result.current.data?.fields.map(({ name }) => name)).toEqual(["Budget"]);
  // Another page has its own.
  rerender({ id: "p2", path: "errands/visa" });
  expect(result.current.isPending).toBe(true);
  expect(result.current.data).toBeUndefined();
});
