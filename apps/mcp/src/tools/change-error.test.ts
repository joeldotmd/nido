import { expect, test } from "bun:test";
import { CreateItemError } from "@nido/core";
import { changeError } from "./change-error.js";

const fileError = (code: string) => Object.assign(new Error(code), { code });
const notPermitted = (code: string) =>
  new CreateItemError("not-permitted", "Unable to create", undefined, fileError(code));

test("tells a place another app is using from one without permission", () => {
  const create = { operation: "create", item: "file", name: "/nest/a.txt" } as const;
  for (const error of [notPermitted("EBUSY"), fileError("EBUSY")]) {
    expect(changeError(create, error).message).toBe(
      "Unable to create `/nest/a.txt`: another app is using this location. Try again in a moment.",
    );
  }
  for (const error of [notPermitted("EACCES"), fileError("EPERM")]) {
    expect(changeError(create, error).message).toBe(
      "Unable to create `/nest/a.txt`: permission denied. Tell the user which path you couldn't create.",
    );
  }
  expect(changeError({ ...create, operation: "edit" }, fileError("EACCES")).message).toBe(
    "Unable to edit `/nest/a.txt`: permission denied. Nothing was changed. Tell the user which path you couldn't change.",
  );
});
