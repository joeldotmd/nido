import { Tooltip, TooltipContent, TooltipTrigger, UiIcon } from "@nido/ui";
import { ignoreHeldEnter } from "../collection/held-enter";
import { isMacPlatform } from "../use-show-hidden";
import { ADD_WIDTH, HANDLE_HEIGHT } from "./block-handle";

/** The "+" left of a block's handle. `onAdd` gets whether Alt was held, to add above the block. */
export function AddBlock({ onAdd }: { onAdd: (above: boolean) => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Add block"
          className="rounded-small text-muted-foreground hover:bg-accent hover:text-foreground flex items-center justify-center"
          style={{ width: ADD_WIDTH, height: HANDLE_HEIGHT }}
          // Keep the focus in the page.
          onMouseDown={(event) => event.preventDefault()}
          onKeyDown={ignoreHeldEnter}
          onClick={(event) => onAdd(event.altKey)}
        >
          <UiIcon icon="ui.action.add" size={16} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={7} className="text-center">
        <div>
          <p>Click to add below</p>
          <p>{isMacPlatform() ? "Option" : "Alt"}-click to add above</p>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
