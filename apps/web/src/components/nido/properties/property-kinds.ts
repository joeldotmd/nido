import type { FieldType } from "@nido/core/fields-contract";
import type { IconRoleId } from "@nido/core/icon-roles";

/** Each kind of property: its name and its icon, and what a value that doesn't fit it is marked. */
export const PROPERTY_KINDS: Record<
  FieldType,
  { label: string; icon: IconRoleId; misfit: string }
> = {
  text: { label: "Text", icon: "ui.property.text", misfit: "Not text" },
  number: { label: "Number", icon: "ui.property.number", misfit: "Not a number" },
  checkbox: { label: "Checkbox", icon: "ui.property.checkbox", misfit: "Expected true or false" },
  date: { label: "Date", icon: "ui.property.date", misfit: "Not a date" },
  "date-time": {
    label: "Date and time",
    icon: "ui.property.date-time",
    misfit: "Not a date and time",
  },
  "date-range": { label: "Date range", icon: "ui.property.date-range", misfit: "Not a date range" },
  "single-choice": {
    label: "One choice",
    icon: "ui.property.single-choice",
    misfit: "Select one choice",
  },
  "multi-choice": {
    label: "Several choices",
    icon: "ui.property.multi-choice",
    misfit: "Not a list of choices",
  },
  status: { label: "Status", icon: "ui.property.status", misfit: "Not a status" },
  url: { label: "Link", icon: "ui.property.url", misfit: "Not a link" },
  email: { label: "Email", icon: "ui.property.email", misfit: "Not an email address" },
  phone: { label: "Phone", icon: "ui.property.phone", misfit: "Not a phone number" },
};

/** The kinds a new property can have, in the order they're offered. */
export const OFFERED_KINDS: readonly FieldType[] = [
  "text",
  "number",
  "checkbox",
  "date",
  "single-choice",
  "multi-choice",
  "status",
  "url",
];
