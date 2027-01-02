import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { VersioningError } from "./versioning-errors.js";
import { homeHistoryPaths, nestHistoryPaths, versioningRoot } from "./versioning-paths.js";

const HOME = join("/", "srv", "nido-home");
const NEST_ID = "01900000-0000-7000-8000-000000000001";

describe("versioning paths", () => {
  test("files a Nest's two histories and their state under its ID", () => {
    const nests = join(HOME, ".nido", "versioning", "nests");
    const stateDir = join(nests, NEST_ID);
    expect(nestHistoryPaths(HOME, NEST_ID)).toEqual({
      main: {
        gitDir: join(nests, `${NEST_ID}.git`),
        indexBase: join(stateDir, "main.index"),
        lookupFile: join(stateDir, "lookup.jsonl"),
      },
      deviceOnly: {
        gitDir: join(nests, `${NEST_ID}.device.git`),
        indexBase: join(stateDir, "device.index"),
        lookupFile: join(stateDir, "lookup-device.jsonl"),
      },
      lock: { lockFile: join(stateDir, "history.lock"), stateDir },
    });
  });

  test("refuses a Nest ID that could leave the versioning folder", () => {
    for (const id of ["../../outside", "", "not-an-id", `${NEST_ID}/..`]) {
      expect(() => nestHistoryPaths(HOME, id)).toThrow(VersioningError);
    }
  });

  test("keeps the history of the Home's settings in its own folder", () => {
    const home = join(versioningRoot(HOME), "home");
    expect(homeHistoryPaths(HOME)).toEqual({
      settings: { gitDir: join(home, "settings.git"), indexBase: join(home, "settings.index") },
      lock: { lockFile: join(home, "history.lock") },
    });
  });
});
