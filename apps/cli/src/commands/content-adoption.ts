import { planContentAdoption, type ContentAdoptionPlan, type DiscoveryEntry } from "@nido/core";
import {
  cliPathFrom,
  discoveryEntryKindLabel,
  formatCliPath,
  formatDiscoveryEntryInline,
  type CliPlatform,
} from "./content-format.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { resultsOutput } from "../ui/results-output.js";
import { command, danger, dangerStrong, secondary, successStrong } from "../ui/style.js";

type AdoptionCommandDeps = {
  rootPath: string;
  print(line: string): void;
  printError(line: string): void;
  platform?: CliPlatform;
  iconMode?: CliIconMode;
};

function detectedAs(entry: DiscoveryEntry, platform: CliPlatform): string {
  const kind = discoveryEntryKindLabel(entry, platform);
  if ("kind" in entry && entry.kind === "page") {
    return entry.representation === "standalone-markdown"
      ? `${kind} · Standalone Markdown`
      : `${kind} · Page Container`;
  }
  return kind;
}

function assessmentField(label: string, value: string): string {
  return `${secondary(`${label}:`.padEnd(20))}${value}`;
}

function printAssessment(
  plan: ContentAdoptionPlan,
  print: (line: string) => void,
  rootPath: string,
  platform: CliPlatform = process.platform,
  iconMode: CliIconMode = "auto",
): void {
  const icons = getCliIcons(iconMode);
  if (plan.source) {
    print(assessmentField("Target", formatDiscoveryEntryInline(plan.source, platform, iconMode)));
    print(assessmentField("Detected as", detectedAs(plan.source, platform)));
  } else if (plan.targetPath) {
    print(assessmentField("Target", formatCliPath(plan.targetPath, rootPath)));
  }
  const status =
    plan.status === "ready"
      ? successStrong(iconValue(icons.success, "Ready"))
      : dangerStrong(iconValue(icons.warning, "Blocked"));
  print(assessmentField("Status", status));
  print(
    assessmentField(
      "Compatibility",
      plan.status === "ready" && plan.source
        ? `Compatible with Nido as ${discoveryEntryKindLabel(plan.source, platform)}.`
        : danger("Blocked until the conflicts below are resolved."),
    ),
  );

  print("");
  print(assessmentField("Filesystem changes", secondary("None (assessment is read-only)")));
  print(assessmentField("Identity changes", secondary("None")));

  if (plan.changes.length === 0) {
    print(
      assessmentField(
        "Required changes",
        plan.status === "ready" ? secondary("None") : danger("Resolve conflicts below"),
      ),
    );
  } else {
    for (const change of plan.changes) {
      print(
        assessmentField(
          "Required change",
          iconValue(
            icons.transfer,
            `${change.kind}: ${formatCliPath(change.sourcePath, rootPath)} -> ${formatCliPath(change.targetPath, rootPath)}`,
          ),
        ),
      );
    }
  }

  if (plan.status === "ready" && plan.source) {
    print("");
    if ("kind" in plan.source && plan.source.kind === "container") {
      print(secondary("Optional:"));
      print(
        `  ${command(`nido convert ${JSON.stringify(cliPathFrom(rootPath, plan.source.path))} page`)}`,
      );
    } else if ("kind" in plan.source && plan.source.kind === "page") {
      print(secondary("Conversion: None required; this is already a page."));
    }
    print(secondary("Preserved: Existing content remains unchanged."));
  }

  if (plan.conflicts.length > 0) print("");
  for (const conflict of plan.conflicts) {
    print(
      danger(
        `Conflict: ${iconValue(
          icons.warning,
          `${conflict.code}: ${conflict.message} [${formatCliPath(conflict.path, rootPath)}]`,
        )}`,
      ),
    );
  }
}

export async function runAssessContentCommand(
  inputPath: string,
  deps: AdoptionCommandDeps & {
    plan?: typeof planContentAdoption;
  },
): Promise<boolean> {
  try {
    const plan = deps.plan ?? planContentAdoption;
    const result = await plan(deps.rootPath, inputPath);
    printAssessment(result, deps.print, deps.rootPath, deps.platform, deps.iconMode);
    return true;
  } catch (error) {
    deps.printError(
      danger(
        iconValue(
          getCliIcons(deps.iconMode).warning,
          `Assessment failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      ),
    );
    return false;
  }
}

export async function contentAssess(
  inputPath: string,
  iconMode: CliIconMode = "auto",
): Promise<void> {
  const success = await runAssessContentCommand(inputPath, {
    rootPath: process.cwd(),
    print: resultsOutput(iconMode).print,
    printError: (line) => console.error(line),
    iconMode,
  });
  if (!success) process.exitCode = 1;
}
