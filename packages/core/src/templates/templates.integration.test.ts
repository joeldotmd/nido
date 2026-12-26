/// <reference types="@types/bun" />
import { describe, expect, it } from "bun:test";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync as writeFsFile,
  existsSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  loadTemplatesFromRoot,
  getTemplateById,
  previewTemplate,
  materializeTemplate,
  validatePath,
  validateTemplateFrontmatter,
  loadTemplateFromDir,
  parseTemplateMarkdown,
} from "./index.js";
import { createId, isValidUuidv7 } from "../utils/id.js";

const TEMPLATES_ROOT = resolve(__dirname);

describe("@nido/core templates", () => {
  it("discovers all 15 built-in templates", () => {
    const templates = loadTemplatesFromRoot(TEMPLATES_ROOT);
    expect(templates.length).toBe(15);

    const nestTemplates = templates.filter((t) => t.frontmatter.type === "nest");
    const projectTemplates = templates.filter((t) => t.frontmatter.type === "project");
    const planningTemplates = templates.filter((t) => t.frontmatter.type === "planning");

    expect(nestTemplates.length).toBe(4);
    expect(projectTemplates.length).toBe(4);
    expect(planningTemplates.length).toBe(7);
  });

  it("ensures every template has a unique valid UUIDv7", () => {
    const templates = loadTemplatesFromRoot(TEMPLATES_ROOT);
    const ids = new Set<string>();

    for (const t of templates) {
      expect(isValidUuidv7(t.frontmatter.id)).toBe(true);
      expect(ids.has(t.frontmatter.id)).toBe(false);
      ids.add(t.frontmatter.id);
    }
  });

  it("verifies the four required project templates and structures", () => {
    const templates = loadTemplatesFromRoot(TEMPLATES_ROOT);
    const projectTemplates = templates.filter((t) => t.frontmatter.type === "project");
    const subtypes = projectTemplates.map((t) => t.frontmatter.subtype).sort();

    expect(subtypes).toEqual(["general", "lightweight", "research", "software"]);

    const software = projectTemplates.find((t) => t.frontmatter.subtype === "software")!;
    expect(software.frontmatter.structure.map((s) => s.path)).toContain("repos");
    expect(software.frontmatter.structure.map((s) => s.path)).toContain("product/vision.md");
    expect(software.frontmatter.structure.map((s) => s.path)).toContain("planning/roadmap.md");
    expect(software.frontmatter.files.length).toBeGreaterThan(0);

    const general = projectTemplates.find((t) => t.frontmatter.subtype === "general")!;
    expect(general.frontmatter.structure.map((s) => s.path)).toContain("planning/kanban.md");
    expect(general.frontmatter.structure.map((s) => s.path)).toContain("planning/tasks.md");
    expect(general.frontmatter.structure.map((s) => s.path)).toContain("planning/timeline.md");
    expect(general.frontmatter.files.map((f) => f.path)).toContain("planning/kanban.md");
    expect(general.frontmatter.files.map((f) => f.path)).toContain("planning/tasks.md");
    expect(general.frontmatter.files.map((f) => f.path)).toContain("planning/timeline.md");
  });

  it("verifies nest templates specify required and default modules", () => {
    const templates = loadTemplatesFromRoot(TEMPLATES_ROOT);
    const nestTemplates = templates.filter((t) => t.frontmatter.type === "nest");

    for (const nest of nestTemplates) {
      if (nest.frontmatter.type === "nest") {
        expect(nest.frontmatter.requiredModules).toContain("inbox");
        expect(nest.frontmatter.requiredModules).toContain("archive");
        expect(Array.isArray(nest.frontmatter.defaultModules)).toBe(true);
        expect(nest.frontmatter.structure.some((s) => s.path === ".nido/brain")).toBe(true);
      }
    }
  });

  it("finds a template by stable UUIDv7 id", () => {
    const templates = loadTemplatesFromRoot(TEMPLATES_ROOT);
    const target = templates[0]!;
    const found = getTemplateById(target.frontmatter.id, templates);
    expect(found).toBeDefined();
    expect(found?.frontmatter.id).toBe(target.frontmatter.id);
    expect(found?.frontmatter.name).toBe(target.frontmatter.name);
  });

  it("previews template paths without modifying the filesystem", () => {
    const templates = loadTemplatesFromRoot(TEMPLATES_ROOT);
    const software = templates.find((t) => t.frontmatter.subtype === "software")!;
    const preview = previewTemplate(software);

    expect(preview.directories).toContain("repos");
    expect(preview.directories).toContain("product");
    expect(preview.directories).toContain("planning");
    expect(preview.files.map((f) => f.path)).toContain("page.md");
    expect(preview.files.map((f) => f.path)).toContain("product/vision.md");
  });

  it("materializes templates and safely preserves existing user content", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "nido-test-"));
    try {
      const templates = loadTemplatesFromRoot(TEMPLATES_ROOT);
      const software = templates.find((t) => t.frontmatter.subtype === "software")!;

      // Pre-create an existing file with user content
      const userReadme = join(tempDir, "README.md");
      writeFsFile(userReadme, "User custom README");

      const result = materializeTemplate(software, tempDir, { overwrite: false });

      expect(result.skippedFiles).not.toContain("README.md");
      expect(readFileSync(userReadme, "utf-8")).toBe("User custom README");
      expect(readFileSync(join(tempDir, "page.md"), "utf-8")).toStartWith(
        "---\ntitle: Project Name\n---\n\n## Overview\n",
      );

      // Verify other files were created
      expect(existsSync(join(tempDir, "product", "vision.md"))).toBe(true);
      expect(existsSync(join(tempDir, "repos"))).toBe(true);
      expect(result.createdFiles).toContain("product/vision.md");

      // Explicit overwrite still does not target arbitrary README content because README is not a template path.
      const overwriteResult = materializeTemplate(software, tempDir, { overwrite: true });
      expect(overwriteResult.createdFiles).toContain("page.md");
      expect(readFileSync(userReadme, "utf-8")).toBe("User custom README");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("refuses unsafe paths with traversal or absolute paths", () => {
    expect(() => validatePath("/absolute/path")).toThrow();
    expect(() => validatePath("../traversal")).toThrow();
    expect(() => validatePath("nested/../../bad")).toThrow();
    expect(() => validatePath("..\\windows-traversal")).toThrow();
    expect(() => validatePath("valid/relative/path")).not.toThrow();
  });

  it("creates valid time-ordered UUIDv7 IDs using createId helper", () => {
    const id1 = createId();
    const id2 = createId();

    expect(isValidUuidv7(id1)).toBe(true);
    expect(isValidUuidv7(id2)).toBe(true);
    expect(id1).not.toBe(id2);

    // Verify ordering
    expect(id1 < id2 || id1 === id2).toBe(true);

    // Verify invalid values
    expect(isValidUuidv7("not-a-uuid")).toBe(false);
    expect(isValidUuidv7(123)).toBe(false);
    expect(isValidUuidv7("00000000-0000-4000-8000-000000000000")).toBe(false); // v4, not v7
  });
});

