import type { FieldType, FieldValue, PageField } from "@nido/core/fields-contract";
import type { HTMLAttributes } from "react";
import { canBeEdited, fieldText } from "../collection/field-text";
import { PROPERTY_KINDS } from "./property-kinds";

// How a property's value is shown and typed below a page's title, whatever its layout.

export const isChoice = (type: FieldType | null) =>
  type === "status" || type === "single-choice" || type === "multi-choice";

/** What's said beside a value that doesn't fit its property, or null. */
export const misfit = ({ definition, value }: PageField): string | null =>
  definition && value.kind === "written" ? PROPERTY_KINDS[definition.type].misfit : null;

/** A list or a map that a change here would lose part of. Text can't stand for one with no kind. */
export const isNested = ({ definition, value }: PageField) =>
  definition === null
    ? value.kind === "written" && typeof value.written === "object" && value.written !== null
    : !canBeEdited(definition.type, value);

export const shownText = (value: FieldValue) =>
  value.kind === "written" &&
  Array.isArray(value.written) &&
  value.written.every((part) => typeof part !== "object")
    ? value.written.join(", ")
    : fieldText(value);

/** A web address as it's shown: without `https://`, and the `/` it may end in. */
export const linkText = (url: string) => url.replace(/^https?:\/\//iu, "").replace(/\/$/u, "");

/** The on-screen keyboard for a kind that's typed. */
export const INPUT_MODES: Partial<Record<FieldType, HTMLAttributes<HTMLElement>["inputMode"]>> = {
  number: "decimal",
  url: "url",
  email: "email",
  phone: "tel",
};
