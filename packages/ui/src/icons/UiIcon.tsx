import { cn } from "../cn";
import { IconArtwork, type IconArtworkSource } from "./IconArtwork";
import { useIconDrawing } from "./icon-drawings";
import {
  getIconRoleChain,
  resolveIconRole,
  ICON_ROLES,
  type IconRoleId,
  type IconRoleSource,
} from "@nido/core/icon-roles";
import { bundledArtwork } from "./ui-icon-sources";
import { useUiIconChoices } from "./UiIconProvider";

export type UiIconSize = "default" | "text" | number;

export function resolveUiIconSize(size: UiIconSize) {
  return typeof size === "number" ? size : size === "text" ? "1.4em" : "1.125rem";
}

type UiIconProps = {
  icon: IconRoleId;
  /** Artwork the thing shown chose for itself, such as a Nest's `icon`; it wins over every pick. */
  ownIcon?: IconRoleSource | null;
  active?: boolean;
  size?: UiIconSize;
  /**
   * Keeps this icon's size where a button with a label, a menu row or a select would set its own
   * (`--ui-icon-size`). File and folder icons keep theirs.
   */
  keepSize?: boolean;
  className?: string;
};

export function UiIcon({
  icon,
  ownIcon,
  active = false,
  size = "default",
  keepSize = false,
  className,
}: UiIconProps) {
  const ownSize = resolveUiIconSize(size);
  const resolvedSize =
    typeof size === "number" || keepSize ? ownSize : `var(--ui-icon-size, ${ownSize})`;
  const svgProps = {
    "aria-hidden": true,
    className: cn("shrink-0", className),
    // An inline size wins over container rules such as Button's `[&_svg]:size-(…)`, so a container
    // sets `--ui-icon-size` instead.
    style: { width: resolvedSize, height: resolvedSize },
  } as const;

  // The user's pick for this role (or a role it inherits from) wins over the default.
  const { overrides } = useUiIconChoices();
  const source = resolveIconRole(icon, ownIcon ? [{ [icon]: ownIcon }, overrides] : [overrides]);
  const bundled = bundledArtwork(source);
  const drawing = useIconDrawing(bundled ? undefined : source);

  // Every role's default is bundled (the registry test checks it). It shows while a pick Nido
  // doesn't bundle loads, or if it can't.
  const { defaultSource } = getIconRoleChain(icon);
  const defaultArtwork = bundledArtwork(defaultSource);
  const artwork: IconArtworkSource | undefined = bundled
    ? { kind: "bundled", artwork: bundled }
    : drawing
      ? { kind: "drawing", source, drawing }
      : defaultArtwork && { kind: "bundled", artwork: defaultArtwork };
  if (!artwork) return null;

  const drawnActive = active && ICON_ROLES[icon].hasActiveState;
  // Mark only default artwork with `data-ui-icon`. The loading outline can then reuse the bundled
  // icon without saving a custom drawing.
  const isDefault = bundled ? source === defaultSource : !drawing;
  const name = drawnActive ? `${icon}:active` : icon;
  return (
    <IconArtwork
      artwork={artwork}
      active={drawnActive}
      svgProps={isDefault ? { ...svgProps, "data-ui-icon": name } : svgProps}
    />
  );
}
