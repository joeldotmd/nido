/**
 * Give gray choices a thin border. A highlighted row in a translucent menu can match the choice's
 * background.
 */
const GRAY =
  "bg-tint-gray text-tint-gray-foreground ring-inset ring-current/40 in-data-highlighted:ring-(length:--control-border-width) group-hover/setting:ring-(length:--control-border-width) group-focus-visible/setting:ring-(length:--control-border-width)";

/** The colors a choice can have, by the name its property saves, in the order they're offered. */
export const CHOICE_COLORS: ReadonlyMap<string, { label: string; tint: string }> = new Map([
  ["gray", { label: "Gray", tint: GRAY }],
  ["brown", { label: "Brown", tint: "bg-tint-brown text-tint-brown-foreground" }],
  ["orange", { label: "Orange", tint: "bg-tint-orange text-tint-orange-foreground" }],
  ["yellow", { label: "Yellow", tint: "bg-tint-yellow text-tint-yellow-foreground" }],
  ["green", { label: "Green", tint: "bg-tint-green text-tint-green-foreground" }],
  ["blue", { label: "Blue", tint: "bg-tint-blue text-tint-blue-foreground" }],
  ["purple", { label: "Purple", tint: "bg-tint-purple text-tint-purple-foreground" }],
  ["pink", { label: "Pink", tint: "bg-tint-pink text-tint-pink-foreground" }],
  ["red", { label: "Red", tint: "bg-tint-red text-tint-red-foreground" }],
]);

/** The classes of a choice's color: gray for none, and for one Nido doesn't know. */
export const choiceTint = (color: string | null) =>
  CHOICE_COLORS.get(color ?? "gray")?.tint ?? GRAY;
