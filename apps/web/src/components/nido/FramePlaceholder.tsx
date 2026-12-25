import { usePageLoading } from "./page-loading";
import { BoxSkeleton } from "./TextSkeleton";

/**
 * Stands in for a file the browser shows (HTML, PDF, image, SVG, video or audio) until it's drawn:
 * one placeholder over the whole area, with a thin loading bar along its top edge that stays still
 * with reduced motion. The bar shows only that the file is loading, never how far along it is. It's
 * hidden from screen readers because the page's one status already says so.
 */
export function FramePlaceholder() {
  const { shown } = usePageLoading();
  return (
    <div className="absolute inset-0 overflow-hidden">
      <BoxSkeleton className="size-full rounded-none" />
      {shown && <span aria-hidden="true" data-slot="loading-bar" className="nido-loading-bar" />}
    </div>
  );
}