describe("Zod template frontmatter validation", () => {
  const validNestData = {
    schema: "nido.template.v2",
    id: createId(),
    name: "Valid Nest",
    type: "nest",
    subtype: "personal",
    version: 2,
    status: "builtin",
    target: { kind: "container" },
    requiredModules: ["inbox", "archive"],
    defaultModules: ["projects"],
    optionalModules: ["journal"],
    structure: [
      { path: "inbox", kind: "directory" },
      { path: "README.md", kind: "file" },
    ],
    files: [{ path: "README.md", source: "files/README.md" }],
  };

  const validProjectData = {
    schema: "nido.template.v2",
    id: createId(),
    name: "Valid Project",
    type: "project",
    subtype: "software",
    version: 2,
    status: "builtin",
    target: { kind: "page" },
    role: "project",
    structure: [
      { path: "README.md", kind: "file" },
      { path: "src", kind: "directory" },
    ],
    files: [{ path: "README.md", source: "files/README.md" }],
  };

  describe("Valid inputs", () => {
    it("accepts valid Nest template frontmatter", () => {
      const validated = validateTemplateFrontmatter(validNestData);
      expect(validated.type).toBe("nest");
      expect(validated.name).toBe("Valid Nest");
    });

    it("accepts valid Project template frontmatter", () => {
      const validated = validateTemplateFrontmatter(validProjectData);
      expect(validated.type).toBe("project");
      expect(validated.subtype).toBe("software");
    });

    it("accepts valid UUIDv7", () => {
      const validated = validateTemplateFrontmatter({
        ...validProjectData,
        id: createId(),
      });
      expect(isValidUuidv7(validated.id)).toBe(true);
    });

    it("accepts valid structure items and file mappings", () => {
      const validated = validateTemplateFrontmatter({
        ...validProjectData,
        structure: [
          { path: "deep/nested/dir", kind: "directory" },
          { path: "deep/nested/file.txt", kind: "file" },
        ],
        files: [{ path: "deep/nested/file.txt", source: "files/nested/file.txt" }],
      });
      expect(validated.structure).toHaveLength(2);
      expect(validated.files).toHaveLength(1);
    });
  });

  describe("Invalid inputs", () => {
    it("rejects missing frontmatter", () => {
      expect(() => parseTemplateMarkdown("No frontmatter content here")).toThrow();
      expect(() => parseTemplateMarkdown("")).toThrow();
    });

    it("rejects wrong schema", () => {
      expect(() =>
        validateTemplateFrontmatter({ ...validProjectData, schema: "wrong.schema.v3" }),
      ).toThrow();
    });

    it("rejects invalid UUID", () => {
      expect(() =>
        validateTemplateFrontmatter({ ...validProjectData, id: "not-a-valid-uuid" }),
      ).toThrow();
    });

    it("rejects UUID of wrong version (e.g. UUIDv4)", () => {
      expect(() =>
        validateTemplateFrontmatter({
          ...validProjectData,
          id: "00000000-0000-4000-8000-000000000000",
        }),
      ).toThrow();
    });

    it("rejects empty name", () => {
      expect(() => validateTemplateFrontmatter({ ...validProjectData, name: "" })).toThrow();
    });

    it("rejects invalid type", () => {
      expect(() =>
        validateTemplateFrontmatter({ ...validProjectData, type: "unsupported_type" }),
      ).toThrow();
    });

    it("rejects empty subtype", () => {
      expect(() => validateTemplateFrontmatter({ ...validProjectData, subtype: "" })).toThrow();
    });

    it("rejects wrong version", () => {
      expect(() => validateTemplateFrontmatter({ ...validProjectData, version: 1 })).toThrow();
    });

    it("rejects invalid status", () => {
      expect(() =>
        validateTemplateFrontmatter({ ...validProjectData, status: "experimental" }),
      ).toThrow();
    });

    it("rejects structure when not an array", () => {
      expect(() =>
        validateTemplateFrontmatter({ ...validProjectData, structure: "not-an-array" }),
      ).toThrow();
    });

    it("rejects invalid structure kind", () => {
      expect(() =>
        validateTemplateFrontmatter({
          ...validProjectData,
          structure: [{ path: "README.md", kind: "symlink" }],
        }),
      ).toThrow();
    });

    it("rejects absolute structure path", () => {
      expect(() =>
        validateTemplateFrontmatter({
          ...validProjectData,
          structure: [{ path: "/etc/passwd", kind: "file" }],
        }),
      ).toThrow();
    });

    it("rejects traversal structure path", () => {
      expect(() =>
        validateTemplateFrontmatter({
          ...validProjectData,
          structure: [{ path: "../escape", kind: "directory" }],
        }),
      ).toThrow();
      expect(() =>
        validateTemplateFrontmatter({
          ...validProjectData,
          structure: [{ path: "foo/../../escape", kind: "directory" }],
        }),
      ).toThrow();
    });

    it("rejects duplicate structure path", () => {
      expect(() =>
        validateTemplateFrontmatter({
          ...validProjectData,
          structure: [
            { path: "planning", kind: "directory" },
            { path: "planning", kind: "directory" },
          ],
        }),
      ).toThrow(/Duplicate structure path/);
    });

    it("rejects duplicate files destination", () => {
      expect(() =>
        validateTemplateFrontmatter({
          ...validProjectData,
          files: [
            { path: "README.md", source: "files/a.md" },
            { path: "README.md", source: "files/b.md" },
          ],
        }),
      ).toThrow(/Duplicate file destination/);
    });

    it("rejects invalid files source path", () => {
      expect(() =>
        validateTemplateFrontmatter({
          ...validProjectData,
          files: [{ path: "README.md", source: "/absolute/source.md" }],
        }),
      ).toThrow();
      expect(() =>
        validateTemplateFrontmatter({
          ...validProjectData,
          files: [{ path: "README.md", source: "../traversal.md" }],
        }),
      ).toThrow();
    });

    it("rejects Nest missing requiredModules", () => {
      const { requiredModules, ...withoutRequired } = validNestData;
      expect(() => validateTemplateFrontmatter(withoutRequired)).toThrow();
    });

    it("rejects Nest missing defaultModules", () => {
      const { defaultModules, ...withoutDefaults } = validNestData;
      expect(() => validateTemplateFrontmatter(withoutDefaults)).toThrow();
    });

    it("rejects invalid Project subtype", () => {
      expect(() =>
        validateTemplateFrontmatter({ ...validProjectData, subtype: "invalid-subtype" }),
      ).toThrow();
    });

    it("rejects missing referenced starter file on disk during loadTemplateFromDir", () => {
      const tempDir = mkdtempSync(join(tmpdir(), "nido-missing-file-test-"));
      try {
        const mdContent = `---
schema: nido.template.v2
id: ${createId()}
name: Missing File Project
type: project
subtype: software
version: 2
status: builtin
target:
  kind: page
role: project
structure:
  - path: README.md
    kind: file
files:
  - path: README.md
    source: files/non-existent.md
---

# Title
`;
        writeFsFile(join(tempDir, "template.md"), mdContent);
        expect(() => loadTemplateFromDir(tempDir)).toThrow(/does not exist/);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });
  });
});
