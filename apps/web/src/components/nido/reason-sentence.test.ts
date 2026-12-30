import { expect, it } from "vitest";
import { reasonSentence, viewNameQuoted } from "./reason-sentence";

it("puts a view's name in quotes, once", () => {
  const issue = (name: string | null, message: string) =>
    viewNameQuoted({ kind: "view", name, message });
  expect(issue("Due $& soon", "The view Due $& soon shows `owner`, which isn't there.")).toBe(
    "The view “Due $& soon” shows `owner`, which isn't there.",
  );
  expect(issue("a|b", "The view “a|b” has a bar in its name.")).toBe(
    "The view “a|b” has a bar in its name.",
  );
  expect(issue(null, "A view has no name.")).toBe("A view has no name.");
});

it.each(["“Trip: Rome”", "`docs/Trip: Rome`", "“Trip”"])(
  "keeps only Core's reason when the message names %s",
  (name) => {
    expect(reasonSentence(`Unable to merge ${name}: only a folder merges into a folder`)).toBe(
      "Only a folder merges into a folder.",
    );
  },
);

it("keeps a quoted name with a colon in the reason itself", () => {
  expect(reasonSentence("Unable to upload: “Trip: Rome” is already taken.")).toBe(
    "“Trip: Rome” is already taken.",
  );
});
