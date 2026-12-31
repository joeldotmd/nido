import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@nido/ui";
import { useState, type ReactNode, type RefObject } from "react";
import { ignoreHeldEnter } from "../collection/held-enter";
import { useMediaQuery } from "../use-media-query";
import { MenuSections, type MenuSection } from "./menu-sections";
import { MenuPanel } from "./MenuPanel";

const PHONE = "(max-width: 639px)";
const PARTS = {
  Item: DropdownMenuItem,
  Label: DropdownMenuLabel,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
};

/** A button and the menu it opens, a panel on a phone. `leavesFocus` is on when a pick moves it. */
export function PropertyMenu({
  label,
  title = label,
  sections,
  button,
  align = "start",
  className,
  menuClassName,
  leavesFocus,
  children,
}: {
  /** The button's name. */
  label: string;
  /** The panel's title. */
  title?: string;
  sections: MenuSection[];
  button: RefObject<HTMLButtonElement | null>;
  align?: "start" | "end";
  className: string;
  menuClassName: string;
  leavesFocus?: RefObject<boolean>;
  /** What the button shows. */
  children: ReactNode;
}) {
  const phone = useMediaQuery(PHONE);
  const [panel, setPanel] = useState(false);
  if (phone) {
    return (
      <>
        <button
          ref={button}
          type="button"
          aria-label={label}
          aria-haspopup="dialog"
          className={className}
          data-popup-open={panel ? "" : undefined}
          onKeyDown={ignoreHeldEnter}
          onClick={() => setPanel(true)}
        >
          {children}
        </button>
        {panel ? (
          <MenuPanel
            title={title}
            // The panel's title says it already.
            sections={sections.map((section) =>
              section.heading === title ? { ...section, heading: undefined } : section,
            )}
            returnFocus={button}
            onClose={() => setPanel(false)}
          />
        ) : null}
      </>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          ref={button}
          type="button"
          aria-label={label}
          className={className}
          onKeyDown={ignoreHeldEnter}
        >
          {children}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className={menuClassName}
        onCloseAutoFocus={(event) => {
          if (!leavesFocus) return;
          if (leavesFocus.current) event.preventDefault();
          leavesFocus.current = false;
        }}
      >
        <MenuSections sections={sections} parts={PARTS} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
