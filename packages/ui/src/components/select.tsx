"use client";

import { Select as SelectPrimitive } from "@base-ui/react/select";
import * as React from "react";

import { UiIcon } from "../icons/UiIcon";
import { cn } from "../cn";
import { useMenuSurface } from "./menu-surface";
import { asChildRender } from "./slot";

/**
 * The trigger shows the picked item's own content. To hand it over, every item is also rendered as
 * nothing next to the list, even while the list is closed.
 */
type SelectState = {
  value: string | undefined;
  labels: ReadonlyMap<string, React.ReactNode>;
  setLabel(value: string, label: React.ReactNode): void;
};

const SelectContext = React.createContext<SelectState | null>(null);

function useSelect() {
  const state = React.useContext(SelectContext);
  if (!state) throw new Error("Select parts must be inside a Select.");
  return state;
}

/** Whether the items here are the copies that only hand their content over. */
const OffPageContext = React.createContext(false);

type SelectProps = Omit<
  SelectPrimitive.Root.Props<string>,
  "value" | "defaultValue" | "onValueChange" | "onOpenChange" | "multiple" | "items"
> & {
  value?: string;
  defaultValue?: string;
  onValueChange?(value: string): void;
  onOpenChange?(open: boolean): void;
};

function Select({ value, defaultValue, onValueChange, onOpenChange, ...props }: SelectProps) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultValue);
  const [labels, setLabels] = React.useState<ReadonlyMap<string, React.ReactNode>>(new Map());
  const setLabel = React.useCallback((item: string, label: React.ReactNode) => {
    setLabels((all) => (all.get(item) === label ? all : new Map(all).set(item, label)));
  }, []);
  const current = value ?? uncontrolled;
  const state = React.useMemo(
    () => ({ value: current, labels, setLabel }),
    [current, labels, setLabel],
  );
  return (
    <SelectContext value={state}>
      <SelectPrimitive.Root<string>
        value={current ?? null}
        onValueChange={(next) => {
          // Picking the item already picked changes nothing, so it says nothing.
          if (next === null || next === current) return;
          if (value === undefined) setUncontrolled(next);
          onValueChange?.(next);
        }}
        onOpenChange={(open) => onOpenChange?.(open)}
        {...props}
      />
    </SelectContext>
  );
}

function SelectGroup({ children, className, ...props }: SelectPrimitive.Group.Props) {
  if (React.useContext(OffPageContext)) return <>{children}</>;
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      className={cn("scroll-my-(--menu-padding) p-(--menu-padding)", className)}
      {...props}
    >
      {children}
    </SelectPrimitive.Group>
  );
}

function SelectValue({
  children,
  placeholder,
  ...props
}: Omit<SelectPrimitive.Value.Props, "children" | "placeholder"> & {
  children?: React.ReactNode;
  placeholder?: React.ReactNode;
}) {
  const { value, labels } = useSelect();
  const picked = value === undefined ? undefined : labels.get(value);
  const shown = children ?? picked ?? (value === undefined || value === "" ? placeholder : null);
  return (
    <SelectPrimitive.Value data-slot="select-value" {...props}>
      {() => shown}
    </SelectPrimitive.Value>
  );
}

