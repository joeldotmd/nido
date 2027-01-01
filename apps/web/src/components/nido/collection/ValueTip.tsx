import { Tooltip, TooltipContent, TooltipTrigger } from "@nido/ui";
import { useState, type ReactElement } from "react";
import { MessageLines } from "../MessageLines";

/** `tip`, a line for each `\n`, in a tooltip on `children`, but not while the menu it opens is `open`. */
export function ValueTip({
  tip,
  open = false,
  children,
}: {
  tip: string | undefined;
  open?: boolean;
  children: ReactElement;
}) {
  const [shown, setShown] = useState(false);
  if (tip === undefined) return children;
  return (
    <Tooltip open={shown && !open} onOpenChange={setShown}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        <div>
          <MessageLines message={tip} />
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
