import type { FieldDefinition } from "@nido/core/fields-contract";
import { UiIcon } from "@nido/ui";
import { cn } from "@/lib/utils";
import { choiceTint } from "./choice-colors";

/**
 * A choice in its color, gray when it has none. A status has a dot before its name. A choice its
 * property doesn't list, as one written in another app, is outlined; `asNew` shows it as it will be
 * once added. With `onRemove`, it ends in a × that takes it out.
 */
export function ChoiceChip({
  name,
  definition,
  asNew = false,
  onRemove,
}: {
  name: string;
  definition: Pick<FieldDefinition, "type" | "choices"> | null;
  asNew?: boolean;
  onRemove?(): void;
}) {
  const choice = definition?.choices.find((known) => known.name === name);
  return (
    <span
      className={cn(
        "text-ui-sm rounded-chip inline-flex max-w-full min-w-0 shrink-0 items-center gap-1.5 px-2 py-px leading-5",
        choice === undefined && !asNew
          ? "text-foreground ring-border ring-(length:--control-border-width) ring-inset"
          : choiceTint(choice?.color ?? null),
      )}
    >
      {definition?.type === "status" ? (
        <span aria-hidden="true" className="size-[7px] shrink-0 rounded-full bg-current" />
      ) : null}
      <span className="truncate">{name}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={`Deselect ${name}`}
          className="focus-visible:ring-ring rounded-icon-button-sm -mr-1 flex p-0.5 outline-none focus-visible:ring-(length:--focus-ring-width)"
          onClick={onRemove}
        >
          <UiIcon icon="ui.action.close" size={12} keepSize />
        </button>
      ) : null}
    </span>
  );
}
