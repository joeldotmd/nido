import type { PageFieldChange, PageFieldSaveOutcome } from "@nido/core/fields-contract";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/api-client";
import { ResultUnknownError } from "@/api/page-field-queries";
import {
  changing,
  changingChoice,
  choiceChangeProblem,
  couldnt,
  fieldAnswerProblem,
  fieldRequestProblem,
  propertyChangeProblem,
  saving,
  type Place,
} from "./field-sentences";

const PAGE: Place = { kind: "page", title: null };
const TASKS: Place = { kind: "collection", title: "Tasks" };

describe("fieldAnswerProblem", () => {
  const say = (answer: PageFieldSaveOutcome, about = {}) =>
    fieldAnswerProblem(answer, {
      name: "Area",
      type: "single-choice",
      path: "tasks/passport",
      collection: "Tasks",
      ...about,
    });

  it("says which file is read-only when a new choice also writes the Collection's", () => {
    const readOnly = (...paths: string[]) =>
      say({ status: "read-only", paths }, { added: "Travel" });
    expect(readOnly("tasks/passport/page.md", "tasks/page.md")).toBe(
      "“Area” couldn't be saved.\nThis page's file is set to read-only.",
    );
    expect(readOnly("tasks/page.md")).toBe(
      "“Travel” couldn't be added.\nThe file for “Tasks” is set to read-only.",
    );
    expect(say({ status: "read-only", paths: ["tasks/page.md"] })).toBe(
      "“Area” couldn't be saved.\nThe file for “Tasks” is set to read-only.",
    );
  });

  it("names the page in a table", () => {
    const page: Place = { kind: "page", title: "Trip" };
    expect(say({ status: "read-only", paths: ["tasks/passport"] }, { page })).toBe(
      "“Area” couldn't be saved.\nThe file for “Trip” is set to read-only.",
    );
    expect(say({ status: "field-changed", added: [] }, { page })).toBe(
      "“Area” couldn't be saved on “Trip”.\nThe property changed elsewhere.",
    );
    expect(say({ status: "not-permitted" }, { page })).toBe(
      "“Area” couldn't be saved.\nYou don't have permission to edit “Trip”.",
    );
  });

  it("says how to correct a value that doesn't fit", () => {
    const refused = { status: "refused", reason: "doesnt-fit" } satisfies PageFieldSaveOutcome;
    expect(say(refused, { type: "number" })).toBe("Enter a number like 1200");
    expect(say(refused)).toBe("“Area” couldn't be saved.");
  });
});

describe("choiceChangeProblem", () => {
  const attempt = { what: "“Garden”", done: "renamed" };
  const names = { property: "Area", to: "Yard" };
  it.each([
    [
      { status: "read-only" },
      "The file for “Tasks” is set to read-only.",
      "This page's file is set to read-only.",
    ],
    [
      { status: "not-permitted" },
      "You don't have permission to edit “Tasks”.",
      "You don't have permission to edit this page.",
    ],
    [
      { status: "refused", reason: "collection-unreadable" },
      "Some properties in “Tasks” couldn't be read.",
      "Some properties on this page couldn't be read.",
    ],
    [
      { status: "items-read-only", paths: ["tasks/a", "tasks/b"] },
      "The files for 2 pages are set to read-only.",
      "The files for 2 pages are set to read-only.",
    ],
    [
      { status: "refused", reason: "choices" },
      "Keep at least one choice for “Area”.",
      "Keep at least one choice for “Area”.",
    ],
    [
      { status: "refused", reason: "no-such-choice" },
      "The choice changed elsewhere.",
      "The choice changed elsewhere.",
    ],
    [null, "The choice changed elsewhere.", "The choice changed elsewhere."],
    [{ status: "changed-again" }, "Try again.", "Try again."],
  ] satisfies [Parameters<typeof choiceChangeProblem>[0], string, string][])(
    "says what couldn't be done, then why: %j",
    (answer, inCollection, onPage) => {
      const failed = "“Garden” couldn't be renamed.";
      expect(choiceChangeProblem(answer, attempt, names, TASKS)).toBe(`${failed}\n${inCollection}`);
      expect(choiceChangeProblem(answer, attempt, names, PAGE)).toBe(`${failed}\n${onPage}`);
    },
  );

  it.each([
    [
      { status: "read-only" },
      "“Garden” couldn't be renamed.\nThe file for “Trip” is set to read-only.",
    ],
    [
      { status: "not-permitted" },
      "“Garden” couldn't be renamed.\nYou don't have permission to edit “Trip”.",
    ],
    [
      { status: "refused", reason: "collection-unreadable" },
      "“Garden” couldn't be renamed.\nSome properties in “Trip” couldn't be read.",
    ],
    [null, "“Garden” couldn't be renamed on “Trip”.\nThe choice changed elsewhere."],
    [{ status: "changed-again" }, "“Garden” couldn't be renamed on “Trip”.\nTry again."],
  ] satisfies [Parameters<typeof choiceChangeProblem>[0], string][])(
    "names the page only once in a table error: %j",
    (answer, problem) => {
      const trip: Place = { kind: "page", title: "Trip" };
      const renaming = changingChoice("Garden", trip, "renamed");
      expect(choiceChangeProblem(answer, renaming, names, trip)).toBe(problem);
    },
  );

  it("says a name is taken", () => {
    const taken = { status: "refused", reason: "name-taken" } as const;
    expect(choiceChangeProblem(taken, attempt, names, TASKS)).toBe(
      "A choice named “Yard” already exists in “Area”.",
    );
  });
});

