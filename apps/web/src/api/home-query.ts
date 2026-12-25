import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./api-client";
import { isHomeAnswer } from "./api-guards";

/**
 * The checkout and Home don't change while the API runs, so they're read once. The demo has no
 * Home, so it never asks (`enabled`).
 */
export function useHomeAnswer({ enabled }: { enabled: boolean }) {
  return useQuery({
    queryKey: ["home"],
    queryFn: ({ signal }) => apiGet("/v1/home", isHomeAnswer, { signal }),
    staleTime: Infinity,
    enabled,
  });
}
