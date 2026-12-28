import type { FieldDefinition } from "@nido/core/fields-contract";
import { cn } from "@/lib/utils";

/** The colors a choice can have, by the name its Collection saves. */
const TINTS: ReadonlyMap<string, string> = new Map([
  ["gray", "bg-tint-gray text-tint-gray-foreground"],
  ["brown", "bg-tint-brown text-tint-brown-foreground"],
  ["orange", "bg-tint-orange text-tint-orange-foreground"],
  ["yellow", "bg-tint-yellow text-tint-yellow-foreground"],
  ["green", "bg-tint-green text-tint-green-foreground"],
  ["blue", "bg-tint-blue text-tint-blue-foreground"],
  ["purple", "bg-tint-purple text-tint-purple-foreground"],
  ["pink", "bg-tint-pink text-tint-pink-foreground"],
  ["red", "bg-tint-red text-tint-red-foreground"],
]);
const GRAY = "bg-tint-gray text-tint-gray-foreground";

/**
 * A choice in its color, gray when it has none. A status has a dot before its name. A choice its
 * property doesn't list, as one written in another app, is outlined.
 */
export function ChoiceChip({
  name,
  definition,
}: {
  name: string;
  definition: FieldDefinition | null;
}) {
  const choice = definition?.choices.find((known) => known.name === name);
  return (
    <span
      className={cn(
        "text-ui-sm inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-px leading-5",
        choice === undefined
          ? "text-foreground ring-border ring-1 ring-inset"
          : (TINTS.get(choice.color ?? "gray") ?? GRAY),
      )}
    >
      {definition?.type === "status" ? (
        <span aria-hidden="true" className="size-[7px] rounded-full bg-current" />
      ) : null}
      {name}
    </span>
  );
}
