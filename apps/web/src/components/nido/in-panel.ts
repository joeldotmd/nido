import { createContext, useContext } from "react";

/** True under `PanelPage`: the page draws in a panel, from its tab's address. */
export const InPanel = createContext(false);

/** Whether the page drawn here is a panel's (`PanelPage`), not the browser address's. */
export const useInPanel = () => useContext(InPanel);