function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: SelectPrimitive.Trigger.Props & {
  size?: "sm" | "default";
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "nido-motion-fast text-control data-[placeholder]:text-muted-foreground [&_svg:not([class*='text-'])]:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive rounded-field disabled:bg-muted disabled:text-muted-foreground data-[size=sm]:rounded-field-sm flex w-fit items-center justify-between gap-(--select-gap) border-(length:--control-border-width) border-(--field-edge) bg-(--field-fill) py-(--select-padding-y) ps-(--select-padding-x) pe-(--select-padding-end) whitespace-nowrap shadow-(--field-shadow) transition-[color,box-shadow,background-color] outline-none [--ui-icon-size:var(--select-icon-size)] focus-visible:ring-(length:--focus-ring-width) disabled:cursor-not-allowed data-[size=default]:h-(--control-height) data-[size=sm]:h-(--control-height-sm) *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-(--select-gap) dark:bg-(--field-fill) [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-(--select-icon-size)",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon
        {...asChildRender(true, <UiIcon icon="ui.dropdown.indicator" className="opacity-50" />)}
      />
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  side = "bottom",
  sideOffset = 0,
  align = "center",
  alignOffset = 0,
  onKeyDown,
  ...props
}: SelectPrimitive.Popup.Props &
  Pick<SelectPrimitive.Positioner.Props, "side" | "sideOffset" | "align" | "alignOffset">) {
  const surface = useMenuSurface();
  return (
    <>
      <OffPageContext value>{children}</OffPageContext>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner
          side={side}
          sideOffset={sideOffset}
          align={align}
          alignOffset={alignOffset}
          alignItemWithTrigger={false}
          collisionPadding={10}
          positionMethod="fixed"
          className="z-50 min-w-max"
        >
          <SelectPrimitive.Popup
            {...surface}
            data-slot="select-content"
            className={cn(
              "nido-motion-fast data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 rounded-menu relative z-50 flex max-h-(--available-height) min-w-(--select-min-width) origin-(--transform-origin) flex-col overflow-x-hidden overflow-y-auto border-(length:--menu-border-width) border-(--menu-edge) shadow-(--menu-shadow) outline-none data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
              surface.className,
              className,
            )}
            onKeyDown={(event) => {
              // Tab stays in the open list, as before: a pick, Escape or a click outside closes it.
              if (event.key === "Tab") {
                event.preventDefault();
                event.preventBaseUIHandler();
              }
              onKeyDown?.(event);
            }}
            {...props}
          >
            <SelectScrollUpButton />
            {/* With groups, each group holds the padding, so it scrolls into view with it. */}
            <SelectPrimitive.List className="relative h-(--anchor-height) w-full min-w-(--anchor-width) flex-1 scroll-my-(--menu-padding) overflow-x-hidden overflow-y-auto p-(--menu-padding) [scrollbar-width:none] has-[>[data-slot=select-group]]:p-0 [&::-webkit-scrollbar]:hidden">
              {children}
            </SelectPrimitive.List>
            <SelectScrollDownButton />
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </>
  );
}

function SelectLabel({ className, ...props }: SelectPrimitive.GroupLabel.Props) {
  if (React.useContext(OffPageContext)) return null;
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn(
        "text-menu-sm text-muted-foreground px-(--menu-row-padding-x) py-(--menu-label-padding-y)",
        className,
      )}
      {...props}
    />
  );
}

/** The copy of an item that hands its content over, drawing nothing. */
function OffPageItem({ value, children }: { value: string; children?: React.ReactNode }) {
  const { setLabel } = useSelect();
  React.useLayoutEffect(() => setLabel(value, children), [setLabel, value, children]);
  return null;
}

function SelectItem({
  className,
  children,
  value,
  ...props
}: Omit<SelectPrimitive.Item.Props, "value"> & { value: string }) {
  if (React.useContext(OffPageContext)) return <OffPageItem value={value}>{children}</OffPageItem>;
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      value={value}
      className={cn(
        "text-menu focus:bg-accent focus:text-accent-foreground [&_svg:not([class*='text-'])]:text-muted-foreground rounded-menu-item relative flex min-h-(--menu-row-min-height) w-full items-center gap-(--menu-row-gap) py-(--menu-row-padding-y) pr-(--select-item-padding-end) pl-(--menu-row-padding-x) font-(--menu-row-weight) outline-hidden select-none [--ui-icon-size:var(--menu-icon-size)] data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-(--menu-icon-size) *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-(--menu-row-gap)",
        className,
      )}
      {...props}
    >
      <span className="absolute right-(--menu-check-inset) flex size-(--menu-check-size) items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <UiIcon icon="ui.select.selected" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText render={<span />}>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({ className, ...props }: SelectPrimitive.Separator.Props) {
  if (React.useContext(OffPageContext)) return null;
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn(
        "bg-border pointer-events-none -mx-(--menu-padding) my-(--menu-separator-margin-y) h-px",
        className,
      )}
      {...props}
    />
  );
}

function SelectScrollUpButton({ className, ...props }: SelectPrimitive.ScrollUpArrow.Props) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1 [--ui-icon-size:var(--select-icon-size)]",
        className,
      )}
      {...props}
    >
      <UiIcon icon="ui.scroll.up" />
    </SelectPrimitive.ScrollUpArrow>
  );
}

function SelectScrollDownButton({ className, ...props }: SelectPrimitive.ScrollDownArrow.Props) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1 [--ui-icon-size:var(--select-icon-size)]",
        className,
      )}
      {...props}
    >
      <UiIcon icon="ui.scroll.down" />
    </SelectPrimitive.ScrollDownArrow>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
