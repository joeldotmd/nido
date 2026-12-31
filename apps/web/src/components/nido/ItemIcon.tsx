import type { ViewLayout } from "@nido/core/fields-contract";
import type { IconRoleId, IconRoleSource } from "@nido/core/icon-roles";
import { useAppearanceMode } from "@/appearance/appearance-mode";
import { cn } from "@/lib/utils";
import type { FilesystemIconResolutionOptions } from "@/lib/filesystem-icon-resolution-options";
import type { ResolvedIcon } from "./icon-provider-types";
import { getImageIconFrame } from "./image-icon-frame";
import { useIconProviders } from "./IconProviders";
import { resolveUiIconSize, UiIcon, type UiIconSize } from "@nido/ui";
import { VIEW_LAYOUT_ICONS } from "./view-layout-icons";
import type { NidoContentKind, ProviderObjectKind } from "./workspace-types";

type ItemIconProps = {
  kind: NidoContentKind;
  name?: string;
  /** The item's Nest path. The top folder, `.`, is the Nest itself. */
  path?: string | null;
  /** The icon the item's owner chose, such as a Nest's `nest.json` icon. It wins over its role's. */
  ownIcon?: IconRoleSource | null;
  /** For a Collection, use the first view's layout icon in place of the page icon. */
  layout?: ViewLayout;
  filesystemOptions?: FilesystemIconResolutionOptions;
  provider?: ProviderObjectKind;
  expanded?: boolean;
  active?: boolean;
  size?: UiIconSize;
  className?: string;
};

function ResolvedItemIcon({
  source,
  active,
  size,
  className,
}: {
  source: ResolvedIcon;
  active: boolean;
  size: UiIconSize;
  className?: string;
}) {
  if (source.type === "role") {
    return <UiIcon icon={source.icon} active={active} size={size} keepSize className={className} />;
  }

  const resolvedSize = resolveUiIconSize(size);
  if (source.type === "image") {
    const frame = getImageIconFrame(resolvedSize, source.bleed, source.fixedSize);
    // The span keeps the logical layout/click size; bleed artwork overflows it visually.
    return (
      <span
        aria-hidden="true"
        className={cn("relative inline-block shrink-0", className)}
        style={{ width: resolvedSize, height: resolvedSize }}
      >
        <img
          src={source.src}
          alt=""
          draggable={false}
          className="pointer-events-none absolute max-w-none select-none"
          style={{
            left: frame.offset,
            top: frame.offset,
            width: frame.image,
            height: frame.image,
          }}
        />
      </span>
    );
  }

  return (
    <svg
      viewBox={source.viewBox}
      className={cn("shrink-0", className)}
      aria-hidden="true"
      style={{ color: source.color, width: resolvedSize, height: resolvedSize }}
    >
      <path d={source.path} fill="currentColor" />
    </svg>
  );
}

/**
 * The role of an item drawn by its role, not by the file-icon theme: so far only a Nest's top
 * folder. Projects, Pages and chats can add theirs here and pass their own icon as `ownIcon`.
 */
function itemRole(kind: NidoContentKind, path: string | null | undefined): IconRoleId | null {
  return kind === "container" && path === "." ? "nido.nest" : null;
}

export function ItemIcon({
  kind,
  name = "",
  path,
  ownIcon,
  layout,
  filesystemOptions,
  provider,
  expanded = false,
  active = false,
  size = "file",
  className,
}: ItemIconProps) {
  const iconProviders = useIconProviders();
  const appearance = useAppearanceMode();
  const resolvedFilesystemOptions: FilesystemIconResolutionOptions = {
    ...filesystemOptions,
    appearance: filesystemOptions?.appearance ?? appearance,
  };

  if (provider) {
    return (
      <ResolvedItemIcon
        source={iconProviders.providerBrand.resolve(provider)}
        active={active}
        size={size}
        className={className}
      />
    );
  }

  const role = itemRole(kind, path);
  if (role) {
    // Drawn the same wherever it shows, so it stays an outline when its tab is selected.
    return <UiIcon icon={role} ownIcon={ownIcon} size={size} keepSize className={className} />;
  }

  const semanticClass = cn("shrink-0 text-muted-foreground", className);

  switch (kind) {
    case "project":
      return (
        <ResolvedItemIcon
          source={iconProviders.semantic.resolve(kind, { expanded })}
          active={active}
          size={size}
          className={cn(semanticClass, "text-foreground/75")}
        />
      );
    case "page":
      return (
        <ResolvedItemIcon
          source={
            layout
              ? { type: "role", icon: VIEW_LAYOUT_ICONS[layout] }
              : iconProviders.semantic.resolve(kind, { expanded })
          }
          active={active}
          size={size}
          className={cn(semanticClass, "text-foreground/75")}
        />
      );
    case "container": {
      const filesystemIcon = iconProviders.filesystem.resolveFolder(
        name,
        expanded,
        resolvedFilesystemOptions,
      );
      return filesystemIcon ? (
        <ResolvedItemIcon
          source={filesystemIcon}
          active={active}
          size={size}
          className={className}
        />
      ) : (
        <ResolvedItemIcon
          source={iconProviders.semantic.resolve(kind, { expanded })}
          active={active}
          size={size}
          className={semanticClass}
        />
      );
    }
    case "reference":
      return (
        <ResolvedItemIcon
          source={iconProviders.semantic.resolve(kind, { expanded })}
          active={active}
          size={size}
          className={semanticClass}
        />
      );
    case "repository":
      return (
        <ResolvedItemIcon
          source={iconProviders.semantic.resolve(kind, { expanded })}
          active={active}
          size={size}
          className={semanticClass}
        />
      );
    case "file":
      return (
        <ResolvedItemIcon
          source={iconProviders.filesystem.resolveFile(name, resolvedFilesystemOptions)}
          active={active}
          size={size}
          className={className}
        />
      );
  }
}
