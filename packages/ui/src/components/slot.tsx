import { useRender } from "@base-ui/react/use-render";
import * as React from "react";

/**
 * Renders its one child element with these props merged in: both handlers run, class names and
 * styles join, and both refs get the element. It backs `asChild` on parts with no Base UI
 * primitive, such as a Button drawn as a link, which keeps the link's own role.
 */
function Slot({
  children,
  ref,
  ...props
}: React.HTMLAttributes<HTMLElement> & {
  children: React.ReactElement;
  ref?: React.Ref<HTMLElement>;
}) {
  return useRender({ render: children, ref, props });
}

/**
 * `asChild` on a Base UI part: draws its one child element in place of the part's own, through the
 * part's `render` prop.
 */
function asChildRender(asChild: boolean | undefined, children: React.ReactNode) {
  return asChild && React.isValidElement<Record<string, unknown>>(children)
    ? { render: children }
    : { children };
}

export { asChildRender, Slot };
