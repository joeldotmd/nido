import { describe, expect, it } from "vitest";
import { readLinkBox, refusalShown } from "./link-box-rules";

describe("readLinkBox", () => {
  it("takes a link kind and a www. address as links", () => {
    expect(readLinkBox("https://example.com/tram")).toEqual({
      kind: "link",
      href: "https://example.com/tram",
    });
    expect(readLinkBox("  tel:+15550100 ")).toEqual({ kind: "link", href: "tel:+15550100" });
    expect(readLinkBox("mailto:me@example.com")).toEqual({
      kind: "link",
      href: "mailto:me@example.com",
    });
    expect(readLinkBox("notes-app://open?vault=a")).toEqual({
      kind: "link",
      href: "notes-app://open?vault=a",
    });
    // A "www." address is saved as the web address it is.
    expect(readLinkBox("www.example.com/tram")).toEqual({
      kind: "link",
      href: "https://www.example.com/tram",
    });
    expect(readLinkBox("WWW.example.com")).toEqual({
      kind: "link",
      href: "https://WWW.example.com",
    });
  });

  it("takes a www. address only with a host after it and no spaces", () => {
    for (const value of [
      "www.",
      "www. ",
      "www..com",
      "www.tram tickets",
      "www.example.com/a b",
      "www.-",
    ]) {
      expect(readLinkBox(value)).toEqual({ kind: "text" });
    }
    expect(readLinkBox("www.example")).toEqual({ kind: "link", href: "https://www.example" });
  });

  it("reads anything else as text, a Page's name included", () => {
    for (const value of ["", "   ", "tramm", "example.com", "javasc", "www", "Packing list"]) {
      expect(readLinkBox(value)).toEqual({ kind: "text" });
    }
  });

  it("refuses a link that runs code and a file on this computer, as the link kinds read them", () => {
    const code = { kind: "refused", reason: "unsafe-scheme" };
    expect(readLinkBox("javascript:alert(1)")).toEqual(code);
    expect(readLinkBox("javascript:")).toEqual(code);
    expect(readLinkBox(" JavaScript:alert(1)")).toEqual(code);
    expect(readLinkBox("java\tscript:alert(1)")).toEqual(code);
    expect(readLinkBox("data:text/html,hi")).toEqual(code);
    expect(readLinkBox("vbscript:x")).toEqual(code);
    const file = { kind: "refused", reason: "local-file" };
    expect(readLinkBox("file:///home/me/tickets.pdf")).toEqual(file);
    expect(readLinkBox("file:")).toEqual(file);
    expect(readLinkBox("C:/tickets.pdf")).toEqual(file);
    expect(readLinkBox("ms-word:ofe|u|a.docx")).toEqual({ kind: "refused", reason: "office-app" });
  });
});

describe("refusalShown", () => {
  it("names the reason in the approved words", () => {
    expect(refusalShown("unsafe-scheme")).toBe(
      "Links that run code are not allowed due to security reasons.",
    );
    expect(refusalShown("local-file")).toBe("The browser blocks links to files on this computer.");
    expect(refusalShown("office-app")).toBe(
      "Links that open Office apps are not allowed due to browser security reasons.",
    );
  });
});
