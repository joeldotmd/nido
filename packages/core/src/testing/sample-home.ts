import {
  copyFile,
  cp,
  lutimes,
  mkdir,
  readdir,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPage } from "../content/page-lifecycle.js";
import type { NidoPageMetadataInput } from "../content/page-metadata.js";
import { createProject } from "../content/project-lifecycle.js";
import { createSetupBlueprint } from "../setup/blueprint/blueprint.js";
import { executeSetupBlueprint } from "../setup/execution/execution.js";
import type { NestPurpose } from "../setup/types.js";
import { writeGitRepository } from "./git-repository.js";
import {
  BROKEN_PAGE,
  SAMPLE_CSV,
  SAMPLE_HTML,
  SAMPLE_SVG,
  syntaxTourBody,
} from "./sample-home-content.js";

export type SampleHomeOptions = {
  /** `demo` has one Nest; `full` adds a second, so the Nest picker has a choice. */
  variant: "demo" | "full";
  /** Adds `resources/large-folder/` with 5,000 small files. */
  largeFolder?: boolean;
  idFactory?: () => string;
};

export type SampleNest = {
  id: string;
  displayName: string;
  path: string;
  /** IDs of the Pages the builder created, keyed by Nest-relative path. */
  pageIds: Record<string, string>;
};

export type SampleHome = {
  homePath: string;
  nests: SampleNest[];
};

// Playwright loads this in Node, so no Bun-only `import.meta.dir`.
const FIXTURES = fileURLToPath(new URL("fixtures", import.meta.url));
// Every file and folder gets this time, so two builds look the same.
const FIXED_TIME = new Date("2026-01-01T00:00:00Z");
// Over the 5 MB `source.warnAboveMB` default. Sparse, so it costs no disk space.
const OVERSIZED_BYTES = 6 * 1024 * 1024;
const LARGE_FOLDER_FILES = 5_000;

/** Sequential UUIDv7 values, so the same build gives the same IDs. */
export function sequentialIdFactory(): () => string {
  let next = 0;
  return () => `01900000-0000-7000-8000-${(++next).toString().padStart(12, "0")}`;
}

/**
 * Builds a real Home in `dir` through Core's own setup and lifecycle functions, with every kind of
 * item the workspace reads: Pages good and broken, every Preview kind, hidden items, a Git
 * repository and a reference. Node-only.
 */
export async function buildSampleHome(
  dir: string,
  options: SampleHomeOptions,
): Promise<SampleHome> {
  const idFactory = options.idFactory ?? sequentialIdFactory();
  const personal = await setUpNest(dir, "Personal", "personal", idFactory);
  await fillPersonalNest(personal, options, idFactory);
  const nests = [personal];
  if (options.variant === "full") {
    const work = await setUpNest(dir, "Work", "work", idFactory);
    // Sample Projects save no title, so theirs is made from their names.
    const project = await createProject(work.path, "projects/client-project", {
      idFactory,
      title: null,
    });
    work.pageIds["projects/client-project"] = project.id;
    nests.push(work);
  }
  const homePath = join(dir, "nido");
  await setSampleTimes(homePath);
  return { homePath, nests };
}

async function setUpNest(
  dir: string,
  displayName: string,
  purpose: NestPurpose,
  idFactory: () => string,
): Promise<SampleNest> {
  const planned = await createSetupBlueprint(
    { homeBasePath: dir, nest: { displayName, purpose }, mode: "minimal" },
    { idFactory },
  );
  if (planned.status !== "success") throw new Error(`Sample Home setup failed: ${planned.status}`);
  const { blueprint } = planned;
  const warnings = blueprint.findings.filter((f) => f.severity === "warning").map((f) => f.id);
  const done = await executeSetupBlueprint(
    blueprint,
    { confirmed: true, acknowledgedFindings: warnings, resolutions: {} },
    { idFactory },
  );
  if (done.status !== "complete") throw new Error(`Sample Home setup failed: ${done.status}`);
  return { id: done.result.nest.id, displayName, path: done.result.nest.path, pageIds: {} };
}

