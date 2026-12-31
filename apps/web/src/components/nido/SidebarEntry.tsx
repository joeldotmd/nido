import {
  useRef,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
  type RefCallback,
} from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger, UiIcon } from "@nido/ui";
import { cn } from "@/lib/utils";

export type SidebarEntryProps = Omit<ComponentProps<"button">, "children" | "ref"> & {
  label: ReactNode;
  icon?: ReactNode;
  active?: boolean;
  /** Tree rows (the Explorer): indented by depth, with a spacer for leaves. */
  depth?: number;
  /**
   * A navigation entry without an arrow keeps the arrow's space, so its label lines up with
   * expandable siblings. Tree rows always keep it.
   */
  arrowSpace?: boolean;
  /**
   * Navigation entries: an icon in the arrow's place. With `expand`, it turns into the arrow while
   * the row is hovered or the arrow has keyboard focus.
   */
  leadingIcon?: ReactNode;
  /**
   * An expandable entry: its arrow is the Collapsible trigger, and `children` show when open.
   * Without it, `children` always follow the row.
   */
  expand?: { open: boolean; onOpenChange(open: boolean): void; label: string };
  /** A smaller row, such as a section under a Settings category. */
  size?: "default" | "sm";
  rowClassName?: string;
  /** Shown with the icon in place of the main button, which is hidden meanwhile: Rename's field. */
  field?: ReactNode;
  /** Also given the main button. */
  buttonRef?: RefCallback<HTMLButtonElement>;
  /** At the row's end, inside the main button, after the label: a chat's time. */
  end?: ReactNode;
  /**
   * After the main button, at the row's end: buttons of their own, such as an item row's "⋯" and
   * "+" (`RowButtons`). Hidden while `field` shows.
   */
  action?: ReactNode;
  children?: ReactNode;
};

/**
 * One entry in a sidebar, after shadcn's File Tree pattern: a row with a main button and, when the
 * entry expands, an arrow that is a Collapsible trigger with `aria-expanded`. The arrow always comes
 * first. Hover, selection and the keyboard focus ring (`nido-focus-row`) cover the whole row as one
 * element. The whole row is one pointer target: a click on its padding or leading icon acts as the
 * main button, and the pointer cursor covers it. Middle and right clicks on the row reach the main
 * button too, as do right-clicks on the arrow and on `action`. Explorer rows set `depth`;
 * navigation entries (workspace Projects and Settings, Settings categories and sections) leave it
 * unset. Extra button props go to the main button.
 */
