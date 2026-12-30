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
import { usePageProperties } from "./use-page-properties";

/** A page's title over its properties, as its page has them. */
function TitledProperties({ title, editable }: { title: string; editable: boolean }) {
  const [page] = useState(() => readNow({ id: null, path: "tasks/page", title }));
  const { data } = usePageProperties(storyWorkspace.nest.id, page.id, page.path);
  return (
    <div className="bg-canvas min-h-dvh p-5 sm:p-8">
      <PageTitle title={title} length={title.length} />
      {data ? (
        <PageProperties page={{ ...placeOf(page), title }} read={data} editable={editable} />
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
          "A page's properties, under its title: its Collection's in their order, then its own. A click on a value changes it in its place. Empty ones are left out, and Add property brings them back or makes a new one. A right-click or a long press on a property's name opens its menu.",
      },
      story: { inline: false, height: "36rem" },
    },
  },
  decorators: [withWorkspace],
  args: { title: "Renew passport", editable: true },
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

/** A property's menu. */
export const Menu: Story = {
  parameters: inTasks(task(PASSPORT)),
  play: async () => {
    const label = await screen.findByRole("button", { name: "Notes" });
    await userEvent.pointer({ keys: "[MouseRight]", target: label });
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

export const PhoneAdding: Story = {
  ...phone,
  parameters: inTasks([...task({ ...PASSPORT, Notes: EMPTY }), HIDDEN]),
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: "Add property" }));
    await waitFor(() => expect(screen.getByText("Existing properties")).toBeVisible());
  },
};

export const PhoneMenu: Story = {
  ...phone,
  parameters: inTasks(task(PASSPORT)),
  play: async () => {
    const label = await screen.findByRole("button", { name: "Notes" });
    await userEvent.pointer({ keys: "[MouseRight]", target: label });
    await waitFor(() =>
      expect(screen.getByText("Changes apply to all pages in “Tasks”.")).toBeVisible(),
    );
  },
};
