import type { FieldDefinition, FieldValue, PageField } from "@nido/core/fields-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { date, FIELDS, one, several, text } from "../../../../.storybook/demo-collection";
import { propertyAnswers } from "../../../../.storybook/demo-properties";
import { storyWorkspace, withWorkspace } from "../../../../.storybook/story-router";
import { readNow } from "@/test/move-labels";
import { placeOf } from "../collection/use-page-turns";
import { PageTitle } from "../PageTitle";
import { PageProperties } from "./PageProperties";
import { PropertyLayoutMenu } from "./PropertyLayoutMenu";
import { usePageProperties } from "./use-page-properties";
import type { PropertyLayout } from "./use-property-layout";

/** A page's title over its properties, as its page has them. */
function TitledProperties({
  title,
  editable,
  layout: start,
}: {
  title: string;
  editable: boolean;
  layout: PropertyLayout;
}) {
  const [page] = useState(() => readNow({ id: null, path: "tasks/page", title }));
  const { data } = usePageProperties(storyWorkspace.nest.id, page.id, page.path);
  const [layout, setLayout] = useState(start);
  return (
    <div className="bg-canvas min-h-dvh p-5 sm:p-8">
      <div className="group/layout flex max-w-4xl items-start justify-between">
        <PageTitle title={title} length={title.length} />
        {layout === "hidden" ? (
          <PropertyLayoutMenu
            layout={layout}
            icon="ui.property.layout-full"
            align="end"
            className="mt-1 max-sm:-mt-0.5 max-sm:-mr-2.5"
            onLayout={setLayout}
          />
        ) : null}
      </div>
      {data && layout !== "hidden" ? (
        <PageProperties
          page={placeOf(page)}
          read={data}
          editable={editable}
          layout={layout}
          onLayout={setLayout}
          onToggle={() => setLayout(layout === "full" ? "compact" : "full")}
        />
      ) : null}
      <p className="mt-5">Book the photo first: the form asks for one from the last six months.</p>
    </div>
  );
}

const EMPTY: FieldValue = { kind: "empty" };
const define = (
  name: string,
  type: FieldDefinition["type"],
  show: FieldDefinition["show"] = null,
): FieldDefinition => ({ name, type, choices: [], show });

/** The demo Collection's properties, with these values. */
const task = (values: Record<string, FieldValue>): PageField[] =>
  FIELDS.map((definition) => ({
    name: definition.name,
    definition,
    value: values[definition.name] ?? EMPTY,
  }));
const PASSPORT = {
  Status: one("To do"),
  Area: one("Admin"),
  Tags: several("forms", "urgent"),
  Due: date("2027-01-06"),
  Notes: text("Photo booth first"),
};
const own = (definition: FieldDefinition, value: FieldValue): PageField => ({
  name: definition.name,
  definition,
  value,
});
const TRIP: PageField[] = [
  own(define("Budget", "number"), { kind: "number", number: 1200 }),
  own(define("Booked", "checkbox"), { kind: "checkbox", checked: true }),
  own(define("Leave", "date"), date("2027-03-12")),
  own(define("Rooms", "url"), { kind: "url", url: "https://example.com/rooms" }),
];
const HIDDEN = own(define("Fee", "number", "never"), { kind: "number", number: 80 });

/** A page in the Tasks Collection, whose properties are `fields`. */
const inTasks = (fields: PageField[]) => ({
  demoHandlers: propertyAnswers({
    fields,
    collection: { path: "tasks", title: "Tasks", fields: fields.map(({ name }) => name) },
  }).handlers,
});
const alone = (fields: PageField[]) => ({
  demoHandlers: propertyAnswers({ fields, collection: null }).handlers,
});

const meta = {
  title: "Nido/PageProperties",
  tags: ["autodocs"],
  component: TitledProperties,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A page's properties, under its title: its Collection's in their order, then its own. A click on a value changes it in its place. Empty ones are left out, and Add property brings them back or makes a new one. A click on a property's name opens its menu, and so does a right-click or a long press. The arrow above them goes between Full and the closed layout picked last, and the menu at the end of its line picks one of the four.",
      },
      story: { inline: false, height: "36rem" },
    },
  },
  decorators: [withWorkspace],
  args: { title: "Renew passport", editable: true, layout: "full" },
} satisfies Meta<typeof TitledProperties>;

export default meta;
type Story = StoryObj<typeof meta>;

const phone = { globals: { viewport: { value: "phone" } } };
const trip = { args: { title: "Trip to Lisbon" }, parameters: alone(TRIP) };

