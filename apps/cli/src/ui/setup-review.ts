import type { SetupBlueprint, DiffChunk } from "@nido/core";
import { border, danger, heading, path, secondary, success, warningStrong } from "./style.js";

export function renderSetupReview(blueprint: SetupBlueprint, print: (line: string) => void): void {
  print(border("━".repeat(50)));
  print(heading("📋 Setup plan review"));
  print(`  Home location : ${path(blueprint.home.path)}`);
  print(`  Nest location : ${path(blueprint.nest.path)}`);
  print(`  Purpose       : ${blueprint.nest.purpose}`);
  if (blueprint.nest.layout) {
    print(`  Layout        : ${blueprint.nest.layout}`);
  }
  print(`  Mode          : ${blueprint.mode}`);

  if (blueprint.selection.modules.kind === "nest") {
    const m = blueprint.selection.modules;
    const active = [
      m.projects && "Projects",
      m.areas && "Areas",
      m.resources && "Resources",
      m.journal && "Journal",
    ].filter(Boolean);
    print(`  Modules       : ${active.join(", ") || "None"}`);
  } else {
    const m = blueprint.selection.modules;
    const pActive = [
      m.personal.projects && "Projects",
      m.personal.areas && "Areas",
      m.personal.resources && "Resources",
    ].filter(Boolean);
    const wActive = [
      m.work.projects && "Projects",
      m.work.areas && "Areas",
      m.work.resources && "Resources",
    ].filter(Boolean);
    print(`  Personal mod  : ${pActive.join(", ") || "None"}`);
    print(`  Work mod      : ${wActive.join(", ") || "None"}`);
    print(`  Journal       : ${m.journal ? "Enabled" : "Disabled"}`);
  }

  if (blueprint.selection.planningTemplates.length > 0) {
    print(`  Planning      : ${blueprint.selection.planningTemplates.join(", ")}`);
  }
  if (blueprint.selection.exampleProjects.length > 0) {
    print(`  Sample Projects: ${blueprint.selection.exampleProjects.join(", ")}`);
  }

  const fileCount = blueprint.entries.filter((e) => e.kind === "file").length;
  const dirCount = blueprint.entries.filter((e) => e.kind === "directory").length;
  print(`  Structure     : ${fileCount} files, ${dirCount} directories to create`);

  if (blueprint.findings.length > 0) {
    print(border("━".repeat(50)));
    print(warningStrong(`⚠️ Pre-flight findings (${blueprint.findings.length}):`));
    for (const f of blueprint.findings) {
      const tag = f.severity === "conflict" ? "🚨 CONFLICT" : "⚠️ WARNING";
      const line = `  ${tag}: ${f.message} ${secondary(`[${f.code}]`)}`;
      print(f.severity === "conflict" ? danger(line) : warningStrong(line));
    }
  }
  print(border("━".repeat(50)));
}

export function renderDiff(chunks: DiffChunk[], print: (line: string) => void): void {
  if (chunks.length === 0) return;
  print("");
  for (const chunk of chunks) {
    for (const line of chunk.value.split("\n")) {
      if (!line && chunk === chunks[chunks.length - 1]) continue;
      if (chunk.added) {
        print(success(`+ ${line}`));
      } else if (chunk.removed) {
        print(danger(`- ${line}`));
      } else {
        print(secondary(`  ${line}`));
      }
    }
  }
  print("");
}