async function fillPersonalNest(
  nest: SampleNest,
  options: SampleHomeOptions,
  idFactory: () => string,
): Promise<void> {
  const root = nest.path;
  const at = (...parts: string[]) => join(root, ...parts);
  const addPage = async (path: string, body: string, metadata: NidoPageMetadataInput = {}) => {
    const { id } = await createPage(root, path, { body, metadata, idFactory });
    nest.pageIds[path] = id;
    return id;
  };
  const addProject = async (path: string, subtype: "general" | "software") => {
    nest.pageIds[path] = (await createProject(root, path, { subtype, idFactory, title: null })).id;
  };

  await addProject("projects/general-project", "general");
  await addProject("projects/software-project", "software");
  await mkdir(at(".archive"));
  await addProject(".archive/old-project", "general");

  const healthId = await addPage("areas/health", "Sleep and exercise.\n", {
    role: "area",
    tags: ["health"],
    properties: { status: "active" },
  });
  // Two Pages named "notes", so the wiki link [[notes]] is ambiguous.
  await addPage("areas/notes", "");
  await addPage("resources/notes", "");
  await addPage("resources/syntax-tour", syntaxTourBody(healthId), {
    role: "resource",
  });
  // A copy keeps the same ID: the catalog reports an identity conflict.
  await cp(at("resources/syntax-tour"), at("resources/syntax-tour-copy"), { recursive: true });
  await mkdir(at("resources/broken-metadata"));
  await writeFile(at("resources/broken-metadata/page.md"), BROKEN_PAGE);
  await mkdir(at("resources/manual-page"));
  await writeFile(at("resources/manual-page/page.md"), "# Written by hand\n\nNo ID yet.\n");
  await writeFile(at("inbox/quick-note.md"), "A note without frontmatter.\n");
  await writeFile(at("inbox/tagged-note.md"), "---\ntags: [idea]\n---\nA note from another app.\n");

  await addSamples(at("resources/samples"));
  await addHiddenItems(root);
  await addGitRepository(at("code/app"));
  await writeFile(
    at("resources/health.nido-ref"),
    `schema: nido.reference.v1\ntarget:\n  id: ${healthId}\n  path: areas/health\nlabel: Health\n`,
  );
  await symlink("syntax-tour", at("resources/syntax-tour-link"));

  if (options.largeFolder) {
    await mkdir(at("resources/large-folder"));
    for (let n = 1; n <= LARGE_FOLDER_FILES; n++) {
      await writeFile(
        at("resources/large-folder", `file-${String(n).padStart(4, "0")}.txt`),
        `${n}\n`,
      );
    }
  }
}

/**
 * One file of every Preview kind, plus text, code, `.env` and an oversized file. Beside the tiny
 * files are realistic ones: a 2000×1500 photo, a transparent PNG, a 3-page PDF, a 640×360 video
 * with its captions, and a song with a title, artist, album and cover (`sample.ogg` has no tags).
 */
async function addSamples(dir: string): Promise<void> {
  await mkdir(dir);
  for (const name of [
    "sample.png",
    "sample.pdf",
    "sample.ogg",
    "sample.webm",
    "sample.zip",
    "photo.png",
    "transparent.png",
    "three-pages.pdf",
    "clip.webm",
    "clip.vtt",
    "song.mp3",
  ]) {
    await copyFile(join(FIXTURES, name), join(dir, name));
  }
  await writeFile(join(dir, "sample.svg"), SAMPLE_SVG);
  await writeFile(join(dir, "sample.html"), SAMPLE_HTML);
  await writeFile(join(dir, "sample.csv"), SAMPLE_CSV);
  await writeFile(join(dir, "notes.txt"), "Plain text.\n");
  await writeFile(join(dir, "script.ts"), 'export const greeting = "hello";\n');
  await writeFile(join(dir, ".env"), "SAMPLE_TOKEN=not-a-secret\n");
  await writeFile(join(dir, "oversized.bin"), "");
  await truncate(join(dir, "oversized.bin"), OVERSIZED_BYTES);
}

/** Items the workspace hides: system files, an Office lock file, a sync folder and a log. */
async function addHiddenItems(root: string): Promise<void> {
  await writeFile(join(root, ".DS_Store"), "");
  await writeFile(join(root, "Thumbs.db"), "");
  await writeFile(join(root, "resources", "~$draft.docx"), "");
  await mkdir(join(root, ".stfolder"));
  // Hidden only by a user pattern (`*.log`).
  await writeFile(join(root, "inbox", "notes.log"), "A log line.\n");
}

/**
 * A Git repository below the Nest top, with ignored items and a README. Its `.git` is written by
 * hand, as `writeGitRepository` says.
 */
async function addGitRepository(dir: string): Promise<void> {
  await mkdir(join(dir, "src"), { recursive: true });
  await writeGitRepository(dir);
  await writeFile(join(dir, ".gitignore"), "node_modules/\n*.log\n");
  await writeFile(join(dir, "README.md"), "# App\n\nA repository inside the Nest.\n");
  await writeFile(join(dir, "src", "index.ts"), 'console.log("app");\n');
  await writeFile(join(dir, "debug.log"), "Ignored by Git.\n");
  await mkdir(join(dir, "node_modules", "left-pad"), { recursive: true });
  await writeFile(join(dir, "node_modules", "left-pad", "index.js"), "module.exports = {};\n");
}

/**
 * Sets every item's times to `FIXED_TIME`, symlinks included, without following them. Call it again
 * after changing the Home, so it still looks the same as another build.
 */
export async function setSampleTimes(homePath: string): Promise<void> {
  const paths = await readdir(homePath, { recursive: true });
  for (const path of paths) await lutimes(join(homePath, path), FIXED_TIME, FIXED_TIME);
  await lutimes(homePath, FIXED_TIME, FIXED_TIME);
}
