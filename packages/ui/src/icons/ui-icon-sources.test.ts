import { getIconRoleChain, ICON_ROLE_IDS } from "@nido/core/icon-roles";
import { describe, expect, it } from "bun:test";
import { bundledArtwork } from "./ui-icon-sources";

// Core tests the chains and their resolution; this checks the package bundles every chain's artwork.
describe("bundled icon role artwork", () => {
  it.each([...ICON_ROLE_IDS])("%s ends in bundled artwork", (role) => {
    expect(bundledArtwork(getIconRoleChain(role).defaultSource)).toBeDefined();
  });
});
