import { describe, expect, test } from "bun:test";
import { runsOlderMonitorFor } from "./older-monitor.js";

describe("runsOlderMonitorFor", () => {
  test("knows each service's command line for this Home", () => {
    const home = "/home/sam/nido";
    expect(runsOlderMonitorFor(`/usr/bin/bun /opt/nido/index.ts run --home ${home}`, home)).toBe(
      true,
    );
    const windows = "C:\\Users\\Sam\\nido";
    expect(
      runsOlderMonitorFor(
        `"C:\\bun\\bun.exe" "C:\\nido\\index.ts" run --home "${windows}"`,
        windows,
      ),
    ).toBe(true);
    // `ps` shows a path with spaces unquoted.
    expect(
      runsOlderMonitorFor("bun index.ts run --home /home/sam/my nido", "/home/sam/my nido"),
    ).toBe(true);
  });

  test("refuses another Home, a newer monitor and other programs", () => {
    const home = "/home/sam/nido";
    expect(runsOlderMonitorFor(`bun index.ts run --home ${home}2`, home)).toBe(false);
    expect(
      runsOlderMonitorFor(
        `bun index.ts run --home ${home} --state-dir /home/sam/.local/state`,
        home,
      ),
    ).toBe(false);
    expect(runsOlderMonitorFor(`bun index.ts status --home ${home}`, home)).toBe(false);
    expect(runsOlderMonitorFor("/usr/lib/firefox/firefox", home)).toBe(false);
    expect(runsOlderMonitorFor("", home)).toBe(false);
  });
});