export const InACollection: Story = { parameters: inTasks(task(PASSPORT)) };

/** A page in no Collection has its own properties. */
export const ItsOwn: Story = trip;

/** A page with no properties shows only Add property. */
export const None: Story = { args: { title: "Packing list" }, parameters: alone([]) };

/** What isn't a number isn't saved, and the line under it says why. */
export const NotANumber: Story = {
  ...trip,
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: "Budget: 1200" }));
    await userEvent.keyboard(" or so{Enter}");
    await expect(screen.getByRole("alert")).toBeVisible();
  },
};

/** A date is typed or picked. */
export const ADate: Story = {
  parameters: inTasks(task(PASSPORT)),
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: "Due: Jan 6, 2027" }));
    const picker = await screen.findByRole("dialog", { name: "Due" });
    await waitFor(() => expect(within(picker).getByText("January 2027")).toBeVisible());
  },
};

const travel: Pick<Story, "args" | "parameters"> = {
  args: { title: "Trip to Lisbon" },
  parameters: alone([
    own(define("Leave", "date-time"), { kind: "date-time", dateTime: "2027-01-15T14:30" }),
    own(define("Stay", "date-range"), {
      kind: "date-range",
      start: "2027-01-15",
      end: "2027-01-20",
    }),
  ]),
};

/** A time that can't be read is marked, with a line that says what to type. */
export const ADateAndTime: Story = {
  ...travel,
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: /^Leave: Jan 15, 2027/u }));
    const time = await screen.findByRole("combobox", { name: "Time" });
    await userEvent.clear(time);
    await userEvent.type(time, "26:00{Enter}");
    await expect(screen.getByRole("alert")).toBeVisible();
  },
};

/** A time is typed, or picked from a list that opens at it. */
export const ATime: Story = {
  ...travel,
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: /^Leave: Jan 15, 2027/u }));
    await userEvent.click(await screen.findByRole("combobox", { name: "Time" }));
    const row = screen.getByRole("option", { selected: true });
    const list = screen.getByRole("listbox").getBoundingClientRect();
    await waitFor(() => expect(row).toBeVisible());
    await expect(row.getBoundingClientRect().top).toBeGreaterThanOrEqual(list.top);
    await expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(list.bottom);
  },
};

/** The list of times blurs the calendar behind it, as the other menus do, and is at its field. */
export const ATimeSurface: Story = {
  ...ATime,
  tags: ["!autodocs"],
  play: async (context) => {
    await ATime.play!(context);
    const field = screen.getByRole("combobox", { name: "Time" });
    const list = screen.getByRole("listbox", { name: "Times" });
    const popover = screen.getByRole("dialog", { name: "Leave" });
    // Inside the popover's glass, the list couldn't blur the calendar.
    await expect(popover.contains(list)).toBe(false);
    await waitFor(() => {
      const look = getComputedStyle(list);
      expect(look.backdropFilter).toBe(getComputedStyle(popover).backdropFilter);
      expect(look.backgroundColor).toBe(getComputedStyle(popover).backgroundColor);
      const at = field.getBoundingClientRect();
      const box = list.getBoundingClientRect();
      expect(Math.round(box.right - at.right)).toBe(0);
      expect(Math.round(box.top - at.bottom)).toBe(4);
    });
    await expect(getComputedStyle(list).backdropFilter).toContain("blur");
    // A pressed row is still picked, without closing the date.
    await userEvent.click(within(list).getByRole("option", { name: "3:00 PM" }));
    await expect(field).toHaveValue("3:00 PM");
    await expect(popover).toBeVisible();
  },
};

/** A range has a field for each end. */
export const ADateRange: Story = {
  ...travel,
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: /^Stay: Jan 15, 2027/u }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "End" })).toBeVisible());
    await expect(screen.getByRole("textbox", { name: "End" })).toHaveValue("Jan 20, 2027");
  },
};

/** Add property: the ones the page leaves out, then a new one by its type. */
export const Adding: Story = {
  parameters: inTasks([...task({ ...PASSPORT, Notes: EMPTY }), HIDDEN]),
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: "Add property" }));
    await waitFor(() => expect(screen.getByText("Existing properties")).toBeVisible());
  },
};

/** A new property's name is typed in its place, then its value. */
export const Naming: Story = {
  ...trip,
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: "Add property" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Number" }));
    const name = await screen.findByRole("textbox", { name: "Property name" });
    await waitFor(() => expect(name).toHaveFocus());
    await userEvent.keyboard("Nights");
  },
};

