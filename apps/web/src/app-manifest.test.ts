import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sealedHtmlUrl } from "@/api/raw-url";

const manifest = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "../public/manifest.webmanifest"), "utf8"),
) as { id: string; start_url: string; scope: string };

// A browser compares addresses with the scope as plain text: an address is in the app when it
// starts with the scope.
const inScope = (address: string) => address.startsWith(manifest.scope);

describe("the installed app's manifest", () => {
  it("keeps its ID, so an app installed earlier stays the same app", () => {
    expect(manifest.id).toBe("/");
  });

  it("starts inside its scope", () => {
    expect(inScope(manifest.start_url)).toBe(true);
  });

  it("holds a Nest's addresses but not the HTML preview's, which opens in the browser", () => {
    expect(inScope("/n/Personal-abc/p/notes-def")).toBe(true);
    expect(inScope(sealedHtmlUrl("abc", "site/index.html"))).toBe(false);
  });
});
