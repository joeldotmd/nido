import { describe, expect, test } from "bun:test";
import type { ContentAdoptionPlan } from "@nido/core";
import { getCliIcons } from "../ui/icons.js";
import { runAssessContentCommand } from "./content-adoption.js";

const CLI_ICONS = getCliIcons("unicode");

function readyAdoptPlan(): ContentAdoptionPlan {
  return {
    operation: "adopt-in-place",
    status: "ready",
    source: {
      kind: "page",
      path: "notes.md",
      name: "notes.md",
      parentPath: ".",
      system: false,
      representation: "standalone-markdown",
      pagePath: "notes.md",
    },
    targetPath: "notes.md",
    changes: [],
    conflicts: [],
    mutatesFilesystem: false,
    identityAction: "none",
  };
}

describe("content assessment CLI", () => {
  test("renders compatibility details for an existing standalone Page", async () => {
    const output: string[] = [];
    const success = await runAssessContentCommand("notes.md", {
      rootPath: "/root",
      print: (line) => output.push(line),
      printError: () => {},
      platform: "linux",
      iconMode: "unicode",
      plan: async () => readyAdoptPlan(),
    });

    expect(success).toBe(true);
    expect(output).toEqual([
      `Target:             ${CLI_ICONS.page} notes.md (Page)`,
      "Detected as:        Page · Standalone Markdown",
      `Status:             ${CLI_ICONS.success} Ready`,
      "Compatibility:      Compatible with Nido as Page.",
      "",
      "Filesystem changes: None (assessment is read-only)",
      "Identity changes:   None",
      "Required changes:   None",
      "",
      "Conversion: None required; this is already a Page.",
      "Preserved: Existing content remains unchanged.",
    ]);
  });

  test("renders blocking conflicts from Core", async () => {
    const output: string[] = [];
    const plan: ContentAdoptionPlan = {
      operation: "adopt-in-place",
      status: "conflict",
      source: {
        kind: "file",
        path: "report.pdf",
        name: "report.pdf",
        parentPath: ".",
        system: false,
      },
      targetPath: "report.pdf",
      changes: [],
      conflicts: [
        {
          code: "source-protected",
          message: "Protected content is not eligible",
          path: "report.pdf",
        },
      ],
      mutatesFilesystem: false,
      identityAction: "none",
    };

    const success = await runAssessContentCommand("report.pdf", {
      rootPath: "/root",
      print: (line) => output.push(line),
      printError: () => {},
      platform: "linux",
      iconMode: "unicode",
      plan: async () => plan,
    });

    expect(success).toBe(true);
    expect(output).toContain(`Status:             ${CLI_ICONS.warning} Blocked`);
    expect(output).toContain("Compatibility:      Blocked until the conflicts below are resolved.");
    expect(output).toContain(
      `Conflict: ${CLI_ICONS.warning} source-protected: Protected content is not eligible [report.pdf]`,
    );
  });
});
