import { describe, expect, test } from "bun:test";
import {
  buildSaveMessage,
  leftFiles,
  parseSaveMessage,
  textFor,
  type SaveText,
} from "./save-message.js";
import type { FileFacts } from "./save-file-list.js";
import type { SkipRule } from "./save-rules.js";
import { defaultVersionHistorySettings } from "./version-history-settings.js";

const device = {
  version: 1 as const,
  id: "0192f0c4-7b1e-7c3a-9d42-6f1e2a3b4c5d",
  name: "studio",
  createdAt: "2026-11-10T09:30:00.000Z",
};
const id = "0192f0c4-7b1e-7c3a-9d42-000000000001";
const changeId = "0192f0c4-7b1e-7c3a-9d42-000000000002";
const open = defaultVersionHistorySettings();
const withJournal = { ...open, deviceOnlyFolders: ["Journal"] };
const message = (text: SaveText) => buildSaveMessage(text, { id, device, left: [] });

describe("buildSaveMessage", () => {
  test("gives the reason, the save and the device when nothing else is known", () => {
    expect(message({ reason: "delay" })).toBe(
      `Saved changes\n\nNido-Reason: delay\nNido-Save: ${id}\nNido-Device: ${device.id}\nNido-Device-Name: studio\n`,
    );
  });

  test("records a named change, the client, the note and what a rule removed", () => {
    const text = buildSaveMessage(
      {
        reason: "change",
        name: "Moved `Roadmap` to `Plans`",
        client: "cli",
        note: "Before the reorganization",
        changes: [
          {
            id: changeId,
            outcome: "complete",
            action: "move",
            from: "Roadmap",
            to: "Plans/Roadmap",
          },
        ],
      },
      { id, device: { ...device, name: null }, left: [{ rule: "size-limit", path: "big.bin" }] },
    );
    expect(text.split("\n")).toEqual([
      "Moved `Roadmap` to `Plans`",
      "",
      "Nido-Reason: change",
      `Nido-Save: ${id}`,
      `Nido-Device: ${device.id}`,
      "Nido-Client: cli",
      "Nido-Note: Before the reorganization",
      `Nido-Change: ${changeId} complete`,
      "Nido-Action: move",
      'Nido-From: "Roadmap"',
      'Nido-To: "Plans/Roadmap"',
      'Nido-Left: {"rule":"size-limit","path":"big.bin"}',
      "",
    ]);
  });

  test("keeps every value on one line, so none can add a line of its own", () => {
    const text = message({
      reason: "manual",
      name: "Moved `a\nNido-Reason: import`",
      client: "agent\nNido-Device: other",
      note: "first\r\n\r\nNido-Reason: import\u0000\tend",
      changes: [{ id: changeId, outcome: "complete\nNido-Note: x", from: "a\nNido-Reason: b" }],
    });
    expect(text.split("\n")).toEqual([
      "Moved `a Nido-Reason: import`",
      "",
      "Nido-Reason: manual",
      `Nido-Save: ${id}`,
      `Nido-Device: ${device.id}`,
      "Nido-Device-Name: studio",
      "Nido-Client: agent Nido-Device: other",
      "Nido-Note: first Nido-Reason: import end",
      `Nido-Change: ${changeId} complete Nido-Note: x`,
      'Nido-From: "a\\nNido-Reason: b"',
      "",
    ]);
  });

  test("cuts a long note at 500 characters and a long client at 64", () => {
    const text = message({ reason: "manual", client: "c".repeat(80), note: "é".repeat(600) });
    expect(text).toContain(`Nido-Client: ${"c".repeat(64)}\n`);
    expect(text).toContain(`Nido-Note: ${"é".repeat(500)}\n`);
  });

  test("leaves out a client and a note that are only spaces", () => {
    expect(message({ reason: "manual", client: " ", note: "\n" })).toBe(
      message({ reason: "manual" }),
    );
  });
});

