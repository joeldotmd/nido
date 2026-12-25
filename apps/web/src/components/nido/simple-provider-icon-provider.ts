import {
  siDropbox,
  siGithub,
  siGoogledocs,
  siGoogledrive,
  siGooglesheets,
  siGoogleslides,
  type SimpleIcon,
} from "simple-icons";
import type { ProviderBrandIconProvider } from "./icon-provider-types";
import type { ProviderObjectKind } from "./workspace-types";

const providerIcons: Record<ProviderObjectKind, SimpleIcon> = {
  "google-docs": siGoogledocs,
  "google-sheets": siGooglesheets,
  "google-slides": siGoogleslides,
  "google-drive": siGoogledrive,
  github: siGithub,
  dropbox: siDropbox,
};

export const simpleProviderIconProvider: ProviderBrandIconProvider = {
  resolve(provider) {
    const icon = providerIcons[provider];
    return {
      type: "svg",
      viewBox: "0 0 24 24",
      path: icon.path,
      color: `#${icon.hex}`,
    };
  },
};
