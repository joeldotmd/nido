import { describe, expect, test } from "bun:test";
import { cleanNestTurn, nestTurnWaits } from "./nest-turn-rule.js";
import type { NestTurn } from "./nest-turn-types.js";

/** Changes in one Nest, started by the rule as they're asked for and as others end. */
function changes() {
  let queued: { name: string; turn: NestTurn; running: boolean }[] = [];
  const started: string[] = [];
  const next = () => {
    for (const [change, ahead] of nestTurnWaits(queued)) {
      if (ahead) continue;
      change.running = true;
      started.push(change.name);
    }
  };
  const ask = (name: string, turn: NestTurn) => {
    queued.push({ name, turn: cleanNestTurn(turn), running: false });
    next();
  };
  return {
    /** The names in the order they started. */
    started,
    move: (name: string, paths?: readonly string[]) => ask(name, { kind: "alone", paths }),
    save: (name: string) => ask(name, { kind: "together" }),
    upload: (name: string, folder: string) => ask(name, { kind: "receive", folder }),
    end: (name: string) => {
      queued = queued.filter((change) => change.name !== name);
      next();
    },
    /** The change that `name` waits for. */
    ahead: (name: string) =>
      [...nestTurnWaits(queued)].find(([change]) => change.name === name)?.[1]?.name,
  };
}

describe("nestTurnWaits", () => {
  test("runs moves in order", () => {
    const nest = changes();
    nest.move("one", ["a"]);
    nest.move("two", ["b"]);
    nest.move("three", ["c"]);
    expect(nest.started).toEqual(["one"]);
    nest.end("one");
    expect(nest.started).toEqual(["one", "two"]);
    nest.end("two");
    expect(nest.started).toEqual(["one", "two", "three"]);
  });

  test("runs saves together and waits for both before starting a move", () => {
    const nest = changes();
    nest.save("save one");
    nest.save("save two");
    nest.move("move", ["a"]);
    expect(nest.started).toEqual(["save one", "save two"]);
    nest.end("save one");
    expect(nest.started).toEqual(["save one", "save two"]);
    nest.end("save two");
    expect(nest.started).toEqual(["save one", "save two", "move"]);
  });

  test("starts a waiting move before later saves", () => {
    const nest = changes();
    nest.save("save before");
    nest.move("move", ["a"]);
    nest.save("save after");
    expect(nest.started).toEqual(["save before"]);
    nest.end("save before");
    expect(nest.started).toEqual(["save before", "move"]);
    nest.end("move");
    expect(nest.started).toEqual(["save before", "move", "save after"]);
  });

  test("allows an upload and a move in unrelated folders to run together", () => {
    const nest = changes();
    nest.upload("upload into a/b", "a/b");
    nest.move("move c", ["c"]);
    expect(nest.started).toEqual(["upload into a/b", "move c"]);
    nest.end("move c");
    nest.save("save");
    expect(nest.started).toEqual(["upload into a/b", "move c", "save"]);
  });

  test("delays moves of the upload folder and its ancestors but lets a sibling move proceed", () => {
    const nest = changes();
    nest.upload("upload into a/b", "a/b");
    nest.move("move a/b", ["a/b"]);
    nest.move("move a", ["a"]);
    nest.move("move a/bc", ["a/bc"]);
    // Saves can still run while the move waits for the upload.
    nest.save("save");
    expect(nest.started).toEqual(["upload into a/b", "move a/bc"]);
    nest.end("move a/bc");
    expect(nest.started).toEqual(["upload into a/b", "move a/bc", "save"]);
    nest.end("save");
    nest.end("upload into a/b");
    expect(nest.started).toEqual(["upload into a/b", "move a/bc", "save", "move a/b"]);
    nest.end("move a/b");
    expect(nest.started.at(-1)).toBe("move a");
  });

  test("delays an upload while its parent folder moves", () => {
    const nest = changes();
    nest.move("move a", ["a"]);
    nest.upload("upload into a/b", "a/b");
    nest.upload("upload into c", "c");
    expect(nest.started).toEqual(["move a", "upload into c"]);
    nest.end("move a");
    expect(nest.started).toEqual(["move a", "upload into c", "upload into a/b"]);
  });

  test("places uploaded files before moving their folder", () => {
    const nest = changes();
    nest.upload("upload into a", "a");
    nest.move("move a", ["a"]);
    nest.move("place a/file", ["a/file"]);
    expect(nest.started).toEqual(["upload into a", "place a/file"]);
    nest.end("place a/file");
    expect(nest.started).toEqual(["upload into a", "place a/file"]);
    nest.end("upload into a");
    expect(nest.started).toEqual(["upload into a", "place a/file", "move a"]);
  });

  test("waits for uploads when the move targets the Nest root or omits its paths", () => {
    const nest = changes();
    nest.upload("upload into x", "x");
    nest.move("move anything");
    nest.move("move .", ["."]);
    expect(nest.started).toEqual(["upload into x"]);
    nest.end("upload into x");
    expect(nest.started).toEqual(["upload into x", "move anything"]);
  });

  test("names the change that another one waits for", () => {
    const nest = changes();
    nest.save("save before");
    nest.move("move a", ["a"]);
    nest.save("save after");
    nest.upload("upload into a", "a");
    expect(nest.ahead("move a")).toBe("save before");
    expect(nest.ahead("save after")).toBe("move a");
    expect(nest.ahead("upload into a")).toBe("move a");
  });

  test("compares paths in one spelling", () => {
    const nest = changes();
    nest.upload("upload into a/b", "a\\b/");
    nest.move("move a", ["./a/"]);
    expect(nest.ahead("move a")).toBe("upload into a/b");
  });
});
