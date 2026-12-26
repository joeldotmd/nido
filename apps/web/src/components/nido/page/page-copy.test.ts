import type { JSONContent } from "@tiptap/react";
import { getSchema } from "@tiptap/react";
import { describe, expect, it } from "vitest";
import { pageExtensions } from "./page-schema";
import { htmlOf, plainTextOf } from "./page-copy";

const schema = getSchema(pageExtensions());
const words = (text: string, marks?: JSONContent["marks"]): JSONContent => ({
  type: "text",
  text,
  ...(marks ? { marks } : {}),
});
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });
const cell = (type: "tableHeader" | "tableCell", text: string): JSONContent => ({
  type,
  content: [paragraph(words(text))],
});
const docOf = (...content: JSONContent[]) => schema.nodeFromJSON({ type: "doc", content });

const trip = docOf(
  { type: "heading", attrs: { level: 1, key: "b0" }, content: [words("Trip")] },
  paragraph(words("Pack "), words("light", [{ type: "bold" }]), words(", and bring water.")),
  {
    type: "bulletList",
    content: [
      { type: "listItem", content: [paragraph(words("Train at 9"))] },
      { type: "listItem", content: [paragraph(words("Lunch by the lake"))] },
    ],
  },
  {
    type: "table",
    content: [
      { type: "tableRow", content: [cell("tableHeader", "Item"), cell("tableHeader", "Cost")] },
      { type: "tableRow", content: [cell("tableCell", "Train"), cell("tableCell", "24")] },
    ],
  },
  {
    type: "callout",
    attrs: { kind: "tip" },
    content: [
      { type: "calloutTitle", content: [words("Remember")] },
      paragraph(words("Tickets first"), { type: "hardBreak" }, words("then snacks")),
    ],
  },
);

describe("plainTextOf", () => {
  it("is the words only: a blank line between blocks, a line for each item, row and line break", () => {
    expect(plainTextOf(trip)).toBe(
      [
        "Trip",
        "Pack light, and bring water.",
        "Train at 9\nLunch by the lake",
        "Item\tCost\nTrain\t24",
        "Remember\nTickets first\nthen snacks",
      ].join("\n\n"),
    );
  });

  it("is empty for an empty Page", () => {
    expect(plainTextOf(docOf(paragraph()))).toBe("");
  });
});

describe("htmlOf", () => {
  it("keeps the formatting, without the editor's own attributes", () => {
    const html = htmlOf(trip);
    expect(html).toContain("<h1>Trip</h1>");
    expect(html).toContain("<strong>light</strong>");
    expect(html).toContain("<li><p>Train at 9</p></li>");
    expect(html).toContain("<th");
    expect(html).not.toMatch(/\b(?:data-[\w-]+|class|contenteditable)=/u);
  });

  it("gives links the full address, so they work where they're pasted", () => {
    const html = htmlOf(
      docOf(
        paragraph(
          words("the plan", [{ type: "nidoLink", attrs: { href: "/nests/home/plan.md" } }]),
        ),
      ),
    );
    expect(html).toContain(`href="${new URL("/nests/home/plan.md", location.href).href}"`);
  });

  it("keeps an address the browser can't read as written", () => {
    const html = htmlOf(
      docOf(paragraph(words("TODO", [{ type: "nidoLink", attrs: { href: "http://" } }]))),
    );
    expect(html).toContain('href="http://"');
  });
});
