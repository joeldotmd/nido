import { expect, test } from "bun:test";
import { join } from "node:path";
import { rolledBackAnswer, runningAnswer } from "./move-answers.js";

const place = { id: "1", from: "/nest/seeds", to: "/nest/done/seeds", nestRoot: "/nest" };
const goesOn =
  "It continues even if this app closes. Call `run_move` again with this ID for the result.";
const progress = {
  entries: { total: 0, copied: 0, removed: 0 },
  linkFiles: { total: 0, done: 0 },
};

test("reports progress while copying files and updating links", () => {
  const copying = (copied: number, total: number, one?: "file" | "folder") =>
    runningAnswer(
      place,
      { ...progress, stage: "copying", entries: { total, copied, removed: 0 } },
      one,
    ).message;
  expect(copying(1_200, 6_000)).toBe(
    `The move is still running. It has copied 1,200 of 6,000 files and folders. ${goesOn}`,
  );
  expect(copying(0, 1, "folder")).toBe(
    `The move is still running. It has copied 0 of 1 folder. ${goesOn}`,
  );
  expect(copying(0, 1)).toContain("0 of 1 item.");
  const links = {
    ...progress,
    stage: "updating-links" as const,
    linkFiles: { done: 12, total: 30 },
  };
  expect(runningAnswer(place, links).message).toBe(
    `The move is still updating links. It has checked 12 of 30 files. ${goesOn}`,
  );
  expect(runningAnswer(place, null).message).toBe(`The move is still running. ${goesOn}`);
});

test("reports kept files and trashed items after rollback", () => {
  const replaced = { id: "2", name: "seeds", kind: "container" as const, path: "done/seeds" };
  const again = "If it stops again, tell the user what happened.";
  const start = "Unable to move `/nest/seeds`: the move stopped while copying.";
  expect(rolledBackAnswer(place, [])).toMatchObject({
    message: `${start} The copied files were removed. Preview the move again.\n${again}`,
  });
  expect(rolledBackAnswer(place, ["done/seeds/a.txt"], replaced)).toMatchObject({
    replaced: { path: join("/nest/done/seeds") },
    kept: [`Kept \`${join("/nest/done/seeds/a.txt")}\` because its original was changed or moved.`],
    message: `${start} One copied file was kept at the destination. The item listed in \`replaced\` is in the trash. Check the listed file before previewing the move again.\n${again}`,
  });
});
