import type { MouseEvent } from "react";
import { toast } from "@nido/ui";
import { isApiErrorBody } from "@/api/api-guards";
import { InlineCodeText } from "./InlineCodeText";

/**
 * Check the response before starting the browser download. Otherwise, the browser can save an API
 * error as a file. Show the error in a toast if the check fails.
 */
export function checkedDownload(event: MouseEvent<HTMLAnchorElement>): void {
  const { href } = event.currentTarget;
  event.preventDefault();
  const controller = new AbortController();
  const refused = (message: string) =>
    toast.add({ id: `download-${href}`, title: <InlineCodeText message={message} />, timeout: 0 });
  fetch(href, { signal: controller.signal }).then(
    async (response) => {
      if (response.ok) {
        controller.abort();
        const link = document.createElement("a");
        link.href = href;
        link.download = "";
        document.body.append(link);
        link.click();
        link.remove();
        return;
      }
      const body: unknown = await response.json().catch(() => null);
      refused(
        isApiErrorBody(body) && body.error.message
          ? body.error.message
          : "The download failed. Try again.",
      );
    },
    () => refused("Unable to connect to the server. Try downloading again."),
  );
}