describe("changing", () => {
  it.each<[PageFieldChange, boolean, string]>([
    [{ kind: "rename", name: "Due", to: "Day" }, false, "“Due” couldn't be renamed."],
    [{ kind: "remove", name: "Due" }, false, "“Due” couldn't be deleted."],
    [{ kind: "type", name: "Due", type: "text" }, false, "The type of “Due” couldn't be changed."],
    [{ kind: "add", name: "Due", type: "date" }, false, "The type of “Due” couldn't be changed."],
    [{ kind: "add", name: "Due", type: "date" }, true, "“Due” couldn't be added."],
  ])("names what couldn't be done: %j", (made, isNew, failed) => {
    expect(couldnt(changing("Due", made, isNew))).toBe(failed);
  });
});

describe("propertyChangeProblem", () => {
  const attempt = { what: "“Area”", done: "renamed" };
  it.each([
    [
      { status: "read-only" },
      "This page's file is set to read-only.",
      "The file for “Tasks” is set to read-only.",
    ],
    [
      { status: "refused", reason: "collection-unreadable" },
      "Some properties on this page couldn't be read.",
      "Some properties in “Tasks” couldn't be read.",
    ],
    [null, "The property changed elsewhere.", "The property changed elsewhere."],
  ] satisfies [Parameters<typeof propertyChangeProblem>[0], string, string][])(
    "says what couldn't be done, then why: %j",
    (answer, onPage, inCollection) => {
      const failed = "“Area” couldn't be renamed.";
      expect(propertyChangeProblem(answer, attempt, "Place", PAGE)).toBe(`${failed}\n${onPage}`);
      expect(propertyChangeProblem(answer, attempt, "Place", TASKS)).toBe(
        `${failed}\n${inCollection}`,
      );
    },
  );

  it.each([
    [
      { status: "refused", reason: "name-taken" },
      "A property named “Place” already exists on this page.",
      "A property named “Place” already exists in “Tasks”.",
    ],
    [
      { status: "refused", reason: "not-a-field" },
      "“Place” is a reserved name.",
      "“Place” is a reserved name.",
    ],
  ] satisfies [Parameters<typeof propertyChangeProblem>[0], string, string][])(
    "says in one line what's wrong with a name: %j",
    (answer, onPage, inCollection) => {
      expect(propertyChangeProblem(answer, attempt, "Place", PAGE)).toBe(onPage);
      expect(propertyChangeProblem(answer, attempt, "Place", TASKS)).toBe(inCollection);
    },
  );
});

describe("fieldRequestProblem", () => {
  const area = saving("Area");
  it.each([
    [
      new ApiError("not-found", 404, { code: "item-gone", message: "" }, ""),
      "The page couldn't be found.",
    ],
    [new ApiError("server", 503, { code: "busy", message: "" }, ""), "Try again."],
  ])("says why, for %s", (error, reason) => {
    expect(fieldRequestProblem(error, area)).toBe(`“Area” couldn't be saved.\n${reason}`);
  });

  it("names the page once in a table", () => {
    const trip: Place = { kind: "page", title: "Trip" };
    const onTrip = saving("Area", "Trip");
    const gone = new ApiError("not-found", 404, { code: "item-gone", message: "" }, "");
    expect(fieldRequestProblem(gone, onTrip, trip)).toBe(
      "“Area” couldn't be saved.\nThe page “Trip” couldn't be found.",
    );
    const busy = new ApiError("server", 503, { code: "busy", message: "" }, "");
    expect(fieldRequestProblem(busy, onTrip, trip)).toBe(
      "“Area” couldn't be saved on “Trip”.\nTry again.",
    );
  });

  it("names a Collection that's gone", () => {
    const gone = new ApiError("not-found", 404, { code: "item-gone", message: "" }, "");
    expect(fieldRequestProblem(gone, area, TASKS)).toBe(
      "“Area” couldn't be saved.\nThe Collection “Tasks” couldn't be found.",
    );
  });

  it("gives no reason for a request that would be rejected again", () => {
    const rejected = new ApiError("refused", 400, { code: "bad-request", message: "" }, "");
    expect(fieldRequestProblem(rejected, area)).toBe("“Area” couldn't be saved.");
  });

  it("says when the result is unknown", () => {
    const lost = new ResultUnknownError(new ApiError("server", 500, null, ""));
    expect(fieldRequestProblem(lost, area)).toBe(
      "“Area” may not have been saved.\nThe server didn't confirm the save.",
    );
  });
});
