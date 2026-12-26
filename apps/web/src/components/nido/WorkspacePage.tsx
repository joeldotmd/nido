import type { ItemSummary } from "@nido/core/content-contract";
import { useRef, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { type Breadcrumb, Breadcrumbs } from "./Breadcrumbs";
import { PanelMaximizeButton } from "./panel-maximize";
import { hiddenRowClasses, useMaximizedLayout } from "./use-maximize";
import { useTabScroll } from "./use-tab-scroll";

/**
 * A page in the workspace's tab panel: the bar with its breadcrumbs and actions, and the content
 * that scrolls under it. `scrollRef` is the scrolling element, for modes that draw only the rows
 * on screen. `busy` says the content is still loading. While Maximize hides everything else, the
 * bar slides out of sight and the content takes its room. `item`, the shown item once it's
 * loaded, can be renamed from its crumb. The page keeps its scroll for its tab, keyed `tabKey`
 * once known, and is scrolled back there when the tab shows again. The bar is the `bar` container
 * whose width sets the breadcrumbs' room. `notice`, a trashed or deleted item's red bar, sits
 * under the bar across the page, and doesn't scroll with the content. `footer`, such as a chat's
 * message box, sits under the content and doesn't scroll with it either. A bar with no `actions`
 * ends with its panel's Maximize; `actions` that have More actions put Maximize just before it.
 */
export function WorkspacePage({
  crumbs,
  item,
  actions,
  scrollRef,
  tabKey = null,
  busy = false,
  notice = null,
  footer = null,
  children,
}: {
  crumbs: Breadcrumb[];
  item?: ItemSummary | null;
  actions?: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
  tabKey?: string | null;
  busy?: boolean;
  notice?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const ownScrollRef = useRef<HTMLDivElement>(null);
  const scroller = scrollRef ?? ownScrollRef;
  useTabScroll(scroller, tabKey, busy);
  const layout = useMaximizedLayout();
  const barHidden = layout?.hides === "everything-else";
  return (
    <div className="flex h-full flex-col">
      {/* The `bar` container has no padding, so its widths (512px, 768px) are the bar's own. */}
      <div
        data-maximize-row={barHidden || undefined}
        className={cn(
          "@container/bar shrink-0",
          barHidden && ["bg-canvas", hiddenRowClasses("item", layout.revealed)],
        )}
      >
        <div className="flex h-10 items-center justify-between gap-4 px-5">
          <Breadcrumbs items={crumbs} item={item} />
          {actions ?? <PanelMaximizeButton />}
        </div>
      </div>
      {notice}
      <div
        ref={scroller}
        aria-busy={busy || undefined}
        // The scrollbar's space is kept, so the page doesn't narrow when its content arrives or
        // grows past the window. Overlay scrollbars take no space either way. Content that fills
        // the whole area (`data-fills-area`), such as an HTML file's frame, never scrolls here and
        // gets the space too.
        className={cn(
          "min-h-0 flex-1",
          "[scrollbar-gutter:stable] overflow-y-auto [&:has([data-fills-area])]:[scrollbar-gutter:auto]",
        )}
      >
        {children}
      </div>
      {footer}
    </div>
  );
}
