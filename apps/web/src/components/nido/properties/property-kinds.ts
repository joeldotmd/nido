import type { FieldType } from "@nido/core/fields-contract";
import type { IconRoleId } from "@nido/core/icon-roles";

/**
 * Each kind of property: its name, its icon, and what's said beside a value that doesn't fit it.
 */
export const PROPERTY_KINDS: Record<
  FieldType,
  { label: string; icon: IconRoleId; misfit: string }
> = {
  text: {
    label: "Text",
    icon: "ui.property.text",
    misfit: "Invalid text value",
  },
  number: {
    label: "Number",
    icon: "ui.property.number",
    misfit: "Invalid number",
  },
  checkbox: {
    label: "Checkbox",
    icon: "ui.property.checkbox",
    misfit: "Invalid checkbox value",
  },
  date: {
    label: "Date",
    icon: "ui.property.date",
    misfit: "Invalid date",
  },
  "date-time": {
    label: "Date and time",
    icon: "ui.property.date-time",
    misfit: "Invalid date or time",
  },
  "date-range": {
    label: "Date range",
    icon: "ui.property.date-range",
    misfit: "Invalid date range",
  },
  "single-choice": {
    label: "One choice",
    icon: "ui.property.single-choice",
    misfit: "Invalid choice",
  },
  "multi-choice": {
    label: "Several choices",
    icon: "ui.property.multi-choice",
    misfit: "Invalid choice",
  },
  status: {
    label: "Status",
    icon: "ui.property.status",
    misfit: "Invalid choice",
  },
  url: {
    label: "Link",
    icon: "ui.property.url",
    misfit: "Invalid link",
  },
  email: {
    label: "Email",
    icon: "ui.property.email",
    misfit: "Invalid email address",
  },
  phone: {
    label: "Phone",
    icon: "ui.property.phone",
    misfit: "Invalid phone number",
  },
};

/** How to correct what's typed, under its field. Any text fits the other kinds. */
export const HINTS = {
  number: "Enter a number like 1200",
  checkbox: "Enter true or false",
  date: "Enter a date like Jan 15, 2027",
  url: "Enter a link like https://example.com",
  email: "Enter an email like a@b.com",
  phone: "Enter a number like +1 555 0100",
} as const satisfies Partial<Record<FieldType, string>>;
export const TIME_HINT = "Enter a time like 2:30 PM";

const BY_TYPE: Partial<Record<FieldType, string>> = {
  ...HINTS,
  "date-time": HINTS.date,
  "date-range": HINTS.date,
};
/** The hint for a value that doesn't fit `type`, if it has one. */
export const hintFor = (type: FieldType | null): string | null =>
  (type !== null && BY_TYPE[type]) || null;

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