describe("textFor", () => {
  const change = (from: string, to: string): SaveText => ({
    reason: "change",
    name: `Moved \`${from}\` to \`${to}\``,
    changes: [{ id: changeId, outcome: "complete", action: "move", from, to }],
  });

  test("gives everything to the main history when no folder is device-only", () => {
    const text = { ...change("a.md", "b.md"), note: "why" };
    expect(textFor("main", text, open)).toEqual({ ...text, hasOwnText: true });
    expect(textFor("device-only", text, open).hasOwnText).toBe(false);
  });

  test("keeps a note only in the device-only history once a folder is device-only", () => {
    const text: SaveText = { reason: "manual", note: "About Journal/today.md" };
    expect(textFor("main", text, withJournal)).toMatchObject({
      note: undefined,
      hasOwnText: false,
    });
    expect(textFor("device-only", text, withJournal)).toMatchObject({
      note: "About Journal/today.md",
      hasOwnText: true,
    });
  });

  test.each([
    ["into", "today.md", "Journal/today.md"],
    ["out of", "Journal/today.md", "today.md"],
    ["inside", "Journal/a.md", "Journal/b.md"],
  ])("names a move %s a device-only folder only on this device", (_, from, to) => {
    const main = textFor("main", change(from, to), withJournal);
    expect(main).toMatchObject({ name: undefined, hasOwnText: false });
    expect(main.changes).toEqual([{ id: changeId, outcome: "complete" }]);
    const deviceOnly = textFor("device-only", change(from, to), withJournal);
    expect(deviceOnly).toMatchObject({ ...change(from, to), hasOwnText: true });
  });

  test("still names a move elsewhere, and not one whose paths aren't given", () => {
    expect(textFor("main", change("a.md", "b.md"), withJournal)).toMatchObject({
      ...change("a.md", "b.md"),
      hasOwnText: true,
    });
    expect(textFor("main", { reason: "change", name: "Moved `x`" }, withJournal).name).toBe(
      undefined,
    );
  });
});

describe("leftFiles", () => {
  const facts: FileFacts = { kind: "file", size: 1, mtimeNs: "1", mode: 0o100644 };
  const files = (...paths: string[]) => new Map(paths.map((path) => [path, facts]));
  const list = {
    main: files("back.md"),
    deviceOnly: files("Journal/a.md", "Journal/b.md"),
    skipped: new Map<string, SkipRule>([
      ["drafts", "excluded-pattern"],
      ["big.bin", "size-limit"],
      ["Journal/big.bin", "size-limit"],
    ]),
    privateRecords: new Set<string>(),
  };

  test("names a folder once, leaves out deleted files, and only counts private ones", () => {
    const removed = [
      "drafts/a.md",
      "drafts/deep/b.md",
      "big.bin",
      "deleted.md",
      "Journal/a.md",
      "Journal/b.md",
      "Journal/big.bin",
    ];
    expect(leftFiles(removed, "main", list, withJournal)).toEqual([
      { rule: "excluded-pattern", path: "drafts" },
      { rule: "size-limit", path: "big.bin" },
      { rule: "moved-to-device-only", count: 3 },
    ]);
  });

  test("says which files went from the device-only to the main history", () => {
    expect(leftFiles(["back.md", "Journal/big.bin"], "device-only", list, withJournal)).toEqual([
      { rule: "moved-to-main", path: "back.md" },
      { rule: "size-limit", path: "Journal/big.bin" },
    ]);
  });
});

describe("parseSaveMessage", () => {
  test("reads back what a save wrote, with line breaks in names and paths", () => {
    const change = { id: changeId, outcome: "complete", action: "move", from: "a\nb", to: "c" };
    const text = buildSaveMessage(
      { reason: "change", name: "Moved `a`", client: "cli", note: "One\ntwo", changes: [change] },
      {
        id,
        device,
        left: [
          { rule: "size-limit", path: "big\n.bin" },
          { rule: "moved-to-device-only", count: 3 },
        ],
      },
    );
    expect(parseSaveMessage(text)).toEqual({
      name: "Moved `a`",
      reason: "change",
      save: id,
      device: device.id,
      deviceName: "studio",
      client: "cli",
      note: "One two",
      changes: [change],
      left: [{ rule: "size-limit", path: "big\n.bin" }],
      movedToDeviceOnly: 3,
    });
  });

  test.each(["Snapshot", "", "Snapshot\n\nNido-Reason: delay\nand more\n", "Nido-Reason: delay"])(
    "finds nothing of Nido's in %j",
    (text) => {
      const nothing = { changes: [], left: [], movedToDeviceOnly: 0 };
      expect(parseSaveMessage(text)).toEqual({ name: text.split("\n")[0] ?? "", ...nothing });
    },
  );
});
