import type { FieldType, FieldValue, FrontmatterValue } from "@nido/core/fields-contract";
import { schemeLinkTarget } from "@nido/core/markdown-reader";
import { localDay } from "@/api/collection-queries";
import { isDateType, momentLike, readDates } from "../properties/date-fields";
import { hintFor, HINTS } from "../properties/property-kinds";
import { typedDay, typedMoment } from "../properties/typed-day";
import { isDate } from "./field-text";

// Check typed values against the same rules as Core before sending them.

type ReadText = { value: FrontmatterValue | null } | { problem: string };

/**
 * Return the value to save, null to clear it, or a validation error. `saved` is the value when
 * editing began.
 */
export function readFieldText(
  type: FieldType | null,
  typed: string,
  saved: FieldValue = { kind: "empty" },
): ReadText {
  const text = typed.trim();
  if (text === "") return { value: null };
  if (type === null) return readUntyped(text, saved);
  if (isDateType(type)) return readDates(type, [text, ""], saved);
  const value = readAs(type, text);
  return value === null ? { problem: hintFor(type) ?? "" } : { value };
}

/** Return null if the text doesn't fit the field type. */
function readAs(type: FieldType, text: string): FrontmatterValue | null {
  switch (type) {
    case "number":
      return readNumber(text);
    case "url":
      return URL.canParse(text) && schemeLinkTarget(text)?.kind === "external" ? text : null;
    case "email":
      return isEmail(text) ? text : null;
    case "phone":
      return isPhone(text) ? text : null;
    default:
      return text;
  }
}

function readUntyped(text: string, saved: FieldValue): ReadText {
  if (saved.kind !== "written") return { value: text };
  const { written } = saved;
  switch (typeof written) {
    case "number": {
      const value = readNumber(text);
      return value === null ? { problem: HINTS.number } : { value };
    }
    case "boolean": {
      const word = text.toLowerCase();
      return word === "true" || word === "false"
        ? { value: word === "true" }
        : { problem: HINTS.checkbox };
    }
    case "object":
      return readList(text);
    default: {
      if (!isDate(String(written))) return { value: text };
      const today = localDay(new Date());
      const moment = typedMoment(text, today);
      const date = typedDay(text, today) ?? (moment && momentLike(String(written), moment));
      // Keep dates unquoted in the file.
      if (date !== null) return { value: { date } };
      // Flag invalid date-shaped input. Allow other text.
      return /^\d{4}-\d{2}-\d{2}/u.test(text) ? { problem: HINTS.date } : { value: text };
    }
  }
}

const readNumber = (text: string): number | null =>
  /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/iu.test(text) && Number.isFinite(Number(text))
    ? Number(text)
    : null;

/** Match Core's email check. */
const isEmail = (text: string) =>
  text.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@.][^\s@]*$/u.test(text);

/** Match Core's phone number check. */
const isPhone = (text: string) =>
  text.length <= 64 && /^\+?[\d ().-]*\d[\d ().-]*(?:(?:x|ext\.?) *\d+)?$/iu.test(text);

const isList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((each) => typeof each === "string");

function readList(text: string): ReadText {
  try {
    const value: unknown = JSON.parse(text);
    if (isList(value)) return { value };
  } catch {
    // Use the same message for invalid JSON and lists containing non-text values.
  }
  return { problem: 'Enter a list like `["forms", "urgent"]`' };
}
