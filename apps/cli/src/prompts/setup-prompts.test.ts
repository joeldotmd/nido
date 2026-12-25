import { describe, expect, it } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Option } from "@clack/prompts";
import { choiceAnswer, choicesAnswer } from "./prompt-answers.js";
import {
  collectSetupDraft,
  computeHomePreview,
  computeNestPreview,
  formatConfirmedOutput,
  formatDisplayPath,
  type SetupPromptPort,
} from "./setup-prompts.js";

function mockSelection<T extends string>(options: readonly { value: T }[], value: string): T {
  const selected = choiceAnswer(value, options);
  if (selected === null) throw new Error(`The mocked prompt offers no "${value}"`);
  return selected;
}

function mockSelections<T extends string>(options: readonly Option<T>[], values: string[]): T[] {
  const selected = choicesAnswer<T>(values, options);
  if (selected === null || selected.length !== values.length) {
    throw new Error(`The mocked prompt doesn't offer all of ${values.join(", ")}`);
  }
  return selected;
}

describe("CLI Prompts: formatConfirmedOutput", () => {
  it("formats output with a checkmark and Confirmed label", () => {
    const formatted = formatConfirmedOutput("~/nido");
    expect(formatted).toContain("✅");
    expect(formatted).toContain("Confirmed: ~/nido");
  });

  it("handles complex labels", () => {
    const formatted = formatConfirmedOutput("root-nest (~/nido/nests/root-nest)");
    expect(formatted).toContain("✅");
    expect(formatted).toContain("Confirmed: root-nest (~/nido/nests/root-nest)");
  });
});

describe("CLI Prompts: formatDisplayPath", () => {
  it("contracts user homedir to ~", () => {
    const home = homedir();
    expect(formatDisplayPath(home)).toBe("~");
    expect(formatDisplayPath(join(home, "nido"))).toBe("~/nido");
    expect(formatDisplayPath(join(home, "nido", "nests", "main"))).toBe("~/nido/nests/main");
  });

  it("leaves paths outside homedir untouched", () => {
    expect(formatDisplayPath("/var/nido")).toBe("/var/nido");
    expect(formatDisplayPath("/opt/storage/nido")).toBe("/opt/storage/nido");
  });
});

describe("CLI Prompts: computeHomePreview", () => {
  it("computes authoritative home path for default ~ or ~/ inputs using Core normalization", () => {
    const expected = join(homedir(), "nido");
    expect(computeHomePreview("")).toBe(expected);
    expect(computeHomePreview("~")).toBe(expected);
    expect(computeHomePreview("~/")).toBe(expected);
  });

  it("appends /nido to arbitrary directories", () => {
    expect(computeHomePreview("/var/data")).toBe(join("/var/data", "nido"));
    expect(computeHomePreview("/home/user/workspace/")).toBe(join("/home/user/workspace", "nido"));
  });

  it("does not duplicate /nido if already entered", () => {
    expect(computeHomePreview("~/nido")).toBe(join(homedir(), "nido"));
    expect(computeHomePreview("/var/nido/")).toBe(join("/var", "nido"));
  });
});

describe("CLI Prompts: computeNestPreview", () => {
  it("computes authoritative nest path from nest name and home base", () => {
    const expected = join(homedir(), "nido", "nests", "my-work-nest");
    expect(computeNestPreview("My Work Nest", "~/")).toBe(expected);
  });

  it("slugifies nest names with special characters and spaces", () => {
    const expected = join("/home/user/data", "nido", "nests", "alpha-team-nest");
    expect(computeNestPreview("Alpha Team! Nest", "/home/user/data")).toBe(expected);
  });
});

