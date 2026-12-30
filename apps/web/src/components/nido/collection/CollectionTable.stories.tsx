import type { FieldDefinition } from "@nido/core/fields-contract";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { readNow } from "@/test/move-labels";
import {
  choice,
  date,
  item,
  one,
  runOf,
  several,
  TASKS,
  text,
} from "../../../../.storybook/demo-collection";
import { withWorkspace } from "../../../../.storybook/story-router";
import { StoryScroll } from "../../../../.storybook/story-scroll";
import { CollectionTable } from "./CollectionTable";

const meta = {
  title: "Nido/CollectionTable",
  tags: ["autodocs"],
  component: CollectionTable,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A Collection's view as a table: a row for each item, with its title and the properties the view shows. A click on a title, a text, a number, a date or a link changes it in its cell: Enter saves, Escape keeps the old one. With the pointer or focus in a row, Open goes to the item's page; on a phone or a touch screen, the title itself does. New adds a page. Choices show in their colors.",
      },
      story: { inline: false, height: "24rem" },
    },
  },
  decorators: [withWorkspace],
  args: { id: null, path: "tasks", run: runOf(TASKS), scrollRef: { current: null } },
  render: (args) => (
    <StoryScroll>
      {(scrollRef) => (
        <div className="p-8">
          <CollectionTable {...args} run={readNow(args.run)} scrollRef={scrollRef} />
        </div>
      )}
    </StoryScroll>
  ),
} satisfies Meta<typeof CollectionTable>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const headers = await canvas.findAllByRole("columnheader");
    await expect(headers.map((header) => header.textContent)).toEqual([
      "Title",
      "Status",
      "Area",
      "Tags",
      "Due",
      "Notes",
    ]);
    await expect(canvas.getByRole("button", { name: "Due: Jan 9, 2027" })).toBeVisible();
  },
};

/** With the pointer on a row, Open shows at the end of its title. */
export const PointerOnARow: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const open = await canvas.findByRole("link", { name: "Open Book the movers" });
    await expect(getComputedStyle(open).opacity).toBe("0");
    // Focus in the row shows it too.
    canvas.getByRole("button", { name: "Title: Book the movers" }).focus();
    await waitFor(() => expect(getComputedStyle(open).opacity).toBe("1"));
  },
};

/** A title being changed. */
export const EditingATitle: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Title: Book the movers" }));
    await expect(canvas.getByRole("textbox", { name: "Title" })).toHaveFocus();
  },
};

/** A text cell being changed. */
export const EditingAValue: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cells = await canvas.findAllByRole("button", { name: "Notes: Empty" });
    await userEvent.click(cells[0] ?? canvasElement);
    await userEvent.type(canvas.getByRole("textbox", { name: "Notes" }), "Roses along the fence");
  },
};

/** After New: an empty row, its title ready to type. */
export const AddingAnItem: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "New" }));
    await userEvent.type(canvas.getByRole("textbox", { name: "Title" }), "Buy boxes");
  },
};

/** No items: the view's properties as columns, and New. */
export const Empty: Story = {
  args: { run: runOf([]) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText("No items in this view")).toBeVisible();
  },
};

const KINDS: FieldDefinition[] = [
  { name: "Budget", type: "number", choices: [], show: null },
  { name: "Booked", type: "checkbox", choices: [], show: null },
  { name: "Rooms", type: "url", choices: [], show: null },
  { name: "Leave", type: "date-time", choices: [], show: null },
  { name: "Stay", type: "date-range", choices: [], show: null },
  { name: "Email", type: "email", choices: [], show: null },
  { name: "Phone", type: "phone", choices: [], show: null },
  { name: "Mood", type: "single-choice", choices: [choice("Calm", null)], show: null },
];

/** The other kinds, a choice its property doesn't list, and a value that doesn't fit its kind. */
export const OtherKinds: Story = {
  args: {
    run: runOf(
      [
        item(
          "Trip to Lisbon",
          {
            Budget: { kind: "number", number: 1200 },
            Booked: { kind: "checkbox", checked: true },
            Rooms: { kind: "url", url: "https://example.com/rooms" },
            Leave: { kind: "date-time", dateTime: "2027-03-12T09:30" },
            Stay: { kind: "date-range", start: "2027-03-12", end: "2027-03-16" },
            Email: { kind: "email", email: "rooms@example.com" },
            Phone: { kind: "phone", phone: "+1 555 0100" },
            Mood: one("Calm"),
          },
          KINDS,
        ),
        item(
          "Trip to Porto",
          { Budget: { kind: "written", written: "about 900" }, Mood: one("Restless") },
          KINDS,
        ),
      ],
      KINDS,
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const boxes = await canvas.findAllByRole("checkbox", { name: "Booked" });
    await expect(boxes[0]).toBeChecked();
    await expect(canvas.getByRole("button", { name: "Budget: about 900" })).toBeVisible();
  },
};

/** More choices than fit are cut off at the cell's edge. */
export const ManyChoices: Story = {
  args: {
    run: runOf([
      item("Book the movers", {
        Status: one("In progress"),
        Tags: several(
          "errands",
          "forms",
          "urgent",
          "calls",
          ...["boxes", "van", "keys", "address", "insurance", "neighbors"],
        ),
        Due: date("2027-01-09"),
        Notes: text("Ask for a Saturday"),
      }),
      ...TASKS.slice(1),
    ]),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const due = (await canvas.findByRole("button", { name: "Due: Jan 9, 2027" })).closest("td");
    const box = due?.getBoundingClientRect() ?? new DOMRect();
    const there = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    await expect(due).toContainElement(there instanceof HTMLElement ? there : null);
    const tags = canvas.getByText("neighbors").closest("td");
    await expect(tags?.scrollWidth).toBe(tags?.clientWidth);
  },
};

/** Check that the full message fits in cells whose values the API omitted. */
export const TooLarge: Story = {
  args: {
    run: runOf([
      {
        ...item("Book the movers", {
          Status: one("In progress"),
          Tags: { kind: "written", written: null },
          Notes: { kind: "written", written: null },
        }),
        cut: true,
      },
      ...TASKS.slice(1, 3),
    ]),
  },
  play: async ({ canvasElement }) => {
    const said = await within(canvasElement).findAllByText(
      "This value can't be shown or edited here.",
    );
    await expect(said).toHaveLength(2);
    // The whole line fits its cell.
    for (const line of said) await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
  },
};

/** Thousands of items: only the rows in view and a few either side are drawn. */
export const ManyItems: Story = {
  args: {
    run: runOf(
      Array.from({ length: 3000 }, (_, at) => item(`Task ${at + 1}`, { Status: one("To do") })),
    ),
  },
  play: async ({ canvasElement }) => {
    const titles = await within(canvasElement).findAllByRole("button", { name: /^Title: Task/u });
    await expect(titles.length).toBeLessThan(100);
  },
};
