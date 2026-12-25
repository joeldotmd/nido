import type { AnyRouter } from "@tanstack/react-router";

/**
 * Shown while a Nest has no open tab. A single word after the Nest is always Nido's own, so no item
 * can have this address.
 */
export const NO_TABS_ROUTE = "/n/$nest/no-tabs";

/** The empty panel's address in the Nest whose address segment is `nest`. */
export const noTabsLink = (nest: string) => ({ to: NO_TABS_ROUTE, params: { nest } }) as const;

export const showsNoTabs = (router: AnyRouter) =>
  router.state.matches.some((match) => match.routeId === NO_TABS_ROUTE);
