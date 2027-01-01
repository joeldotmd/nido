import { Tooltip, TooltipContent, TooltipTrigger } from "@nido/ui";
import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { MessageLines } from "../MessageLines";

/**
 * Stands for a value too large to show. Hovering, keyboard focus or a tap says it can't be edited,
 * under the property's `name` if given.
 */
export function UnavailableValue({
  name,
  className,
  before,
}: {
  name?: string;
  className: string;
  /** Shown before the text, such as the property's icon. */
  before?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // A touch screen reports that the pointer left right after a tap. Once pressed, it stays open
  // until a press elsewhere, Escape or a scroll.
  const pressed = useRef(false);
  const detail = "This value is too large to edit in the app.";
  return (
    <Tooltip
      open={open}
      onOpenChange={(next, reason) => {
        if (!next && pressed.current && reason === "trigger-hover") return;
        if (!next) pressed.current = false;
        setOpen(next);
      }}
    >
      <TooltipTrigger asChild closeOnClick={false}>
        <button
          type="button"
          className={cn(
            "text-muted-foreground focus-visible:ring-ring cursor-default text-left outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset",
            className,
          )}
          onClick={() => {
            pressed.current = true;
            setOpen(true);
          }}
        >
          {before}
          Value unavailable.
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        <div>
          <MessageLines message={name === undefined ? detail : `${name}\n${detail}`} />
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
