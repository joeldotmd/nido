import { http, HttpResponse } from "msw";
import { demoItem } from "../../.storybook/demo-items";
import { movesSoFar } from "./move-labels";
import { server } from "./msw-server";

/** A page with no ID at `path`, as the API's lookup answers it. */
export const summaryAt = (path: string) => ({ ...demoItem("resources/samples"), id: null, path });

/**
 * Looks each page up at `now`, or without it at the path it's asked for. Keeps each path and
 * reading it was asked with.
 */
export function pageIsAt(now?: string) {
  const asked: { path: string; seen: string | null }[] = [];
  server.use(
    http.get("*/v1/nests/:nestId/items/by-path", ({ request }) => {
      const { searchParams } = new URL(request.url);
      const path = searchParams.get("path") ?? "";
      asked.push({ path, seen: searchParams.get("seen") });
      return HttpResponse.json(summaryAt(now ?? path), movesSoFar());
    }),
  );
  return asked;
}
