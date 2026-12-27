import type { PageFieldsAt } from "@nido/core";
import { JsonBudget } from "./json-budget.js";

/** What `GET /v1/nests/:nestId/items/fields` answers. */
export type PageFieldsAnswer = PageFieldsAt & {
  /**
   * True if the API replaced a value or definition with null or omitted an issue.
   * A null in the file or a field with no definition doesn't set this flag.
   */
  cut: boolean;
};

/** Keep every field name and use any space left after the fields for issues. */
export function pageFieldsAnswer(read: PageFieldsAt): PageFieldsAnswer {
  const budget = new JsonBudget();
  const fields = read.fields.map(({ name, definition, value }) => ({
    name,
    definition: budget.fits(definition) ? definition : null,
    value: budget.fieldValue(value),
  }));
  const issues = read.issues.filter((issue) => budget.fits(issue));
  return { ...read, fields, issues, cut: budget.cut };
}
