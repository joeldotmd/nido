import type { ItemSummary } from "@nido/core/content-contract";
import {
  useMemo,
  useRef,
  useState,
  type DOMAttributes,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { useBarWraps } from "./bar-wrap";
import { type Breadcrumb, Breadcrumbs } from "./Breadcrumbs";
import { PanelMaximizeButton } from "./panel-maximize";
import { QuickSearchSlots } from "./QuickSearch";
import { hiddenRowClasses, useMaximizedLayout } from "./use-maximize";
import { useFloatingFooter } from "./use-floating-footer";
import { useTabScroll } from "./use-tab-scroll";

/**
 * A page in the workspace's tab panel: the bar with its breadcrumbs and actions, and the content
 * that scrolls under it. `scrollRef` is the scrolling element, for modes that draw only the rows
 * on screen. `busy` says the content is still loading. While Maximize hides everything else, the
 * bar slides out of sight and the content takes its room. `item`, the shown item once it's
 * loaded, can be renamed from its crumb. The page keeps its scroll for its tab, keyed `tabKey`
 * once known, and is scrolled back there when the tab shows again. The bar is the `bar` container
 * whose width sets the breadcrumbs' room. Where the bar is too narrow for the breadcrumbs to show
 * a few words of the page's name beside the actions, it wraps: the breadcrumbs on a line of their
 * own, the actions on a second line, except on a phone. `notice`, a trashed or deleted item's red bar, sits
 * under the bar across the page, and doesn't scroll with the content. `footer`, such as a chat's
 * message box, floats over the bottom of the scrolling content. `QuickSearchSlots` puts search below
 * the title row on phones and over the content elsewhere. A title row with no `actions`
 * ends with its panel's Maximize; `actions` that have More actions put Maximize just before it.
 */
export function WorkspacePage({
  crumbs,
  item,
  actions,
  scrollRef,
  tabKey = null,
  busy = false,
  startAtEnd = false,
  notice = null,
  footer,
  handlers,
  children,
}: {
  crumbs: Breadcrumb[];
  item?: ItemSummary | null;
  actions?: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
  tabKey?: string | null;
  busy?: boolean;
  /** With no saved scroll position, follow the bottom for up to `FOLLOW_MS` as content loads. */
  startAtEnd?: boolean;
  notice?: ReactNode;
  /**
   * Floats over the bottom of the content. The content scrolls behind it and leaves
   * the footer's height free at the end. Pass `null` instead of `undefined` to reserve
   * space while the footer loads. Only parts with `pointer-events-auto` accept clicks.
   */
  footer?: ReactNode;
  /** Page-wide event handlers, such as those for files dropped on a chat. */
  handlers?: DOMAttributes<HTMLDivElement>;
  children: ReactNode;
}) {
  const ownScrollRef = useRef<HTMLDivElement>(null);
  const scroller = scrollRef ?? ownScrollRef;
  const layout = useMaximizedLayout();
  const barHidden = layout?.hides === "everything-else";
  const footerRef = useRef<HTMLDivElement>(null);
  const floating = footer !== undefined;
  useFloatingFooter(scroller, footerRef, { enabled: floating, shown: floating && footer !== null });
  // Measure the footer first because its height affects how far the page can scroll.
  useTabScroll(scroller, tabKey, busy, startAtEnd);
  const rowRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const [crumbsNeed, setCrumbsNeed] = useState(0);
  const wrapped = useBarWraps(rowRef, actionsRef, crumbsNeed);
  const [top, setTop] = useState<HTMLElement | null>(null);
  const [over, setOver] = useState<HTMLElement | null>(null);
  const searchSlots = useMemo(() => ({ top, over }), [top, over]);
  return (
    <div data-workspace-page="" className="flex h-full flex-col" {...handlers}>
      {/* The `bar` container has no padding, so its widths (512px, 768px) are the bar's own. */}
      <div
        data-maximize-row={barHidden || undefined}
        className={cn(
          "@container/bar shrink-0",
          barHidden && ["bg-canvas", hiddenRowClasses("item", layout.revealed)],
        )}
      >
        <div
          ref={rowRef}
          className={cn(
            "flex h-10 items-center justify-between gap-4 px-5 max-sm:gap-2",
            wrapped && "sm:h-auto sm:flex-wrap sm:gap-y-0 sm:py-1",
          )}
        >
          <Breadcrumbs items={crumbs} item={item} wrapped={wrapped} onNeedChange={setCrumbsNeed} />
          <div ref={actionsRef} className={cn("flex shrink-0", wrapped && "sm:ml-auto")}>
            {actions ?? <PanelMaximizeButton />}
          </div>
        </div>
      </div>
      <div ref={setTop} className="contents" />
      {notice}
      <div ref={setOver} className="contents" />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scroller}
          aria-busy={busy || undefined}
          data-starts-at-end={startAtEnd || undefined}
          // The scrollbar's space is kept, so the page doesn't narrow when its content arrives or
          // grows past the window. Overlay scrollbars take no space either way. Content that fills
          // the whole area (`data-fills-area`), such as an HTML file's frame, never scrolls here and
          // gets the space too.
          className={cn(
            "min-h-0 flex-1",
            // Keep all layers inside the content below the footer.
            // Scroll padding keeps focused items above it, and above the phone keyboard in search.
            floating &&
              "isolate [scroll-padding-bottom:max(var(--footer-height,0px),var(--keyboard-cover,0px))]",
            "[scrollbar-gutter:stable] overflow-y-auto [&:has([data-fills-area])]:[scrollbar-gutter:auto]",
          )}
        >
          <QuickSearchSlots value={searchSlots}>{children}</QuickSearchSlots>
          {floating ? (
            <div
              aria-hidden="true"
              data-footer-space=""
              className="h-[max(var(--footer-height,0px),var(--keyboard-cover,0px))]"
            />
          ) : null}
        </div>
        {floating ? (
          <div
            ref={footerRef}
            className="nido-footer-fade pointer-events-none absolute right-(--scrollbar-size) bottom-0 left-0"
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
