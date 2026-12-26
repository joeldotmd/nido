import { appendFileSync } from "node:fs";
import path from "node:path";
import type { BrowserCommand, Reporter, TestCase, TestModule, TestProject } from "vitest/node";

// Vitest sends test events from the browser in batches. If a story freezes the page,
// its start may never reach the reporter. The browser calls storyStarted directly
// so the log already names the story when it starts running.

function write(file: string, line: string) {
  appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
}

function where(project: TestProject, file: string) {
  return `${project.name} ${path.relative(process.cwd(), file)}`;
}

/** Writes when each story file starts and ends, and when each story ends, to `file`. */
export class StoryEvents implements Reporter {
  constructor(private readonly file: string) {}

  onTestModuleStart(module: TestModule) {
    write(this.file, `file-start ${where(module.project, module.moduleId)}`);
  }

  onTestModuleEnd(module: TestModule) {
    write(this.file, `file-end ${where(module.project, module.moduleId)} ${module.state()}`);
  }

  onTestCaseResult(test: TestCase) {
    const story = `${where(test.project, test.module.moduleId)} > ${test.name}`;
    write(this.file, `story-end ${story} ${test.result().state}`);
  }
}

/** The browser command `story-events-setup.ts` awaits before each story: writes its start. */
export function storyStarted(file: string): BrowserCommand<[name: string], void> {
  return ({ project, testPath }, name) => {
    write(file, `story-start ${where(project, testPath ?? "")} > ${name}`);
  };
}

declare module "vitest/browser" {
  interface BrowserCommands {
    storyStarted: (name: string) => Promise<void>;
  }
}
