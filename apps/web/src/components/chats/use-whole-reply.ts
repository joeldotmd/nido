import { replyTexts, type ChatTimeline } from "@nido/chats/client";
import { useCallback, useLayoutEffect, useRef } from "react";

/** The service returns up to 200 rows per request. */
const PAGE = 200;

/**
 * Load older rows until the reply's first row arrives, then return its full Markdown.
 * Reject if a load fails, so Copy never leaves out the start of a reply.
 * `loadOlder` must resolve after the new rows render so the next check sees them.
 */
export function useWholeReply(
  timeline: ChatTimeline | null,
  loadOlder: (limit?: number) => Promise<boolean>,
) {
  // The ref lets the callback see rows added after the click.
  const items = useRef(timeline?.items ?? []);
  useLayoutEffect(() => {
    items.current = timeline?.items ?? [];
  });
  return useCallback(
    async (turnId: string): Promise<string> => {
      const loaded = () => items.current.some(({ id }) => id === `${turnId}:0`);
      while (!loaded()) {
        const more = await loadOlder(PAGE);
        if (!more && !loaded()) throw new Error("The start of the reply didn't load.");
      }
      const text = replyTexts(items.current).get(turnId);
      if (text === undefined) throw new Error("The reply has no text.");
      return text;
    },
    [loadOlder],
  );
}
