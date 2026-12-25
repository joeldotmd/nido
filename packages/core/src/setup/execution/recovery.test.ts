import { describe, expect, test } from "bun:test";
import type { FileSystem } from "../../filesystem/filesystem.js";
import { createId } from "../../utils/id.js";
import { computeLineDiff } from "../diff.js";
import { normalizeVirtualPath } from "../test-helpers.js";
import {
  getNextBackupPath,
  loadSetupTransaction,
  saveSetupTransaction,
  removeSetupTransaction,
} from "./recovery.js";

describe("setup diff and recovery helpers", () => {
  test("computeLineDiff returns neutral diff chunks", () => {
    const existing = "line1\nline2\n";
    const expected = "line1\nline2 modified\n";
    const chunks = computeLineDiff(existing, expected);

    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((c) => typeof c.value === "string")).toBe(true);
    expect(chunks.some((c) => c.removed && c.value.includes("line2"))).toBe(true);
    expect(chunks.some((c) => c.added && c.value.includes("line2 modified"))).toBe(true);
  });

  test("getNextBackupPath selects .bak, then .bak.1, .bak.2", async () => {
    const files = new Map<string, string>();
    const fakeFs: FileSystem = {
      async stat(p) {
        if (files.has(normalizeVirtualPath(p))) return { kind: "file" };
        return null;
      },
      async readText() {
        return "";
      },
      async writeText(p, c) {
        files.set(normalizeVirtualPath(p), c);
      },
      async mkdir() {},
      async readdir() {
        return [];
      },
      async rename() {},
      async remove(p) {
        files.delete(normalizeVirtualPath(p));
      },
      async isWritable() {
        return true;
      },
    };

    const target = "/home/nido/AGENTS.md";
    expect(await getNextBackupPath(fakeFs, target)).toBe("/home/nido/AGENTS.md.bak");

    files.set(normalizeVirtualPath("/home/nido/AGENTS.md.bak"), "first backup");
    expect(await getNextBackupPath(fakeFs, target)).toBe("/home/nido/AGENTS.md.bak.1");

    files.set(normalizeVirtualPath("/home/nido/AGENTS.md.bak.1"), "second backup");
    expect(await getNextBackupPath(fakeFs, target)).toBe("/home/nido/AGENTS.md.bak.2");
  });

  test("transaction lifecycle and malformed transaction detection", async () => {
    const files = new Map<string, string>();
    const fakeFs: FileSystem = {
      async stat(p) {
        if (files.has(normalizeVirtualPath(p))) return { kind: "file" };
        return null;
      },
      async readText(p) {
        const c = files.get(normalizeVirtualPath(p));
        if (c === undefined) throw new Error("ENOENT");
        return c;
      },
      async writeText(p, c) {
        files.set(normalizeVirtualPath(p), c);
      },
      async mkdir() {},
      async readdir() {
        return [];
      },
      async rename() {},
      async remove(p) {
        files.delete(normalizeVirtualPath(p));
      },
      async isWritable() {
        return true;
      },
    };

    const homePath = "/home/nido";

    // Initially none
    expect(await loadSetupTransaction(fakeFs, homePath)).toBeNull();

    // Save transaction
    const testNestId = createId();
    await saveSetupTransaction(fakeFs, homePath, {
      version: 1,
      status: "executing",
      startedAt: "2026-09-05T00:00:00.000Z",
      nestSlug: "my-nest",
      nestId: testNestId,
      projectIds: {},
    });

    const loaded = await loadSetupTransaction(fakeFs, homePath);
    expect(loaded?.version).toBe(1);
    expect(loaded?.nestSlug).toBe("my-nest");
    expect(loaded?.nestId).toBe(testNestId);

    // Remove transaction
    await removeSetupTransaction(fakeFs, homePath);
    expect(await loadSetupTransaction(fakeFs, homePath)).toBeNull();

    // Malformed JSON detection
    files.set(normalizeVirtualPath("/home/nido/.nido/setup-transaction.json"), "{ not valid json");
    await expect(loadSetupTransaction(fakeFs, homePath)).rejects.toThrow(
      "Malformed transaction JSON",
    );

    // Invalid schema detection
    files.set(
      normalizeVirtualPath("/home/nido/.nido/setup-transaction.json"),
      JSON.stringify({ version: 99 }),
    );
    await expect(loadSetupTransaction(fakeFs, homePath)).rejects.toThrow(
      "Invalid setup transaction schema",
    );
  });
});
