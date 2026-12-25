import { Menu as DropdownMenuPrimitive } from "@base-ui/react/menu";
import * as React from "react";

import { cn } from "../cn";
import {
  type AsChildProps,
  MenuCheckboxItem,
  MenuContext,
  MenuItem,
  MenuLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSubContent,
  MenuSubmenu,
  MenuSubTrigger,
  setRef,
  useMenu,
  useMenuRoot,
} from "./menu";
import { asChildRender } from "./slot";

function DropdownMenu({
  modal = true,
  onOpenChange,
  ...props
}: Omit<DropdownMenuPrimitive.Root.Props, "onOpenChange" | "actionsRef"> & {
  onOpenChange?(open: boolean): void;
}) {
  const { state, changeOpen, changeComplete } = useMenuRoot("dropdown", modal, onOpenChange);
  return (
    <MenuContext value={state}>
      <DropdownMenuPrimitive.Root
        modal={modal}
        actionsRef={state.actionsRef}
        onOpenChange={(open, details) => changeOpen(open, details)}
        onOpenChangeComplete={changeComplete}
        {...props}
      />
    </MenuContext>
  );
}

function DropdownMenuPortal({ ...props }: DropdownMenuPrimitive.Portal.Props) {
  return <DropdownMenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />;
}

function DropdownMenuTrigger({
  asChild,
  children,
  ref,
  ...props
}: AsChildProps<DropdownMenuPrimitive.Trigger.Props>) {
  const { triggerRef } = useMenu();
  const setTrigger = React.useCallback(
    (element: HTMLElement | null) => {
      triggerRef.current = element;
      setRef(ref, element);
    },
    [triggerRef, ref],
  );
  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      ref={setTrigger}
      {...props}
      {...asChildRender(asChild, children)}
    />
  );
}

function DropdownMenuContent({
  className,
  sideOffset = 4,
  ...props
}: Omit<React.ComponentProps<typeof MenuPopup>, "Positioner">) {
  return (
    <MenuPopup
      data-slot="dropdown-menu-content"
      side="bottom"
      sideOffset={sideOffset}
      className={cn("max-h-(--available-height) overflow-x-hidden overflow-y-auto", className)}
      {...props}
    />
  );
}

function DropdownMenuGroup({ ...props }: DropdownMenuPrimitive.Group.Props) {
  return <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}

function DropdownMenuItem(props: Omit<React.ComponentProps<typeof MenuItem>, "slot">) {
  return <MenuItem slot="dropdown-menu-item" {...props} />;
}

function DropdownMenuCheckboxItem(
  props: Omit<React.ComponentProps<typeof MenuCheckboxItem>, "slot">,
) {
  return <MenuCheckboxItem slot="dropdown-menu-checkbox-item" {...props} />;
}

function DropdownMenuRadioGroup(props: Omit<React.ComponentProps<typeof MenuRadioGroup>, "slot">) {
  return <MenuRadioGroup slot="dropdown-menu-radio-group" {...props} />;
}

function DropdownMenuRadioItem(props: Omit<React.ComponentProps<typeof MenuRadioItem>, "slot">) {
  return <MenuRadioItem slot="dropdown-menu-radio-item" {...props} />;
}

function DropdownMenuLabel(props: Omit<React.ComponentProps<typeof MenuLabel>, "slot">) {
  return <MenuLabel slot="dropdown-menu-label" {...props} />;
}

function DropdownMenuSeparator(props: Omit<React.ComponentProps<typeof MenuSeparator>, "slot">) {
  return <MenuSeparator slot="dropdown-menu-separator" {...props} />;
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn("text-menu-shortcut text-muted-foreground ml-auto tracking-widest", className)}
      {...props}
    />
  );
}

function DropdownMenuSub(props: React.ComponentProps<typeof MenuSubmenu>) {
  return <MenuSubmenu {...props} />;
}

function DropdownMenuSubTrigger(props: Omit<React.ComponentProps<typeof MenuSubTrigger>, "slot">) {
  return <MenuSubTrigger slot="dropdown-menu-sub-trigger" {...props} />;
}

function DropdownMenuSubContent(props: Omit<React.ComponentProps<typeof MenuSubContent>, "slot">) {
  return <MenuSubContent slot="dropdown-menu-sub-content" {...props} />;
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
};
