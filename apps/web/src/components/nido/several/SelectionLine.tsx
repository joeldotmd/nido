import { Button, UiIcon } from "@nido/ui";
import { cn } from "@/lib/utils";
import type { ItemSelection } from "./item-selection";
import { CLEAR_SELECTION, selectedText } from "./several-sentences";

/**
 * Show the count and Clear selection above the sidebar list. In Contents, only screen readers get
 * the count. Keep the empty status in the DOM so the first selection is announced.
 */
export function SelectionLine({
  selection,
  hidden = false,
}: {
  selection: ItemSelection | null;
  hidden?: boolean;
}) {
  if (!selection) return null;
  const count = selection.items.length;
  const shown = count > 0 && !hidden;
  return (
    <div
      className={cn(
        shown
          ? "text-navigation mx-1.5 mb-1 flex min-h-7 shrink-0 items-center justify-between pr-1 pl-2.5"
          : "sr-only",
      )}
    >
      <span role="status" className="font-semibold">
        {count > 0 ? selectedText(count) : ""}
      </span>
      {shown ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={CLEAR_SELECTION}
          onClick={() => {
            const [first] = selection.items;
            selection.clear();
            // The button goes away, so give focus to the first item that was selected.
            if (first) {
              document
                .querySelector<HTMLElement>(`nav [data-keys-path="${CSS.escape(first.path)}"]`)
                ?.focus();
            }
          }}
        >
          <UiIcon icon="ui.action.close" />
        </Button>
      ) : null}
    </div>
  );
}