describe("CLI Prompts: collectSetupDraft", () => {
  it("collects default base and name with minimal personal purpose", async () => {
    const mockPrompts: SetupPromptPort = {
      async text(msg, initial) {
        if (msg.includes("Home directory")) return "/tmp/test-home";
        if (msg.includes("name your first Nest")) return "my-test-nest";
        return initial;
      },
      async select<T extends string>(
        msg: string,
        options: readonly { value: T }[],
      ): Promise<T | null> {
        if (msg.includes("purpose")) return mockSelection(options, "personal");
        if (msg.includes("preset")) return mockSelection(options, "minimal");
        return null;
      },
      async multiselect<T extends string>(): Promise<T[] | null> {
        return [];
      },
      async confirm() {
        return true;
      },
    };

    const draft = await collectSetupDraft({
      prompts: mockPrompts,
      print: () => {},
    });

    expect(draft).toEqual({
      homeBasePath: "/tmp/test-home",
      nest: {
        displayName: "my-test-nest",
        purpose: "personal",
        layout: undefined,
      },
      mode: "minimal",
      customization: undefined,
    });
  });

  it("collects personal-work purpose with grouped layout and full mode", async () => {
    const mockPrompts: SetupPromptPort = {
      async text(msg, initial) {
        if (msg.includes("Home directory")) return "/home/user/nido-workspace";
        if (msg.includes("name your first Nest")) return "team-nest";
        return initial;
      },
      async select<T extends string>(
        msg: string,
        options: readonly { value: T }[],
      ): Promise<T | null> {
        if (msg.includes("purpose")) return mockSelection(options, "personal-work");
        if (msg.includes("structure")) return mockSelection(options, "grouped");
        if (msg.includes("preset")) return mockSelection(options, "full");
        return null;
      },
      async multiselect<T extends string>(): Promise<T[] | null> {
        return [];
      },
      async confirm() {
        return true;
      },
    };

    const draft = await collectSetupDraft({
      prompts: mockPrompts,
      print: () => {},
    });

    expect(draft).toEqual({
      homeBasePath: "/home/user/nido-workspace",
      nest: {
        displayName: "team-nest",
        purpose: "personal-work",
        layout: "grouped",
      },
      mode: "full",
      customization: undefined,
    });
  });

  it("collects customize mode with grouped asymmetric branch modules", async () => {
    const mockPrompts: SetupPromptPort = {
      async text(msg, initial) {
        if (msg.includes("Home directory")) return "/home/user/custom-base";
        if (msg.includes("name your first Nest")) return "custom-nest";
        return initial;
      },
      async select<T extends string>(
        msg: string,
        options: readonly { value: T }[],
      ): Promise<T | null> {
        if (msg.includes("purpose")) return mockSelection(options, "personal-work");
        if (msg.includes("structure")) return mockSelection(options, "grouped");
        if (msg.includes("preset")) return mockSelection(options, "customize");
        return null;
      },
      async multiselect<T extends string>(
        msg: string,
        options: readonly Option<T>[],
      ): Promise<T[] | null> {
        let values: string[] = [];
        if (msg.includes("Personal branch")) values = ["projects", "areas"];
        else if (msg.includes("Work branch")) values = ["projects", "resources"];
        else if (msg.includes("planning templates")) values = ["kanban", "roadmap"];
        else if (msg.includes("starter project")) values = ["software"];
        return mockSelections(options, values);
      },
      async confirm(msg) {
        if (msg.includes("Journal")) return false;
        return true;
      },
    };

    const draft = await collectSetupDraft({
      prompts: mockPrompts,
      print: () => {},
    });

    expect(draft).toEqual({
      homeBasePath: "/home/user/custom-base",
      nest: {
        displayName: "custom-nest",
        purpose: "personal-work",
        layout: "grouped",
      },
      mode: "customize",
      customization: {
        nestModules: undefined,
        branchModules: {
          personal: { projects: true, areas: true, resources: false },
          work: { projects: true, areas: false, resources: true },
        },
        journal: false,
        planningTemplates: ["kanban", "roadmap"],
        exampleProjects: ["software"],
      },
    });
  });

  it("collects customize mode using customizeTable port when provided", async () => {
    const mockPrompts: SetupPromptPort = {
      async text(msg, initial) {
        if (msg.includes("Home directory")) return "/home/user/my-home";
        if (msg.includes("name your first Nest")) return "my-nest";
        return initial;
      },
      async select<T extends string>(
        msg: string,
        options: readonly { value: T }[],
      ): Promise<T | null> {
        if (msg.includes("purpose")) return mockSelection(options, "personal");
        if (msg.includes("preset")) return mockSelection(options, "customize");
        return null;
      },
      async customizeTable() {
        return {
          nestModules: { projects: true, areas: false, resources: true },
          journal: true,
          planningTemplates: ["kanban", "todo"],
          exampleProjects: ["lightweight"],
        };
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm() {
        return true;
      },
    };

    const draft = await collectSetupDraft({
      prompts: mockPrompts,
      print: () => {},
    });

    expect(draft).toEqual({
      homeBasePath: "/home/user/my-home",
      nest: {
        displayName: "my-nest",
        purpose: "personal",
        layout: undefined,
      },
      mode: "customize",
      customization: {
        nestModules: { projects: true, areas: false, resources: true },
        branchModules: undefined,
        journal: true,
        planningTemplates: ["kanban", "todo"],
        exampleProjects: ["lightweight"],
      },
    });
  });

  it("returns null immediately when user cancels at text prompt", async () => {
    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async select<T extends string>() {
        return null;
      },
      async multiselect<T extends string>() {
        return null;
      },
      async confirm() {
        return null;
      },
    };

    const draft = await collectSetupDraft({
      prompts: mockPrompts,
      print: () => {},
    });
    expect(draft).toBeNull();
  });

  it("returns null immediately when user cancels at select prompt", async () => {
    const mockPrompts: SetupPromptPort = {
      async text(msg, initial) {
        return initial;
      },
      async select<T extends string>(
        msg: string,
        options: readonly { value: T }[],
      ): Promise<T | null> {
        if (msg.includes("purpose")) return null;
        return mockSelection(options, "personal");
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm() {
        return true;
      },
    };

    const draft = await collectSetupDraft({
      prompts: mockPrompts,
      print: () => {},
    });
    expect(draft).toBeNull();
  });

  it("invokes nestText with homeBasePath from Q1 when provided", async () => {
    let capturedHomeBase: string | undefined;
    const mockPrompts: SetupPromptPort = {
      async text() {
        return "";
      },
      async pathText() {
        return "~/custom-nido";
      },
      async nestText(msg, initial, homeBasePath) {
        capturedHomeBase = homeBasePath;
        return "custom-nest";
      },
      async select<T extends string>(
        msg: string,
        options: readonly { value: T }[],
      ): Promise<T | null> {
        if (msg.includes("purpose")) return mockSelection(options, "personal");
        if (msg.includes("preset")) return mockSelection(options, "minimal");
        return null;
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm() {
        return true;
      },
    };

    const draft = await collectSetupDraft({
      prompts: mockPrompts,
      print: () => {},
    });

    expect(capturedHomeBase).toBe("~/custom-nido");
    expect(draft?.homeBasePath).toBe("~/custom-nido");
    expect(draft?.nest.displayName).toBe("custom-nest");
  });

  it("invokes structureSelect with nestPath when personal-work purpose is chosen", async () => {
    let capturedNestPath: string | undefined;
    const mockPrompts: SetupPromptPort = {
      async text(msg, initial) {
        if (msg.includes("Home")) return "~/team-nido";
        if (msg.includes("name your first Nest")) return "team-nest";
        return initial;
      },
      async select<T extends string>(
        msg: string,
        options: readonly { value: T }[],
      ): Promise<T | null> {
        if (msg.includes("purpose")) return mockSelection(options, "personal-work");
        if (msg.includes("preset")) return mockSelection(options, "full");
        return null;
      },
      async structureSelect(opts) {
        capturedNestPath = opts.nestPath;
        return "grouped";
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm() {
        return true;
      },
    };

    const draft = await collectSetupDraft({
      prompts: mockPrompts,
      print: () => {},
    });

    expect(capturedNestPath).toContain("team-nest");
    expect(draft?.nest.purpose).toBe("personal-work");
    expect(draft?.nest.layout).toBe("grouped");
  });
});
