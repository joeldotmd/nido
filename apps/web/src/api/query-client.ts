import { QueryClient } from "@tanstack/react-query";
import { keepPosition } from "./answer-positions";
import { ApiError, NOT_SIGNED_IN } from "./api-client";

const MAX_RETRIES = 2;

/** Retries a lost connection or a server failure up to twice; anything else won't pass on its own. */
export function retryQuietly(failureCount: number, error: unknown): boolean {
  return (
    failureCount < MAX_RETRIES &&
    error instanceof ApiError &&
    error.code !== NOT_SIGNED_IN &&
    (error.kind === "unreachable" || error.kind === "server")
  );
}

/** Content stays fresh until live refresh or the peek invalidates it, so nothing refetches on focus. */
export function createNidoQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        retry: retryQuietly,
        structuralSharing: keepPosition,
      },
    },
  });
}
