import type { ItemSummary } from "@nido/core/content-contract";
import { cn } from "@nido/ui";
import { parentPath } from "@/lib/nest-path";
import { FolderPath } from "../FolderPath";
import { ItemIcon } from "../ItemIcon";
import { contentKind } from "../item-labels";

/**
 * Keep focus in the field or on the page. Clicking selects a row. If supplied, `onPoint` highlights
 * the row under the pointer. A page at the Nest root shows the Nest name.
 */
export function PageSearchRows({
  pages,
  nestName,
  active,
  rowId,
  phone,
  onPoint,
  onPick,
}: {
  pages: readonly ItemSummary[];
  nestName: string;
  active: number;
  rowId(index: number): string;
  phone: boolean;
  onPoint?(index: number): void;
  onPick(page: ItemSummary): void;
}) {
  return pages.map((page, index) => (
    <div
      key={page.path}
      id={rowId(index)}
      role="option"
      aria-label={page.name}
      aria-selected={index === active}
      data-active={index === active || undefined}
      className={cn(
        "text-menu rounded-menu-item flex items-center gap-2 select-none",
        phone ? "px-3 py-1.5 text-[16px]" : "px-2 py-1",
        index === active
          ? "bg-accent text-accent-foreground"
          : onPoint === undefined && "hover:bg-accent/50",
      )}
      onMouseDown={(event) => event.preventDefault()}
      onPointerMove={onPoint && (() => onPoint(index))}
      onClick={() => onPick(page)}
    >
      <ItemIcon
        kind={contentKind(page)}
        name={page.name}
        layout={page.collectionLayout}
        className="text-muted-foreground"
      />
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{page.name}</span>
        <span className="text-sub text-muted-foreground truncate">
          <FolderPath path={parentPath(page.path)} nestName={nestName} />
        </span>
      </span>
    </div>
  ));
}
