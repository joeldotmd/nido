import type { ViewItem } from "@/api/collection-queries";
import type {
  CollectionItem,
  CollectionViewRun,
  FieldDefinition,
  FieldValue,
} from "@nido/core/fields-contract";

// A Collection of tasks for stories: its fields, values, items, and an answer that shows them.

export const choice = (
  name: string,
  color: string | null,
  group: "to-do" | "in-progress" | "done" | null = null,
) => ({
  name,
  color,
  group,
});
export const FIELDS: FieldDefinition[] = [
  {
    name: "Status",
    type: "status",
    choices: [
      choice("To do", null, "to-do"),
      choice("In progress", "blue", "in-progress"),
      choice("Done", "green", "done"),
    ],
    show: null,
  },
  {
    name: "Area",
    type: "single-choice",
    choices: [
      choice("Home", "orange"),
      choice("Admin", "purple"),
      choice("Health", "pink"),
      choice("Personal", "yellow"),
    ],
    show: null,
  },
  {
    name: "Tags",
    type: "multi-choice",
    choices: [
      choice("errands", "brown"),
      choice("forms", "blue"),
      choice("urgent", "red"),
      choice("calls", "green"),
    ],
    show: null,
  },
  { name: "Due", type: "date", choices: [], show: null },
  { name: "Notes", type: "text", choices: [], show: null },
];

export const one = (name: string): FieldValue => ({ kind: "choice", choice: name });
export const several = (...choices: string[]): FieldValue => ({ kind: "choices", choices });
export const date = (day: string): FieldValue => ({ kind: "date", date: day });
export const text = (words: string): FieldValue => ({ kind: "text", text: words });

export function item(
  title: string,
  values: Record<string, FieldValue>,
  fields: FieldDefinition[] = FIELDS,
): CollectionItem & { cut: boolean } {
  const name = title.toLowerCase().replaceAll(" ", "-");
  return {
    path: `tasks/${name}`,
    title,
    name,
    id: null,
    representation: "page-container",
    fields: fields.map((definition) => ({
      name: definition.name,
      definition,
      value: values[definition.name] ?? { kind: "empty" },
    })),
    issues: [],
    cut: false,
  };
}

export function runOf(items: ViewItem[], fields: FieldDefinition[] = FIELDS): CollectionViewRun {
  const view: CollectionViewRun["view"] = {
    name: "All tasks",
    layout: "table",
    filter: null,
    sort: [],
    group: null,
    show: fields.map(({ name }) => name),
  };
  return {
    collection: { fields, views: [view], issues: [] },
    views: [view],
    view,
    run: { items, group: null, needsGroupField: false, dates: null, needsDateField: false },
    issues: [],
  };
}

export const TASKS = [
  item("Book the movers", {
    Status: one("In progress"),
    Area: one("Home"),
    Tags: several("errands"),
    Due: date("2027-01-09"),
    Notes: text("Ask for a Saturday"),
  }),
  item("Renew passport", {
    Status: one("To do"),
    Area: one("Admin"),
    Tags: several("forms", "urgent"),
    Due: date("2027-01-06"),
    Notes: text("Photo booth first"),
  }),
  item("Plan the garden", { Status: one("Done"), Area: one("Home"), Due: date("2026-12-20") }),
  item("Call the dentist", {
    Status: one("To do"),
    Area: one("Health"),
    Tags: several("calls"),
    Due: date("2027-01-08"),
  }),
  item("Pick the next book", {
    Status: one("In progress"),
    Area: one("Personal"),
    Notes: text("Three on the shortlist"),
  }),
];
