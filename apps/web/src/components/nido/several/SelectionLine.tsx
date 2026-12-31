import { Button, UiIcon } from "@nido/ui";
import { cn } from "@/lib/utils";
import type { ItemSelection } from "./item-selection";
import { CLEAR_SELECTION, selectedText } from "./several-sentences";

/**
 * Says how many items are selected above a sidebar list, with a button to clear them. With `hidden`,
 * as in Contents, only screen readers get the count. The status stays on the page while it’s empty
 * so screen readers announce the first selected item.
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
          ? "text-ui-sm mx-1.5 mb-1 flex min-h-7 shrink-0 items-center justify-between pr-1 pl-2.5"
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
