import { describe, expect, test } from "bun:test";
import * as Core from "./index.js";
import {
  beginSetup,
  createSetupBlueprint,
  executeSetupBlueprint,
  getSetupBlueprintFileDiff,
  inspectContent,
  SetupDraftSchema,
  SetupApprovalSchema,
  SetupBlueprintSchema,
} from "./index.js";

describe("core public exports", () => {
  test("exposes first-time setup lifecycle and schemas", () => {
    expect(typeof beginSetup).toBe("function");
    expect(typeof createSetupBlueprint).toBe("function");
    expect(typeof executeSetupBlueprint).toBe("function");
    expect(typeof getSetupBlueprintFileDiff).toBe("function");
    expect(typeof inspectContent).toBe("function");
    expect(SetupDraftSchema).toBeDefined();
    expect(SetupApprovalSchema).toBeDefined();
    expect(SetupBlueprintSchema).toBeDefined();
  });

  test("does not export internal helpers or schemas from root", () => {
    expect(Reflect.get(Core, "nodeFileSystem")).toBeUndefined();
    expect(Reflect.get(Core, "inspectHomeTarget")).toBeUndefined();
    expect(Reflect.get(Core, "inspectBlueprintEntries")).toBeUndefined();
    expect(Reflect.get(Core, "assertSafeHomePath")).toBeUndefined();
    expect(Reflect.get(Core, "computeLineDiff")).toBeUndefined();
    expect(Reflect.get(Core, "getSetupFileDiff")).toBeUndefined();
    expect(Reflect.get(Core, "NestMetadataSchema")).toBeUndefined();
    expect(Reflect.get(Core, "ProjectMetadataSchema")).toBeUndefined();
    expect(Reflect.get(Core, "HomeMetadataSchema")).toBeUndefined();
    expect(Reflect.get(Core, "writeTextAtomic")).toBeUndefined();
    expect(Reflect.get(Core, "evaluateSettingsText")).toBeUndefined();
    expect(Reflect.get(Core, "applySettingsEdits")).toBeUndefined();
    expect(Reflect.get(Core, "validateSettingsEdit")).toBeUndefined();
    expect(Reflect.get(Core, "settingSchema")).toBeUndefined();
  });
});
