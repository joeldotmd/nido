import type { FieldChoice, FieldDefinition, StatusGroup } from "@nido/core/fields-contract";
import { describe, expect, it } from "vitest";
import { choiceSections, rowName } from "./choice-rows";

const choice = (name: string, group: StatusGroup | null = null): FieldChoice => ({
  name,
  group,
  color: null,
});
const AREAS: Pick<FieldDefinition, "type" | "choices"> = {
  type: "single-choice",
  choices: ["Home", "Admin", "Health"].map((name) => choice(name)),
};

const listed = (...args: Parameters<typeof choiceSections>) =>
  choiceSections(...args).map(({ label, rows }) => [
    label,
    rows.map((row) => (row.kind === "add" ? `+${rowName(row)}` : rowName(row))),
  ]);

describe("choiceSections", () => {
  it("lists every choice in the property's order", () => {
    expect(listed(AREAS, ["Admin"], "")).toEqual([[null, ["Home", "Admin", "Health"]]]);
  });

  it("finds choices by any part of their name, then offers to add what was typed", () => {
    expect(listed(AREAS, [], " HE ")).toEqual([
      [null, ["Health"]],
      [null, ["+HE"]],
    ]);
    expect(listed(AREAS, [], "Garden")).toEqual([[null, ["+Garden"]]]);
  });

  it("doesn't offer a name a choice has, whatever its capitals", () => {
    expect(listed(AREAS, [], "home")).toEqual([[null, ["Home"]]]);
  });

  it("puts statuses under their groups, those with none first", () => {
    const status: Pick<FieldDefinition, "type" | "choices"> = {
      type: "status",
      choices: [choice("Done", "done"), choice("Idea"), choice("To do", "to-do")],
    };
    expect(listed(status, [], "")).toEqual([
      [null, ["Idea"]],
      ["To do", ["To do"]],
      ["Done", ["Done"]],
    ]);
  });

  it("offers first to add a picked value the property doesn't list", () => {
    expect(listed(AREAS, ["Waiting"], "")).toEqual([
      [null, ["+Waiting"]],
      [null, ["Home", "Admin", "Health"]],
    ]);
    expect(listed(AREAS, ["Waiting"], "waiting")).toEqual([[null, ["+Waiting"]]]);
  });
});
