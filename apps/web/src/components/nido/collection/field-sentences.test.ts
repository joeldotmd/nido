import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/api-client";
import {
  choiceChangeProblem,
  fieldAnswerProblem,
  fieldRequestProblem,
  propertyChangeProblem,
} from "./field-sentences";

describe("fieldAnswerProblem", () => {
  const readOnly = (path: string, ...paths: string[]) =>
    fieldAnswerProblem({ status: "read-only", paths }, "Area", "single-choice", path);

  it("says which file is read-only when a new choice also writes the Collection's", () => {
    expect(readOnly("tasks/passport", "tasks/passport/page.md")).toBe("This page is read-only.");
    expect(readOnly("tasks/passport.md", "tasks/passport.md", "tasks/page.md")).toBe(
      "This page is read-only.",
    );
    expect(readOnly("tasks/passport", "tasks/page.md")).toBe(
      "This page's Collection is read-only.",
    );
  });
});

describe("choiceChangeProblem", () => {
  it.each([
    ["read-only", "This Collection is read-only.", "This page is read-only."],
    [
      "not-permitted",
      "You don't have permission to change this Collection.",
      "You don't have permission to change this page.",
    ],
    [
      "refused",
      "The properties in this Collection can't be updated safely.",
      "The properties on this page can't be updated safely.",
    ],
  ] satisfies [Parameters<typeof choiceChangeProblem>[0], string, string][])(
    "says why a change was %s",
    (status, inCollection, onPage) => {
      expect(choiceChangeProblem(status, "Garden", "collection")).toBe(inCollection);
      expect(choiceChangeProblem(status, "Garden", "page")).toBe(onPage);
    },
  );

  it("names a choice in quotes", () => {
    expect(choiceChangeProblem(null, "Garden", "page")).toBe("“Garden” changed elsewhere.");
    expect(choiceChangeProblem("changed-again", "Garden", "page")).toBe(
      "Changes to “Garden” weren't saved. Try again.",
    );
  });
});

describe("propertyChangeProblem", () => {
  it.each([
    [null, "The properties on this page can't be updated safely."],
    ["Tasks", "The properties in this Collection can't be updated safely."],
  ])("says when the properties of %s can't be changed", (collection, problem) => {
    const answer: Parameters<typeof propertyChangeProblem>[0] = {
      status: "refused",
      reason: "collection-unreadable",
    };
    expect(propertyChangeProblem(answer, "Area", "Area", collection)).toBe(problem);
  });
});

describe("fieldRequestProblem", () => {
  const gone = new ApiError("not-found", 404, { code: "item-gone", message: "" }, "");

  it("says whether the page or its Collection is gone", () => {
    expect(fieldRequestProblem(gone, "Area")).toBe("This page was moved or deleted.");
    expect(fieldRequestProblem(gone, "Area", undefined, "collection")).toBe(
      "This Collection was moved or deleted.",
    );
  });

  it("says to try again only when that could help", () => {
    const failed = new ApiError("server", 503, { code: "busy", message: "" }, "");
    const rejected = new ApiError("refused", 400, { code: "bad-request", message: "" }, "");
    expect(fieldRequestProblem(failed, "Area")).toBe("“Area” wasn't saved. Try again.");
    expect(fieldRequestProblem(rejected, "Area")).toBe("“Area” wasn't saved.");
  });
});
