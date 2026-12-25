import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("cn semantic typography merging", () => {
  it("preserves independent foreground and font-size classes", () => {
    expect(cn("text-primary-foreground text-ui-base")).toBe("text-primary-foreground text-ui-base");
    expect(cn("text-destructive-foreground text-ui-sm")).toBe(
      "text-destructive-foreground text-ui-sm",
    );
    expect(cn("text-destructive-text text-ui-sm")).toBe("text-destructive-text text-ui-sm");
    expect(cn("text-ui-base text-muted-foreground")).toBe("text-ui-base text-muted-foreground");
    expect(cn("text-link text-ui-base")).toBe("text-link text-ui-base");
  });

  it("retains normal Tailwind conflict resolution within the font-size group", () => {
    expect(cn("text-ui-base text-ui-sm")).toBe("text-ui-sm");
    expect(cn("text-ui-sm text-ui-base")).toBe("text-ui-base");
    expect(cn("text-content-body text-content-h1")).toBe("text-content-h1");
    expect(cn("text-ui-base text-lg")).toBe("text-lg");
  });

  it("preserves semantic colors when callers override only font size", () => {
    expect(cn("text-ui-base text-primary-foreground", "text-ui-sm")).toBe(
      "text-primary-foreground text-ui-sm",
    );
  });

  it("treats the control, field and label text sizes as font sizes", () => {
    expect(cn("text-control text-primary-foreground")).toBe("text-control text-primary-foreground");
    expect(cn("text-control-sm text-destructive-foreground")).toBe(
      "text-control-sm text-destructive-foreground",
    );
    expect(cn("text-field text-muted-foreground", "text-ui-sm")).toBe(
      "text-muted-foreground text-ui-sm",
    );
    expect(cn("text-label text-foreground", "text-ui-sm")).toBe("text-foreground text-ui-sm");
  });

  it("treats the menu, tooltip and toast text sizes as font sizes", () => {
    expect(cn("text-menu text-accent-foreground")).toBe("text-menu text-accent-foreground");
    expect(cn("text-menu-sm text-muted-foreground", "text-ui-xs")).toBe(
      "text-muted-foreground text-ui-xs",
    );
    expect(cn("text-tooltip text-background")).toBe("text-tooltip text-background");
    expect(cn("text-toast text-popover-foreground")).toBe("text-toast text-popover-foreground");
  });

  it("treats the dialog, sheet, card and notice text sizes as font sizes", () => {
    expect(cn("text-dialog-title text-foreground", "text-ui-base")).toBe(
      "text-foreground text-ui-base",
    );
    expect(cn("text-muted-foreground text-dialog-description")).toBe(
      "text-muted-foreground text-dialog-description",
    );
    expect(cn("text-sheet-title text-foreground")).toBe("text-sheet-title text-foreground");
    expect(cn("text-muted-foreground text-sheet-description")).toBe(
      "text-muted-foreground text-sheet-description",
    );
    expect(cn("text-card-description text-muted-foreground")).toBe(
      "text-card-description text-muted-foreground",
    );
    expect(cn("text-notice text-status-error-foreground")).toBe(
      "text-notice text-status-error-foreground",
    );
  });

  it("lets a caller's corner replace a dialog's, card's or notice's", () => {
    expect(cn("rounded-dialog", "rounded-none")).toBe("rounded-none");
    expect(cn("rounded-card", "rounded-small")).toBe("rounded-small");
    expect(cn("rounded-notice", "rounded-none")).toBe("rounded-none");
  });

  it("keeps a floating list's edge width and edge color apart", () => {
    expect(cn("border-(length:--menu-border-width) border-(--menu-edge)")).toBe(
      "border-(length:--menu-border-width) border-(--menu-edge)",
    );
    expect(cn("border-(--menu-edge)", "border-(--surface-floating-border)")).toBe(
      "border-(--surface-floating-border)",
    );
  });
});
