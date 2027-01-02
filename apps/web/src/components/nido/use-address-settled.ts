import { useRouterState } from "@tanstack/react-router";

/**
 * Whether the page shown is the address's own. While the next address loads, the last page still
 * shows, so it mustn't take anything from that address.
 */
export function useAddressSettled(): boolean {
  return useRouterState({
    select: (state) => state.resolvedLocation?.href === state.location.href,
  });
}