/** The duplicate name error fits on one line below the name and value. */
export const NameTaken: Story = {
  ...trip,
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: "Add property" }));
    await userEvent.click(await screen.findByText("Number"));
    const name = await screen.findByRole("textbox", { name: "Property name" });
    await waitFor(() => expect(name).toHaveFocus());
    await userEvent.keyboard("Budget{Enter}");
    const problem = await screen.findByRole("alert");
    await expect(problem).toHaveTextContent(
      "A property named “Budget” already exists on this page.",
    );
    const line = problem.getBoundingClientRect();
    const field = name.getBoundingClientRect();
    await expect(line.left).toBe(field.left);
    await expect(line.top).toBeGreaterThanOrEqual(field.bottom);
    await expect(line.right).toBeGreaterThan(field.right);
    await expect(line.height).toBeLessThan(40);
    await expect(screen.getByText("Empty").getBoundingClientRect().top).toBe(field.top);
  },
};

/** A property's menu. */
export const Menu: Story = {
  parameters: inTasks(task(PASSPORT)),
  play: async () => {
    const label = await screen.findByRole("button", { name: "Notes" });
    await userEvent.click(label);
    await waitFor(() =>
      expect(screen.getByText("Changes apply to all pages in “Tasks”.")).toBeVisible(),
    );
  },
};

/** One that always shows, and values written in another app that don't fit. */
export const AlwaysShownAndMisfits: Story = {
  parameters: inTasks([
    ...task({
      ...PASSPORT,
      Status: one("Waiting"),
      Due: { kind: "written", written: "next week" },
    }),
    own(define("Place", "text", "always"), EMPTY),
  ]),
  play: async () => {
    // Measure the words themselves, because a date's element is its whole button.
    const middle = (element: HTMLElement) => {
      const words = document.createRange();
      words.selectNodeContents(element.firstChild ?? element);
      const { top, height } = words.getBoundingClientRect();
      return top + height / 2;
    };
    // The value lines up with its message.
    const due = await screen.findByText("next week");
    const invalid = screen.getByText("Invalid date");
    await expect(Math.abs(middle(due) - middle(invalid))).toBeLessThan(2);
  },
};

/** A page Nido can't write. */
export const OnlyShown: Story = { ...trip, args: { ...trip.args, editable: false } };

export const Phone: Story = { ...phone, ...trip };

export const PhoneDate: Story = {
  ...phone,
  parameters: inTasks(task(PASSPORT)),
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: "Due: Jan 6, 2027" }));
    await waitFor(() => expect(screen.getByText("January 2027")).toBeVisible());
  },
};

export const PhoneDateAndTime: Story = { ...phone, ...ADateAndTime };
export const PhoneTime: Story = { ...phone, ...ATime };
export const PhoneDateRange: Story = { ...phone, ...ADateRange };

export const PhoneAdding: Story = {
  ...phone,
  parameters: inTasks([...task({ ...PASSPORT, Notes: EMPTY }), HIDDEN]),
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: "Add property" }));
    await waitFor(() => expect(screen.getByText("Existing properties")).toBeVisible());
  },
};

export const PhoneNameTaken: Story = { ...phone, ...NameTaken };

export const PhoneMenu: Story = {
  ...phone,
  parameters: inTasks(task(PASSPORT)),
  play: async () => {
    const label = await screen.findByRole("button", { name: "Notes" });
    await userEvent.click(label);
    await waitFor(() =>
      expect(screen.getByText("Changes apply to all pages in “Tasks”.")).toBeVisible(),
    );
  },
};

const passport = {
  args: { layout: "compact" },
  parameters: inTasks(task(PASSPORT)),
} satisfies Story;
const compactTrip = {
  args: { title: "Trip to Lisbon", layout: "compact" },
  parameters: alone([
    own(define("Budget", "number"), { kind: "number", number: 1200 }),
    own(define("Nights", "number"), { kind: "number", number: 4 }),
    own(define("Booked", "checkbox"), { kind: "checkbox", checked: true }),
    own(define("Leave", "date"), date("2027-03-12")),
    own(define("Rooms", "url"), { kind: "url", url: "https://example.com/rooms" }),
  ]),
} satisfies Story;
/** Opens the menu of the value named `name`. */
const openValue = async (name: string) => {
  await userEvent.click(await screen.findByRole("button", { name }));
  return screen.findByRole("dialog");
};
const openLayouts = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "Property layout" }));
  await waitFor(() => expect(screen.getByText("Minimized")).toBeVisible());
};

