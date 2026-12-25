import { createContext, useContext, type ReactNode } from "react";
import { roleSemanticIconProvider } from "./role-semantic-icon-provider";
import type { IconProviderSet } from "./icon-provider-types";
import { modernFileIconsFilesystemIconProvider } from "./modern-file-icons-filesystem-icon-provider";
import { simpleProviderIconProvider } from "./simple-provider-icon-provider";

export const defaultIconProviders: IconProviderSet = {
  filesystem: modernFileIconsFilesystemIconProvider,
  semantic: roleSemanticIconProvider,
  providerBrand: simpleProviderIconProvider,
};

const IconProvidersContext = createContext<IconProviderSet>(defaultIconProviders);

export function IconProvidersProvider({
  providers,
  children,
}: {
  providers: IconProviderSet;
  children: ReactNode;
}) {
  return (
    <IconProvidersContext.Provider value={providers}>{children}</IconProvidersContext.Provider>
  );
}

export function useIconProviders() {
  return useContext(IconProvidersContext);
}
