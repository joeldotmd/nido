import { ItemIcon } from "./ItemIcon";
import { BoxSkeleton } from "./TextSkeleton";
import type { NidoContentKind } from "./workspace-types";

/**
 * An item's icon while it loads: the real one once its kind and name are known, else a placeholder
 * of the icon's size.
 */
export function ItemIconSkeleton({
  kind,
  name,
  size,
}: {
  kind: NidoContentKind | null;
  name: string | null;
  size?: number;
}) {
  if (kind !== null && name !== null) return <ItemIcon kind={kind} name={name} size={size} />;
  return (
    <BoxSkeleton
      className="rounded-small size-(--file-icon-size) shrink-0"
      style={size === undefined ? undefined : { width: size, height: size }}
    />
  );
}
