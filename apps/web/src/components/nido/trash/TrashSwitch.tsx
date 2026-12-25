import { TRASH_SHOW_LABELS, TRASH_SHOWS, type TrashShow } from "@nido/core/trash-shows";
import { Button } from "@nido/ui";
import { cn } from "@/lib/utils";

/**
 * The switch at the top of the Trash: All, Pages, Projects. Each choice is a button that's pressed
 * while its list is the one shown.
 */
export function TrashSwitch({
  value,
  onChange,
}: {
  value: TrashShow;
  onChange(show: TrashShow): void;
}) {
  return (
    <div
      role="group"
      aria-label="Filter trashed items"
      className="bg-muted rounded-control inline-flex items-center gap-0.5 p-0.5"
    >
      {TRASH_SHOWS.map((show) => {
        const selected = show === value;
        return (
          <Button
            key={show}
            variant="ghost"
            size="sm"
            aria-pressed={selected}
            onClick={() => onChange(show)}
            className={cn(
              "px-3",
              selected
                ? "bg-background text-foreground hover:bg-background shadow-(--choice-pressed-shadow)"
                : "text-muted-foreground hover:text-foreground hover:bg-transparent",
            )}
          >
            {TRASH_SHOW_LABELS[show]}
          </Button>
        );
      })}
    </div>
  );
}
