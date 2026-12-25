import { Alert, AlertDescription, Button } from "@nido/ui";

/** Only a web address opens in a new tab. */
const opensInTab = (page: URL) => page.protocol === "http:" || page.protocol === "https:";

/**
 * The browser reports only the origin the file tried to go to, not the whole address, so the notice
 * offers to open `page`, the file's sealed page, and not the link. The status region stays mounted
 * while hidden, so screen readers announce the notice when it shows.
 */
export function SealedPageNotice({
  shown,
  page,
  onDismiss,
}: {
  shown: boolean;
  page: URL;
  onDismiss(): void;
}) {
  return (
    <Alert
      role="status"
      variant="warning"
      className={
        shown
          ? "shadow-nido-floating absolute bottom-4 left-1/2 w-max max-w-[calc(100%-2rem)] -translate-x-1/2"
          : "sr-only"
      }
    >
      {shown && (
        <AlertDescription>
          <p>
            Unable to open links from HTML previews in Nido. Open this file in your browser to
            enable links.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            {opensInTab(page) && (
              <Button asChild size="sm" variant="outline">
                {/* The sealed page, so the API's policy still holds there; no opener, no referrer. */}
                <a href={page.href} target="_blank" rel="noopener noreferrer">
                  Open in browser
                </a>
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={onDismiss}>
              Dismiss
            </Button>
          </div>
        </AlertDescription>
      )}
    </Alert>
  );
}