/** One row with each value beside its property's icon. */
export const Compact: Story = passport;

/** A number and a checkbox keep their name. */
export const CompactNumbers: Story = compactTrip;

/** The pointer on a value shows its property's name. */
export const CompactTooltip: Story = {
  ...passport,
  play: async () => {
    await userEvent.hover(await screen.findByRole("button", { name: "Tags: forms, urgent" }));
    await waitFor(() => expect(screen.getByText("Tags")).toBeVisible());
  },
};

/** What doesn't fit the row is counted, and the count opens them all in full. */
export const CompactTooMany: Story = {
  args: { layout: "compact" },
  parameters: inTasks([
    ...task({
      ...PASSPORT,
      Tags: several("forms", "urgent", "calls", "errands"),
      Notes: text("Photo booth first, then the form at the town hall. Bring the old passport."),
    }),
    ...["Fee", "Copies", "Visits", "Weeks"].map((name) =>
      own(define(name, "number"), { kind: "number", number: 12 }),
    ),
  ]),
  play: async () => {
    const more = await screen.findByRole("button", { name: /more propert/u });
    await expect(more).toBeVisible();
  },
};

/** A value that doesn't fit its property keeps its warning. */
export const CompactMisfit: Story = {
  args: { layout: "compact" },
  parameters: inTasks(task({ ...PASSPORT, Due: { kind: "written", written: "next week" } })),
};

/** The pointer on it says why. */
export const CompactMisfitTooltip: Story = {
  ...CompactMisfit,
  play: async () => {
    await userEvent.hover(await screen.findByRole("button", { name: /^Due: next week/u }));
    await waitFor(() => expect(screen.getByText("Due: Invalid date")).toBeVisible());
  },
};

export const CompactText: Story = {
  ...passport,
  play: async () => {
    await openValue("Notes: Photo booth first");
  },
};

export const CompactNumber: Story = {
  ...compactTrip,
  play: async () => {
    await openValue("Budget: 1200");
  },
};

/** What isn't a number isn't saved: the menu stays open and says why. */
export const CompactNotANumber: Story = {
  ...compactTrip,
  play: async () => {
    const menu = await openValue("Budget: 1200");
    await userEvent.type(within(menu).getByRole("textbox"), " or so{Enter}");
    await waitFor(() => expect(within(menu).getByRole("alert")).toBeVisible());
  },
};

export const CompactDate: Story = {
  ...passport,
  play: async () => {
    const menu = await openValue("Due: Jan 6, 2027");
    await waitFor(() => expect(within(menu).getByText("January 2027")).toBeVisible());
  },
};

export const CompactLink: Story = {
  ...compactTrip,
  play: async () => {
    const menu = await openValue("Rooms: https://example.com/rooms");
    await waitFor(() => expect(within(menu).getByText("Open link")).toBeVisible());
  },
};

export const CompactCheckbox: Story = {
  ...compactTrip,
  play: async () => {
    await openValue("Booked: Checked");
  },
};

export const CompactStatus: Story = {
  ...passport,
  play: async () => {
    await openValue("Status: To do");
  },
};

/** Only the arrow and the word. */
export const Minimized: Story = { ...passport, args: { layout: "minimized" } };

export const Layouts: Story = { ...passport, play: openLayouts };

/** Nothing under the title: a button beside it brings them back. */
export const Hidden: Story = { ...passport, args: { layout: "hidden" }, play: openLayouts };

export const PhoneCompact: Story = { ...phone, ...passport };
export const PhoneCompactNumbers: Story = { ...phone, ...compactTrip };
export const PhoneMinimized: Story = { ...phone, ...Minimized };
export const PhoneHidden: Story = { ...phone, ...passport, args: { layout: "hidden" } };
export const PhoneLayouts: Story = { ...phone, ...Layouts };
export const PhoneCompactNumber: Story = { ...phone, ...CompactNumber };
export const PhoneCompactDate: Story = {
  ...phone,
  ...CompactDate,
  args: { title: "Send the form", layout: "compact" },
  parameters: inTasks(task({ Status: PASSPORT.Status, Due: PASSPORT.Due })),
};
export const PhoneCompactStatus: Story = { ...phone, ...CompactStatus };
export const PhoneCompactLink: Story = {
  ...phone,
  args: { title: "Book the rooms", layout: "compact" },
  parameters: alone([
    own(define("Rooms", "url"), { kind: "url", url: "https://example.com/rooms" }),
    own(define("Booked", "checkbox"), { kind: "checkbox", checked: true }),
  ]),
  play: CompactLink.play,
};
