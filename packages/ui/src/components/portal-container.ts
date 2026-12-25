import { createContext, useContext } from "react";

/**
 * Where menus and tooltips render: the page's body by default, or the element shown full screen,
 * since only what's inside it shows then.
 */
export const PortalContainerContext = createContext<HTMLElement | null>(null);

/** The element menus and tooltips render into, or undefined for the page's body. */
export const usePortalContainer = () => useContext(PortalContainerContext) ?? undefined;
