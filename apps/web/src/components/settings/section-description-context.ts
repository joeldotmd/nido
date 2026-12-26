import { createContext, useContext } from "react";

// Outside a section with a description, such as in isolated stories, there's nothing to point to.
export const SectionDescriptionIdContext = createContext<string | undefined>(undefined);

/** The id of the section's description, for rows that have no description of their own. */
export function useSectionDescriptionId(): string | undefined {
  return useContext(SectionDescriptionIdContext);
}
