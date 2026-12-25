import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "../cn";
import { Slot } from "./slot";

const buttonVariants = cva(
  "nido-motion-fast inline-flex items-center justify-center gap-(--control-gap) whitespace-nowrap rounded-control text-control border-(length:--control-border-width) border-transparent bg-clip-padding font-medium transition-[background-color,color,border-color,box-shadow] disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-(--button-icon-size) shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring focus-visible:ring-(length:--focus-ring-width) aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-pressed",
        // A soft red, with red words that stay readable in Dark.
        destructive:
          "bg-destructive/10 text-destructive-text hover:bg-destructive/20 focus-visible:border-destructive/40 dark:bg-destructive/20 dark:hover:bg-destructive/30",
        // In Dark, its fill outranks a disabled button's muted fill, so the hover fill needs its
        // own `dark:` class to outrank that fill in turn. A caller's own `dark:bg-*` and
        // `dark:hover:bg-*` replace them.
        outline:
          "border-border bg-(--outline-fill) hover:bg-(--outline-fill-hover) hover:text-accent-foreground dark:border-input dark:bg-(--outline-fill) dark:hover:bg-(--outline-fill-hover) shadow-(--outline-shadow)",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
        link: "text-link underline-offset-4 hover:underline",
      },
      // Beside a label, an icon takes the button's icon size; alone, it keeps its own.
      size: {
        default:
          "[--ui-icon-size:var(--button-icon-size)] h-(--control-height) px-(--button-padding-x) py-(--button-padding-y) has-data-[icon=inline-start]:ps-(--button-icon-padding-x) has-data-[icon=inline-end]:pe-(--button-icon-padding-x)",
        sm: "[--ui-icon-size:var(--button-icon-size-sm)] [&_svg:not([class*='size-'])]:size-(--button-icon-size-sm) rounded-control-sm text-control-sm h-(--control-height-sm) gap-(--control-gap-sm) px-(--button-padding-x-sm) has-data-[icon=inline-start]:ps-(--button-icon-padding-x-sm) has-data-[icon=inline-end]:pe-(--button-icon-padding-x-sm)",
        lg: "[--ui-icon-size:var(--button-icon-size-lg)] [&_svg:not([class*='size-'])]:size-(--button-icon-size-lg) h-(--control-height-lg) px-(--button-padding-x-lg) has-data-[icon=inline-start]:ps-(--button-icon-padding-x-lg) has-data-[icon=inline-end]:pe-(--button-icon-padding-x-lg)",
        icon: "size-(--control-height) rounded-icon-button",
        "icon-sm":
          "[&_svg:not([class*='size-'])]:size-(--button-icon-size-icon-sm) size-(--control-height-sm) rounded-icon-button-sm",
        "icon-lg":
          "[&_svg:not([class*='size-'])]:size-(--button-icon-size-icon-lg) size-(--control-height-lg) rounded-icon-button",
        // Viewer controls: 32px with a mouse, 44px on touch screens (`--control-size`).
        "icon-control": "size-(--control-size) rounded-icon-button",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  children,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const classes = cn(buttonVariants({ variant, size, className }));
  // The variant and size, for the style test (`style-templates/`) and for callers' own styles.
  const parts = { "data-variant": variant ?? "default", "data-size": size ?? "default" };
  // A link styled as a button stays a link: Base UI's Button would give it the button role.
  if (asChild && React.isValidElement(children)) {
    return (
      <Slot data-slot="button" {...parts} className={classes} {...props}>
        {children}
      </Slot>
    );
  }
  return (
    <ButtonPrimitive data-slot="button" {...parts} className={classes} {...props}>
      {children}
    </ButtonPrimitive>
  );
}

export { Button, buttonVariants };
