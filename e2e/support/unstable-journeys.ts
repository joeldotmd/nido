import { appendFileSync } from "node:fs";
import { relative } from "node:path";
import type { Reporter, Suite } from "@playwright/test/reporter";

// A passing job can hide a failed first attempt. List those journeys in the GitHub
// job summary so reviewers can find their traces in the job's artifacts.
export default class UnstableJourneys implements Reporter {
  private suite: Suite | null = null;

  onBegin(_config: unknown, suite: Suite) {
    this.suite = suite;
  }

  onEnd() {
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (!summary || !this.suite) return;
    const unstable = this.suite.allTests().filter((test) => test.outcome() === "flaky");
    if (unstable.length === 0) return;
    const lines = unstable.map((test) => {
      const project = test.parent.project()?.name ?? "";
      const file = relative(process.cwd(), test.location.file);
      return `- \`${project}\` ${file}:${test.location.line}: ${test.title}`;
    });
    appendFileSync(summary, `### Journeys that passed on retry\n\n${lines.join("\n")}\n\n`);
  }
}
