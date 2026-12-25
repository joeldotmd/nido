import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";
import * as React from "react";

import { asChildRender } from "./slot";

type AsChild = { asChild?: boolean; children?: React.ReactNode };

function Collapsible({ asChild, children, ...props }: CollapsiblePrimitive.Root.Props & AsChild) {
  return (
    <CollapsiblePrimitive.Root
      data-slot="collapsible"
      {...props}
      {...asChildRender(asChild, children)}
    />
  );
}

function CollapsibleTrigger({
  asChild,
  children,
  ...props
}: CollapsiblePrimitive.Trigger.Props & AsChild) {
  return (
    <CollapsiblePrimitive.Trigger
      data-slot="collapsible-trigger"
      {...props}
      {...asChildRender(asChild, children)}
    />
  );
}

function CollapsibleContent({ children, ...props }: CollapsiblePrimitive.Panel.Props) {
  // A closed panel stays in the page, empty and hidden, so the trigger's `aria-controls` has a
  // target and the layout around it doesn't move.
  return (
    <CollapsiblePrimitive.Panel
      data-slot="collapsible-content"
      keepMounted
      render={(renderProps, state) => <div {...renderProps}>{state.open ? children : null}</div>}
      {...props}
    />
  );
}

export { Collapsible, CollapsibleContent, CollapsibleTrigger };