export function SidebarEntry({
  label,
  icon,
  active = false,
  depth,
  arrowSpace = false,
  leadingIcon,
  expand,
  size = "default",
  rowClassName,
  field,
  buttonRef,
  end,
  action,
  className,
  children,
  ...buttonProps
}: SidebarEntryProps) {
  const tree = depth !== undefined;
  const mainButton = useRef<HTMLButtonElement>(null);
  const chevron = expand && (
    <UiIcon
      icon={expand.open ? "ui.tree.expanded" : "ui.tree.collapsed"}
      size={tree ? "tree-arrow" : 16}
    />
  );
  const arrow = expand && (
    <CollapsibleTrigger
      data-entry-arrow=""
      aria-label={expand.label}
      className={
        tree
          ? "grid size-(--tree-arrow-box) shrink-0 place-items-center outline-none"
          : "group/arrow inline-flex size-(--nav-icon-box) shrink-0 items-center justify-center outline-none"
      }
    >
      {leadingIcon ? (
        <>
          <span className="inline-flex group-hover/entry:hidden group-focus-visible/arrow:hidden">
            {leadingIcon}
          </span>
          <span className="hidden group-hover/entry:inline-flex group-focus-visible/arrow:inline-flex">
            {chevron}
          </span>
        </>
      ) : (
        chevron
      )}
    </CollapsibleTrigger>
  );
  // A click, middle-click or right-click on the row's padding or leading icon goes to the main
  // button as the same event, keys and position included, so Ctrl+click selects the item there too.
  const forward = (event: MouseEvent<HTMLDivElement>) => {
    // The field's clicks are its own, such as placing the caret or the browser's menu.
    if (event.target instanceof Element && event.target.closest("[data-rename-field]")) return;
    const control = event.target instanceof Element ? event.target.closest("button") : null;
    // During Rename, forwarding a click on the padding to the hidden button would open the item.
    if (field && !control) return;
    // A right-click on the arrow or the action is about the entry too; their other clicks are
    // their own.
    const own = control === mainButton.current || event.type !== "contextmenu";
    if (control && event.currentTarget.contains(control) && own) return;
    const { button, ctrlKey, metaKey, shiftKey, altKey, clientX, clientY } = event;
    const init = { bubbles: true, cancelable: true, button, ctrlKey, metaKey, shiftKey, altKey };
    const copy = new window.MouseEvent(event.type, { ...init, clientX, clientY });
    if (mainButton.current && !mainButton.current.dispatchEvent(copy)) event.preventDefault();
    // The copy bubbles past the row on its own, so the original stops here.
    event.stopPropagation();
  };
  const height = size === "sm" ? "min-h-(--nav-row-height-sm)" : "min-h-(--nav-row-height)";
  const content = tree
    ? cn(
        "flex min-w-0 flex-1 items-center gap-(--tree-row-gap) text-left",
        // Reduce the vertical padding as needed so a larger file icon doesn’t make the row taller.
        size === "sm"
          ? "py-[min(var(--tree-row-padding-y),calc((var(--nav-row-height-sm)-var(--file-icon-size))/2))]"
          : "py-[min(var(--tree-row-padding-y),calc((var(--nav-row-height)-var(--file-icon-size))/2))]",
      )
    : cn(
        "flex min-w-0 flex-1 items-center gap-(--nav-row-gap) px-(--nav-row-padding-x) text-left font-medium",
        height,
      );
  const row = (
    // Pointer users get the whole row; keyboard users reach the same action through the button.
    <div
      // The style test measures it against shadcn's sidebar row (`followedParts` in @nido/ui).
      data-nido-part="sidebar-row"
      data-size={size}
      data-clickable={!buttonProps.disabled}
      onClick={forward}
      onAuxClick={forward}
      onContextMenu={forward}
      onMouseDown={(event) => {
        // A middle press goes to the main button too, which decides about autoscroll.
        if (event.button === 1) forward(event);
      }}
      className={cn(
        "group/entry nido-motion-fast rounded-navigation text-navigation flex items-center transition-colors",
        height,
        // During rename, the whole row shows field focus.
        field ? "nido-rename-row" : "nido-focus-row",
        tree && "nido-ui-navigation group pr-(--tree-row-padding-end)",
        !field && (active ? "bg-selection text-selection-foreground" : "hover:bg-sidebar-accent"),
        rowClassName,
      )}
      style={
        tree
          ? { paddingLeft: `calc(var(--tree-row-padding-start) + var(--tree-indent) * ${depth})` }
          : undefined
      }
    >
      {arrow ||
        (leadingIcon && (
          <span
            className="inline-flex size-(--nav-icon-box) shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            {leadingIcon}
          </span>
        )) ||
        ((tree || arrowSpace) && (
          <span
            className={cn("shrink-0", tree ? "size-(--tree-arrow-box)" : "size-(--nav-icon-box)")}
            aria-hidden="true"
          />
        ))}
      <button
        type="button"
        // Mark the main button so pressing the row’s other buttons won’t start a drag.
        data-entry-main=""
        className={cn(content, className)}
        {...buttonProps}
        hidden={field ? true : buttonProps.hidden}
        // Last: a trigger wrapping the entry (asChild) passes an empty `ref`, which would replace it.
        ref={(button) => {
          mainButton.current = button;
          buttonRef?.(button);
        }}
      >
        {icon}
        <span className={tree ? "truncate" : undefined}>{label}</span>
        {end ? <span className="ml-auto shrink-0 pl-2">{end}</span> : null}
      </button>
      {field ? (
        <div className={content}>
          {icon}
          {field}
        </div>
      ) : (
        action
      )}
    </div>
  );
  // A tree row keeps the Collapsible even without an arrow, so the row isn't replaced, and its
  // button doesn't lose focus, when the arrow goes away, such as a folder found to have no folders.
  if (!expand && tree) {
    return (
      <Collapsible open={false}>
        {row}
        {children}
      </Collapsible>
    );
  }
  if (!expand) {
    return children ? (
      <>
        {row}
        {children}
      </>
    ) : (
      row
    );
  }
  return (
    <Collapsible open={expand.open} onOpenChange={expand.onOpenChange}>
      {row}
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}
